import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import * as store from '../db.mjs';
import { db, emptyBrokerState, parseJsonSafe, sanitizeSettings } from '../db/connection.mjs';
import { cleanSym, safeDate, safeNum, safeOptNum } from '../db/helpers.mjs';
import { decryptBackup, encryptBackup } from '../server/utils/backupCrypto.mjs';
import { computeRiskAndBackcast, computeTrailingStopLevel, evaluateTrailingStops, evaluateUserAlerts } from '../server/utils/riskEngine.mjs';
import { computePortfolioXray, computeSectorRotation, computeUpgradeIdeas, runNiftyBacktest, scanNiftyPatternsAndBreakouts } from '../server/utils/niftyAnalytics.mjs';
import { importTradebookToDb, parseAndMatchTradebook } from '../server/utils/tradebookImport.mjs';
import { computeStockFundOverlap } from '../server/utils/overlapXray.mjs';
import { handleWealthRoutes } from '../server/routes/wealth.mjs';
import { handleAnalyticsRoutes } from '../server/routes/analytics.mjs';
import { handleIndicesRoutes } from '../server/routes/indices.mjs';
import { handlePortfolioRoutes } from '../server/routes/portfolio.mjs';
import { handleAccountRoutes } from '../server/routes/account.mjs';
import { handleMarketRoutes } from '../server/routes/market.mjs';
import { handleBrokerRoutes } from '../server/routes/brokers.mjs';
import { handleLabsRoutes } from '../server/routes/labs.mjs';
import { parseCasHoldingsText } from '../server/utils/amfiSync.mjs';
import { getIstClock, isDueWithinWindow, runScheduledTaskForUser } from '../server/utils/scheduler.mjs';

const TEST_SUB = `eval_user_${crypto.randomBytes(6).toString('hex')}`;
const OTHER_SUB = `eval_other_${crypto.randomBytes(6).toString('hex')}`;

after(() => {
  store.deleteUserAccount(TEST_SUB);
  store.deleteUserAccount(OTHER_SUB);
});

describe('SQLite schema integrity', () => {
  it('contains all 47 expected application tables', () => {
    const expected = [
      'api_metrics', 'broker_holdings', 'cashflows', 'closed_trades', 'conviction_checklists', 'corporate_actions',
      'earnings_notes', 'enrichment_cache', 'family_members', 'filing_notes', 'financial_goals', 'global_market_snapshots', 'holdings',
      'index_benchmarks', 'index_charts', 'index_stocks',
      'insider_deals', 'instruments', 'intraday_candles', 'intraday_trade_book', 'ipo_video_analyses', 'ipos', 'market_instruments', 'meta', 'news_items', 'notification_channels',
      'other_assets', 'paper_portfolios', 'paper_trades', 'portfolio_snapshots', 'rebalance_targets', 'saved_views', 'shared_snapshots',
      'sips', 'tax_lots', 'trade_journal', 'trailing_stops', 'us_index_charts', 'us_index_stocks',
      'user_alerts', 'user_brokers', 'user_charts',
      'user_portfolios', 'user_schedules', 'user_state', 'users', 'watchlist_items',
    ];
    const rows = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
    const names = new Set(rows.map((r) => r.name));
    assert.equal(names.size, 47, `Expected 47 tables, got ${names.size}`);
    for (const t of expected) {
      assert.ok(names.has(t), `Missing table: ${t}`);
    }
  });
});

describe('backupCrypto.mjs (AES-256-GCM)', () => {
  it('encrypts and decrypts round-trip (v2 scrypt+AAD and legacy v1) and rejects tampering', async () => {
    const sample = { version: 1, secret: 'meridian-eval-check', count: 42 };
    const env = await encryptBackup(sample, 'correct-horse-battery');
    assert.equal(env.version, 2);
    const out = await decryptBackup(env, 'correct-horse-battery');
    assert.deepEqual(out, sample);
    await assert.rejects(() => decryptBackup(env, 'wrong-passphrase-123'));
    const tampered = { ...env, tag: env.tag.slice(0, -2) + (env.tag.endsWith('AA') ? 'BB' : 'AA') };
    await assert.rejects(() => decryptBackup(tampered, 'correct-horse-battery'));
    await assert.rejects(() => encryptBackup(sample, 'short'));
    await assert.rejects(() => encryptBackup(sample, 'a'.repeat(257)));
    await assert.rejects(() => decryptBackup(null, 'correct-horse-battery'));
    await assert.rejects(() => decryptBackup({ ...env, version: 1 }, 'correct-horse-battery'));
    await assert.rejects(() => decryptBackup({ ...env, version: 3 }, 'correct-horse-battery'));
    await assert.rejects(() => decryptBackup({ ...env, iv: 'AAAA' }, 'correct-horse-battery'));

    // Legacy v1 (N=16384, no AAD) backup envelope must remain decryptable
    const cryptoMod = await import('node:crypto');
    const v1Salt = cryptoMod.randomBytes(16);
    const v1Iv = cryptoMod.randomBytes(12);
    const v1Key = cryptoMod.scryptSync('correct-horse-battery', v1Salt, 32, { N: 16384, r: 8, p: 1 });
    const v1Cipher = cryptoMod.createCipheriv('aes-256-gcm', v1Key, v1Iv, { authTagLength: 16 });
    const v1Data = Buffer.concat([v1Cipher.update(Buffer.from(JSON.stringify(sample), 'utf8')), v1Cipher.final()]);
    const v1Env = {
      format: 'meridian-encrypted-backup',
      version: 1,
      kdf: 'scrypt',
      cipher: 'aes-256-gcm',
      salt: v1Salt.toString('base64'),
      iv: v1Iv.toString('base64'),
      tag: v1Cipher.getAuthTag().toString('base64'),
      data: v1Data.toString('base64'),
    };
    assert.deepEqual(await decryptBackup(v1Env, 'correct-horse-battery'), sample);
  });
});

describe('DB wealth & analytics CRUD, isolation, and hardening', () => {
  it('supports isolated wealth CRUD and redacted shared snapshots', () => {
    store.ensureUser(TEST_SUB, { provider: 'google', email: `${TEST_SUB}@example.com`, name: 'Eval User' });
    store.ensureUser(OTHER_SUB, { provider: 'google', email: `${OTHER_SUB}@example.com`, name: 'Other User' });

    const tid = store.createClosedTrade(TEST_SUB, { sym: 'TCS', market: 'IN', buyDate: '2025-01-01', sellDate: '2026-01-01', qty: 10, buyPrice: 3000, sellPrice: 3600, charges: 50 });
    assert.equal(store.listClosedTrades(TEST_SUB).length, 1);
    assert.equal(store.listClosedTrades(OTHER_SUB).length, 0);
    assert.equal(store.deleteClosedTrade(OTHER_SUB, tid), false); // cross-user delete blocked
    assert.equal(store.deleteClosedTrade(TEST_SUB, tid), true);

    store.createCashflow(TEST_SUB, { flowDate: '2025-01-01', amount: 50000, kind: 'deposit' });
    assert.equal(store.listCashflows(TEST_SUB)[0].amount, -50000);

    const gid = store.createGoal(TEST_SUB, { name: 'Home', targetAmount: 5000000, currentAmount: 500000, monthlySip: 25000, targetYear: 2032, expectedCagr: 12 });
    assert.equal(store.listGoals(TEST_SUB).length, 1);
    assert.equal(store.deleteGoal(TEST_SUB, gid), true);

    const sid = store.createSip(TEST_SUB, { name: 'Nifty 50', amount: 10000, dayOfMonth: 5, frequency: 'monthly' });
    assert.equal(store.toggleSip(TEST_SUB, sid, false), true);
    assert.equal(store.listSips(TEST_SUB)[0].active, false);

    store.createFamilyMember(TEST_SUB, { name: 'Spouse', relation: 'Spouse', equityInr: 100000, otherInr: 50000 });
    assert.equal(store.listFamilyMembers(TEST_SUB).length, 1);

    store.createNewsItem(TEST_SUB, { sym: 'TCS', title: 'Strong Q3', sentiment: 'bullish', highImpact: true });
    assert.equal(store.listNews(TEST_SUB).length, 1);

    store.createInsiderDeal(TEST_SUB, { sym: 'TCS', dealType: 'promoter_buy', actor: 'Tata Sons', valueInr: 1000000 });
    assert.equal(store.listInsiderDeals(TEST_SUB).length, 1);

    const savedCh = store.saveNotificationChannels(TEST_SUB, { telegramBotToken: 'enc:v1:abc:def:ghi', telegramChatId: '12345' });
    assert.equal(savedCh.telegramBotToken, ''); // masked
    assert.equal(savedCh.hasTelegramToken, true);

    const { token } = store.createSharedSnapshot(TEST_SUB, { title: 'Public Check', payload: { count: 2, inWt: 70, usWt: 30 }, ttlDays: 7 });
    const pub = store.getSharedSnapshotPublic(token);
    assert.equal(pub.title, 'Public Check');
    assert.equal(pub.payload.inWt, 70);
    assert.equal(store.getSharedSnapshotPublic('invalid-token'), null);
    assert.equal(store.deleteSharedSnapshot(OTHER_SUB, token), false);
    assert.equal(store.deleteSharedSnapshot(TEST_SUB, token), true);
    assert.equal(store.getSharedSnapshotPublic(token), null);
  });

  it('enforces rebalance target NaN guard, __proto__ guard, 50-key cap, and saved view isolation', () => {
    const bigSectors = { __proto__: 50, constructor: 50 };
    for (let i = 0; i < 80; i++) bigSectors[`Sector${i}`] = 10;
    const saved = store.saveRebalanceTargets(TEST_SUB, { inPct: 'not-a-number', maxStockWt: 12, sectors: bigSectors });
    assert.equal(saved.inPct, 80); // fallback instead of NaN
    assert.equal(Object.keys(saved.sectors).length, 50);
    assert.equal(Object.prototype.hasOwnProperty.call(saved.sectors, 'constructor'), false);

    const vid = store.saveView(TEST_SUB, { kind: 'screen', name: 'Mine', config: { minScore: 70 } });
    // OTHER_SUB cannot overwrite TEST_SUB's saved view
    store.saveView(OTHER_SUB, { id: vid, kind: 'screen', name: 'Hacked', config: {} });
    assert.equal(store.listSavedViews(TEST_SUB, 'screen')[0].name, 'Mine');

    // Oversized saved view rejected
    assert.throws(() => store.saveView(TEST_SUB, { kind: 'screen', name: 'Huge', config: { blob: 'x'.repeat(20000) } }));
  });

  it('round-trips exportUserBackupData and restoreUserBackupData', () => {
    store.createAlert(TEST_SUB, { sym: 'NVDA', kind: 'price_below', threshold: 100 });
    store.createTaxLot(TEST_SUB, { sym: 'TCS', market: 'IN', buyDate: '2025-02-01', qty: 5, buyPrice: 3100 });
    const exported = store.exportUserBackupData(TEST_SUB);
    const counts = store.restoreUserBackupData(OTHER_SUB, exported);
    assert.ok(counts.alerts >= 1 && counts.taxLots >= 1);
    assert.throws(() => store.restoreUserBackupData(OTHER_SUB, null));
    assert.throws(() => store.restoreUserBackupData(OTHER_SUB, { version: 2 }));
    const skipped = store.restoreUserBackupData(OTHER_SUB, { version: 1, alerts: [null, {}, { sym: 'BAD;SQL' }] });
    assert.equal(skipped.alerts, 0);
  });

  it('clamps wealth numeric/date boundaries cleanly', () => {
    store.createCashflow(OTHER_SUB, { flowDate: '2026-01-01', amount: -2500, kind: 'withdrawal' });
    assert.equal(store.listCashflows(OTHER_SUB)[0].amount, 2500);
    store.createSip(OTHER_SUB, { name: 'ClampHi', amount: 1000, dayOfMonth: 31 });
    store.createSip(OTHER_SUB, { name: 'ClampLo', amount: 1000, dayOfMonth: 0 });
    const days = store.listSips(OTHER_SUB).map((s) => s.dayOfMonth).sort((a, b) => a - b);
    assert.ok(days.includes(1) && days.includes(28));
    store.createGoal(OTHER_SUB, { name: 'ClampGoal', targetAmount: 1000, targetYear: 1990, expectedCagr: 999 });
    const g = store.listGoals(OTHER_SUB).find((x) => x.name === 'ClampGoal');
    assert.equal(g.targetYear, 2025);
    assert.equal(g.expectedCagr, 40);
    // Calendar date validation rejects impossible dates like Feb 31 or month 13
    assert.equal(safeDate('2026-02-28', '2026-01-01'), '2026-02-28');
    assert.equal(safeDate('2026-02-31', '2026-01-01'), '2026-01-01');
    assert.equal(safeDate('2026-13-01', '2026-01-01'), '2026-01-01');
    assert.equal(safeDate('2024-02-29', '2026-01-01'), '2024-02-29'); // leap year
    // sanitizeSettings: null/empty priceIntervalMin must NOT coerce to 0 (Off)
    assert.equal(sanitizeSettings({ priceIntervalMin: null }).priceIntervalMin, 5);
    assert.equal(sanitizeSettings({ priceIntervalMin: '' }).priceIntervalMin, 5);
    assert.equal(sanitizeSettings({ priceIntervalMin: 0 }).priceIntervalMin, 0);
    assert.equal(sanitizeSettings({ theme: 'neon', defaultTab: 'admin' }).theme, 'light');
    assert.equal(sanitizeSettings({ defaultTab: 'intelligence' }).defaultTab, 'intelligence');
    assert.equal(sanitizeSettings(['bad']).accent, 'cobalt');
    // saveState rejects null/array customSLs/notes and caps queue length
    assert.deepEqual(store.saveState(OTHER_SUB, null).customSLs, {});
    const st = store.saveState(OTHER_SUB, { customSLs: ['bad'], notes: ['bad'], queue: Array.from({ length: 600 }, (_, i) => ({ id: i })) });
    assert.deepEqual(st.customSLs, {});
    assert.deepEqual(st.notes, {});
    assert.equal(st.queue.length, 500);

    // Non-numeric / NaN / invalid calendar dates must not crash SQLite NOT NULL constraints
    const asId = store.createOtherAsset(OTHER_SUB, { category: 'fd', name: 'BadNum FD', invested: 'abc', current: Infinity });
    assert.ok(typeof asId === 'string');
    const savedAsset = store.listOtherAssets(OTHER_SUB).find((a) => a.id === asId);
    assert.equal(savedAsset.invested, 0);
    assert.equal(savedAsset.current, 0);

    const snapDay = store.upsertPortfolioSnapshot(OTHER_SUB, { day: '2026-02-31', invested: 'bad', current: NaN, usdInr: -5 });
    assert.notEqual(snapDay, '2026-02-31');

    const jId = store.createJournalEntry(OTHER_SUB, { sym: 'TCS', title: 'Date check', reviewDate: '2026-02-31' });
    assert.equal(store.listJournal(OTHER_SUB, 'TCS').find((j) => j.id === jId).reviewDate, '');

    const tlId = store.createTaxLot(OTHER_SUB, { sym: 'NVDA', market: 'US', buyDate: '2026-02-31', qty: 1, buyPrice: 100, fxRateAtBuy: -86 });
    const tl = store.listTaxLots(OTHER_SUB).find((l) => l.id === tlId);
    assert.notEqual(tl.buyDate, '2026-02-31');
    assert.equal(tl.fxRateAtBuy, null);

    // Backup export + restore must round-trip user_state (customSLs, notes, ipoStubs, queue)
    store.saveState(OTHER_SUB, { customSLs: { TCS: 3100 }, notes: { TCS: 'Core hold' }, ipoStubs: ['ITC'], queue: [{ sym: 'TCS' }] });
    const exported = store.exportUserBackupData(OTHER_SUB);
    store.saveState(OTHER_SUB, { customSLs: {}, notes: {}, ipoStubs: [], queue: [] });
    const restored = store.restoreUserBackupData(OTHER_SUB, exported);
    assert.equal(restored.stateRestored, true);
    assert.equal(store.getState(OTHER_SUB).customSLs.TCS, 3100);
    assert.deepEqual(store.getState(OTHER_SUB).ipoStubs, ['ITC']);

    // saveWatchlist deduplicates duplicate symbols instead of throwing PRIMARY KEY error
    const wlRes = store.saveWatchlist(OTHER_SUB, [{ sym: 'tcs', exch: 'nse' }, { sym: 'TCS', exch: 'bse' }, { sym: 'INFY' }]);
    assert.equal(wlRes.items.length, 2);
    assert.deepEqual(store.getWatchlist(OTHER_SUB).items.map((x) => x.sym), ['TCS', 'INFY']);

    // searchInstruments rejects wildcard-only queries
    assert.deepEqual(store.searchInstruments('%%__'), []);

    // cleanSym supports NSE ampersand & dot tickers while rejecting leading punctuation/flags
    assert.equal(cleanSym('m&m'), 'M&M');
    assert.equal(cleanSym('M&MFIN'), 'M&MFIN');
    assert.equal(cleanSym('BRK.B'), 'BRK.B');
    assert.equal(cleanSym('--help'), '');
    assert.equal(cleanSym('..'), '');
    assert.equal(cleanSym('&'), '');

    // readUserProfile survives malformed JSON in prices_status_json / settings_json
    db.prepare('UPDATE users SET prices_status_json = ?, settings_json = ? WHERE sub = ?').run('{broken', '{broken', OTHER_SUB);
    const prof = store.readUserProfile(OTHER_SUB);
    assert.equal(prof.pricesStatus, null);
    assert.equal(prof.settings.accent, 'cobalt');

    // pruneExpiredIpos must NOT flip or delete non-ISO close_date strings like "05 Jan 2027"
    const evalIpoId = `eval_ipo_${crypto.randomBytes(4).toString('hex')}`;
    try {
      db.prepare('INSERT INTO ipos (id, name, market, status, close_date) VALUES (?, ?, ?, ?, ?)').run(
        evalIpoId, 'Eval Non-ISO IPO', 'IN', 'upcoming', '05 Jan 2027'
      );
      store.pruneExpiredIpos(14);
      const row = db.prepare('SELECT status FROM ipos WHERE id = ?').get(evalIpoId);
      assert.equal(row?.status, 'upcoming', 'Non-ISO close_date must not be flipped/pruned');
    } finally {
      db.prepare('DELETE FROM ipos WHERE id = ?').run(evalIpoId);
    }

    // getApiMetrics clamps fractional, negative, and NaN windowDays cleanly
    assert.equal(store.getApiMetrics(NaN).windowDays, 14);
    assert.equal(store.getApiMetrics(-5).windowDays, 14);
    assert.equal(store.getApiMetrics(7.9).windowDays, 7);
    assert.equal(store.getApiMetrics(500).windowDays, 90);
  });

  it('handles riskEngine on empty user, malformed chart points, and alert evaluation edge cases', () => {
    const emptyRisk = computeRiskAndBackcast(OTHER_SUB);
    assert.deepEqual(emptyRisk.backcast, []);
    assert.equal(emptyRisk.metrics.sharpe, null);
    assert.equal(emptyRisk.metrics.annRet, null);

    // Malformed chart points (null entry) must not crash riskEngine
    db.prepare('INSERT OR REPLACE INTO user_charts (sub, sym, series_json) VALUES (?, ?, ?)').run(
      OTHER_SUB, 'TCS', JSON.stringify([['2026-01-01', 100], null, ['2026-01-02', 105]])
    );
    const badChartRisk = computeRiskAndBackcast(OTHER_SUB);
    assert.ok(Array.isArray(badChartRisk.backcast));

    // price_above with threshold 0 and missing/0 LTP must not falsely trigger
    store.createAlert(OTHER_SUB, { sym: 'TCS', kind: 'price_above', threshold: 0 });
    const ev = evaluateUserAlerts(OTHER_SUB);
    assert.equal(ev.newlyTriggered.length, 0);

    // holdingRowToObj survives corrupt JSON columns in holdings table without crashing getPortfolio
    db.prepare(
      `INSERT OR REPLACE INTO holdings (
        sub, sym, market, exch, currency, token, isin, name, sector, tier,
        qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt,
        brokers_json, score_breakdown_json, fundamentals_json, tech_json
      ) VALUES (?, ?, 'IN', 'NSE', 'INR', 0, '', 'Corrupt Row', 'IT', 'B', 1, 100, 110, 105, 100, 110, 10, 10, 5, 4.76, 100, '{bad', '{bad', '[not-obj]', 'broken')`
    ).run(OTHER_SUB, 'CORRUPT');
    const portWithCorrupt = store.getPortfolio(OTHER_SUB);
    const corruptRow = portWithCorrupt.holdings.find((h) => h.sym === 'CORRUPT');
    assert.ok(corruptRow);
    assert.deepEqual(corruptRow.brokers, []);
    assert.deepEqual(corruptRow.fundamentals, {});
    assert.deepEqual(corruptRow.tech, {});

    // db/portfolio.mjs readers survive corrupt JSON in user_portfolios, user_charts, user_state, watchlist_items
    db.prepare('INSERT OR REPLACE INTO user_portfolios (sub, as_of, cash, summary_json, sectors_json) VALUES (?, ?, 0, ?, ?)').run(
      OTHER_SUB, '2026-12-19', '{broken', '{broken'
    );
    db.prepare('INSERT OR REPLACE INTO user_charts (sub, sym, series_json) VALUES (?, ?, ?)').run(OTHER_SUB, 'BADCHART', '{broken');
    db.prepare('INSERT OR REPLACE INTO user_state (sub, updated_at, custom_sls_json, notes_json, ipo_stubs_json, queue_json) VALUES (?, ?, ?, ?, ?, ?)').run(
      OTHER_SUB, '2026-12-19', '{broken', '{broken', '{broken', '{broken'
    );
    db.prepare('INSERT OR REPLACE INTO watchlist_items (sub, sym, exch, position, status, added_at, updated_at, data_json) VALUES (?, ?, ?, 0, ?, ?, ?, ?)').run(
      OTHER_SUB, 'BADWL', 'NSE', 'ready', '2026-12-19', '2026-12-19', '{broken'
    );
    assert.deepEqual(store.getPortfolio(OTHER_SUB).sectors, []);
    assert.deepEqual(store.getChart(OTHER_SUB, 'BADCHART'), []);
    assert.ok(Array.isArray(store.getAllCharts(OTHER_SUB)));
    assert.deepEqual(store.getState(OTHER_SUB).queue, []);
    assert.ok(!store.getWatchlist(OTHER_SUB).items.some((i) => i.sym === 'BADWL'));
  });

  it('rejects undefined payload and non-string backup envelope parameters cleanly', async () => {
    await assert.rejects(() => encryptBackup(undefined, 'valid-passphrase-123'), /required/i);
    await assert.rejects(
      () => decryptBackup({
        format: 'meridian-encrypted-backup',
        version: 1,
        kdf: 'scrypt',
        cipher: 'aes-256-gcm',
        salt: ['not-a-string'],
        iv: 'AAAA',
        tag: 'AAAA',
        data: 'AAAA',
      }, 'valid-passphrase-123'),
      /malformed/i
    );
  });

  it('guards Wave 6 DB & riskEngine edge cases (saveView cap, broker cash reset, corrupt IPO/target JSON, alert thresholds, backup restore)', () => {
    // 1. upsertUserBroker resets cash & usd_inr on disconnect while preserving on partial patch
    db.prepare(
      `INSERT OR REPLACE INTO user_brokers (sub, broker_id, label, connected, status, cash, usd_inr, holdings_count, updated_at)
       VALUES (?, 'zerodha', 'Zerodha Kite', 1, 'connected', 55000, 86.5, 5, ?)`
    ).run(TEST_SUB, new Date().toISOString());
    store.upsertUserBroker(TEST_SUB, 'zerodha', { status: 'syncing' });
    let br = db.prepare("SELECT cash, usd_inr FROM user_brokers WHERE sub = ? AND broker_id = 'zerodha'").get(TEST_SUB);
    assert.equal(br.cash, 55000);
    assert.equal(br.usd_inr, 86.5);
    store.upsertUserBroker(TEST_SUB, 'zerodha', emptyBrokerState('Zerodha Kite'));
    br = db.prepare("SELECT cash, usd_inr FROM user_brokers WHERE sub = ? AND broker_id = 'zerodha'").get(TEST_SUB);
    assert.equal(br.cash, 0);
    assert.equal(br.usd_inr, null);

    // 2. saveView enforces 200-row cap even when caller supplies a nonexistent sv_* existingId
    db.prepare('DELETE FROM saved_views WHERE sub = ?').run(OTHER_SUB);
    const ins = db.prepare('INSERT INTO saved_views (id, sub, kind, name, config_json, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    const nowIso = new Date().toISOString();
    for (let i = 0; i < 200; i++) ins.run(`sv_cap_${i}`, OTHER_SUB, 'screen', `V${i}`, '{}', nowIso);
    const bypass = store.saveView(OTHER_SUB, { id: 'sv_nonexistent_bypass', kind: 'screen', name: 'Over', config: {} });
    assert.ok(bypass && typeof bypass === 'object' && bypass.error, 'saveView must enforce row cap on nonexistent sv_* ID');
    assert.equal(db.prepare('SELECT count(*) AS n FROM saved_views WHERE sub = ?').get(OTHER_SUB).n, 200);
    db.prepare('DELETE FROM saved_views WHERE sub = ?').run(OTHER_SUB);

    // 3. getRebalanceTargets survives array / non-object JSON
    db.prepare('INSERT OR REPLACE INTO rebalance_targets (sub, targets_json, updated_at) VALUES (?, ?, ?)').run(OTHER_SUB, '[]', nowIso);
    const tg1 = store.getRebalanceTargets(OTHER_SUB);
    assert.equal(tg1.inPct, 80);
    assert.deepEqual(tg1.sectors, {});
    db.prepare('INSERT OR REPLACE INTO rebalance_targets (sub, targets_json, updated_at) VALUES (?, ?, ?)').run(OTHER_SUB, '{"inPct":"bad","sectors":[]}', nowIso);
    const tg2 = store.getRebalanceTargets(OTHER_SUB);
    assert.equal(tg2.inPct, 80);
    assert.deepEqual(tg2.sectors, {});

    // 4. getIpos survives non-array strengths/risks & non-object subscription
    const evalIpoId = `eval_corrupt_ipo_${crypto.randomBytes(4).toString('hex')}`;
    db.prepare(
      `INSERT INTO ipos (id, name, market, status, open_date, close_date, subscription_json, strengths_json, risks_json)
       VALUES (?, 'Eval Corrupt IPO', 'IN', 'upcoming', '2099-01-01', '2099-01-03', '[]', '{}', 'null')`
    ).run(evalIpoId);
    try {
      const ipoRow = store.getIpos().items.find((x) => x.id === evalIpoId);
      assert.ok(ipoRow);
      assert.equal(ipoRow.subscription, null);
      assert.deepEqual(ipoRow.strengths, []);
      assert.deepEqual(ipoRow.risks, []);
    } finally {
      db.prepare('DELETE FROM ipos WHERE id = ?').run(evalIpoId);
    }

    // 5. getPortfolioSnapshots & createSharedSnapshot clamp negative/fractional days cleanly
    assert.ok(Array.isArray(store.getPortfolioSnapshots(TEST_SUB, -10)));
    assert.ok(Array.isArray(store.getPortfolioSnapshots(TEST_SUB, 3.7)));
    const sh = store.createSharedSnapshot(TEST_SUB, { title: 'Clamp test', payload: { count: 0 }, ttlDays: -5 });
    assert.ok(sh && sh.token && sh.expiresAt > nowIso);

    // 6. evaluateUserAlerts ignores 0/null price_above threshold & empty customSLs overriding tech.sl
    db.prepare(
      `INSERT OR REPLACE INTO holdings (
        sub, sym, market, exch, currency, token, isin, name, sector, tier,
        qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt,
        brokers_json, score_breakdown_json, fundamentals_json, tech_json
      ) VALUES (?, 'ALTEST', 'IN', 'NSE', 'INR', 0, '', 'Alert Test', 'IT', 'A', 10, 100, 100, 100, 1000, 1000, 0, 0, 0, 0, 100, '[]', '{}', '{}', '{"sl":105,"rsi":40}')`
    ).run(TEST_SUB);
    db.prepare('INSERT OR REPLACE INTO user_state (sub, updated_at, custom_sls_json, notes_json, ipo_stubs_json, queue_json) VALUES (?, ?, ?, ?, ?, ?)').run(
      TEST_SUB, nowIso, '{"ALTEST":""}', '{}', '[]', '[]'
    );
    db.prepare('DELETE FROM user_alerts WHERE sub = ?').run(TEST_SUB);
    const badAbove = store.createAlert(TEST_SUB, { sym: 'ALTEST', kind: 'price_above', threshold: 0, note: 'Zero thr' });
    const slAl = store.createAlert(TEST_SUB, { sym: 'ALTEST', kind: 'sl_hit', threshold: null, note: 'Tech SL' });
    const ev = evaluateUserAlerts(TEST_SUB);
    assert.ok(!ev.newlyTriggered.some((a) => a.id === badAbove), 'threshold=0 price_above must NOT falsely trigger');
    assert.ok(ev.newlyTriggered.some((a) => a.id === slAl), 'empty customSL must fall back to tech.sl and trigger sl_hit');

    // 7. restoreUserBackupData rejects Infinity qty tax lots and whitespace-only names
    const res = store.restoreUserBackupData(OTHER_SUB, {
      version: 1,
      otherAssets: [{ name: '   ', category: 'fd', invested: 100, current: 100 }],
      savedViews: [{ name: '  ', kind: 'screen', config: {} }],
      taxLots: [{ sym: 'TCS', qty: Infinity, buyPrice: 100, buyDate: '2025-01-01' }],
    });
    assert.equal(res.otherAssets, 0);
    assert.equal(res.savedViews, 0);
    assert.equal(res.taxLots, 0);

    // 8. listAllUsers, readUserProfile, and getNotificationChannels survive literal 'null'/'[]' JSON in DB
    db.prepare('UPDATE users SET settings_json = ?, prices_status_json = ? WHERE sub = ?').run('null', '[]', OTHER_SUB);
    db.prepare('INSERT OR REPLACE INTO notification_channels (sub, config_json, updated_at) VALUES (?, ?, ?)').run(OTHER_SUB, '[]', nowIso);
    const profCorrupt = store.readUserProfile(OTHER_SUB);
    assert.ok(profCorrupt && profCorrupt.pricesStatus === null && typeof profCorrupt.settings === 'object');
    const allUsers = store.listAllUsers();
    assert.ok(allUsers.some((u) => u.sub === OTHER_SUB && u.onboardingCompleted === false));
    const chCorrupt = store.getNotificationChannels(OTHER_SUB, true);
    assert.equal(chCorrupt.telegramChatId, '');
    assert.equal(chCorrupt.webhookUrl, '');

    // 9. Wave 8: safeNum/safeOptNum treat empty/null/bool as missing; createGoal keeps defaults; saveState sanitizes customSLs & strips __proto__
    assert.equal(safeNum('', 2035), 2035);
    assert.equal(safeNum('   ', 12), 12);
    assert.equal(safeNum(null, 80), 80);
    assert.equal(safeNum(true, 99), 99);
    assert.equal(safeOptNum('  '), null);
    assert.equal(safeOptNum(false), null);
    const glId = store.createGoal(OTHER_SUB, { name: '  ', targetAmount: 500000, targetYear: '', expectedCagr: '' });
    const gl = store.listGoals(OTHER_SUB).find((g) => g.id === glId);
    assert.ok(gl && gl.name === 'Goal' && gl.targetYear === 2035 && gl.expectedCagr === 12);

    const savedSt = store.saveState(OTHER_SUB, {
      customSLs: JSON.parse('{"__proto__":100,"TCS":3100,"BAD":-5,"EMPTY":""}'),
      notes: { TCS: 'hold', BAD_NON_STR: 123 },
      ipoStubs: ['tcs', 'TCS', 'bad sym!!'],
      queue: [null, 'bad', { sym: 'TCS', action: 'Buy', status: 'queued' }],
    });
    assert.deepEqual(Object.keys(savedSt.customSLs), ['TCS']);
    assert.equal(savedSt.customSLs.TCS, 3100);
    assert.deepEqual(Object.keys(savedSt.notes), ['TCS']);
    assert.deepEqual(savedSt.ipoStubs, ['TCS']);
    assert.equal(savedSt.queue.length, 1);
  });

  it('rejects non-JSON-serializable backup payload cleanly', async () => {
    await assert.rejects(() => encryptBackup(() => {}, 'valid-passphrase-123'), /JSON-serializable/i);
  });

  it('guards Wave 9 DB IPO open transition and wealth/analytics route validation', async () => {
    // 1. pruneExpiredIpos auto-transitions 'upcoming' IPO with open_date <= today <= close_date to 'open'
    const todayIst = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
    const ipoId = `eval_ipo_open_${Date.now()}`;
    db.prepare(
      `INSERT INTO ipos (id, name, market, status, open_date, close_date) VALUES (?, 'Eval Open IPO', 'IN', 'upcoming', ?, ?)`
    ).run(ipoId, todayIst, todayIst);
    try {
      store.pruneExpiredIpos(14);
      const row = db.prepare('SELECT status FROM ipos WHERE id = ?').get(ipoId);
      assert.equal(row?.status, 'open');
    } finally {
      db.prepare('DELETE FROM ipos WHERE id = ?').run(ipoId);
    }

    // 2. Route-level input validation on wealth & analytics handlers
    const invoke = async (handler, method, rawPath, bodyObj) => {
      const chunks = bodyObj !== undefined ? [Buffer.from(JSON.stringify(bodyObj), 'utf8')] : [];
      const req = Readable.from(chunks);
      req.method = method;
      req.headers = { 'content-type': 'application/json' };
      req.socket = { remoteAddress: '127.0.0.1' };
      let statusCode = 200;
      let rawOut = '';
      const res = {
        get statusCode() { return statusCode; },
        set statusCode(v) { statusCode = v; },
        setHeader() {},
        end(s) { rawOut = String(s || ''); },
      };
      const url = new URL(`http://127.0.0.1:5179${rawPath}`);
      await handler(req, res, url, { sub: TEST_SUB });
      return { status: statusCode, json: JSON.parse(rawOut || '{}') };
    };

    // Trades: reject negative buyPrice / sellPrice / charges
    assert.equal((await invoke(handleWealthRoutes, 'POST', '/api/wealth/trades', { sym: 'TCS', qty: 1, buyPrice: -10, sellPrice: 100 })).status, 400);
    assert.equal((await invoke(handleWealthRoutes, 'POST', '/api/wealth/trades', { sym: 'TCS', qty: 1, buyPrice: 100, sellPrice: -5 })).status, 400);
    assert.equal((await invoke(handleWealthRoutes, 'POST', '/api/wealth/trades', { sym: 'TCS', qty: 1, buyPrice: 100, sellPrice: 110, charges: -2 })).status, 400);

    // News: whitespace-only optional url accepted, non-string url rejected
    const newsOk = await invoke(handleWealthRoutes, 'POST', '/api/wealth/news', { sym: 'TCS', title: 'Whitespace URL test', url: '   ' });
    assert.equal(newsOk.status, 200);
    assert.equal((await invoke(handleWealthRoutes, 'POST', '/api/wealth/news', { sym: 'TCS', title: 'Bad URL type', url: 12345 })).status, 400);

    // Deals: strip pledgePct on non-pledge deal; reject out-of-range pledgePct
    const dealNonPledge = await invoke(handleWealthRoutes, 'POST', '/api/wealth/deals', { sym: 'TCS', dealType: 'promoter_buy', valueInr: 50000, pledgePct: 25 });
    assert.equal(dealNonPledge.status, 200);
    const createdDeal = dealNonPledge.json.deals.find((d) => d.id === dealNonPledge.json.id);
    assert.equal(createdDeal?.pledgePct, null);
    assert.equal((await invoke(handleWealthRoutes, 'POST', '/api/wealth/deals', { sym: 'TCS', dealType: 'pledge', pledgePct: 150 })).status, 400);

    // Alerts & tax-lots: reject invalid thresholds / negative buyPrice; toggle requires non-empty id
    assert.equal((await invoke(handleAnalyticsRoutes, 'POST', '/api/analytics/alerts', { sym: 'TCS', kind: 'price_above', threshold: -10 })).status, 400);
    assert.equal((await invoke(handleAnalyticsRoutes, 'POST', '/api/analytics/alerts', { sym: 'TCS', kind: 'rsi_below', threshold: 150 })).status, 400);
    assert.equal((await invoke(handleAnalyticsRoutes, 'POST', '/api/analytics/tax-lots', { sym: 'TCS', qty: 5, buyPrice: -100 })).status, 400);
    assert.equal((await invoke(handleAnalyticsRoutes, 'POST', '/api/analytics/alerts/toggle', { id: '  ', active: false })).status, 400);
    assert.equal((await invoke(handleWealthRoutes, 'POST', '/api/wealth/sips/toggle', { id: '', active: false })).status, 400);

    // Wave 10: buildRedactedSnapshot classifies NMS/NYQ holdings as US even if market field was missing/IN
    db.prepare('DELETE FROM holdings WHERE sub = ?').run(TEST_SUB);
    db.prepare(
      `INSERT INTO holdings (
        sub, sym, market, exch, currency, token, isin, name, sector, tier,
        qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt,
        brokers_json, score_breakdown_json, fundamentals_json, tech_json
      ) VALUES (?, 'NVDA', '', 'NMS', 'USD', 0, '', 'NVIDIA', 'Tech', 'A', 1, 10000, 12000, 11800, 10000, 12000, 2000, 20, 200, 1.7, 100, '[]', '{}', '{}', '{}')`
    ).run(TEST_SUB);
    const shareRes = await invoke(handleWealthRoutes, 'POST', '/api/wealth/shares', { title: 'Wave 10 NMS Share' });
    assert.equal(shareRes.status, 200);
    const pubSnap = store.getSharedSnapshotPublic(shareRes.json.token);
    assert.ok(pubSnap && pubSnap.payload);
    assert.equal(pubSnap.payload.usWt, 100);
    assert.equal(pubSnap.payload.inWt, 0);
    assert.equal(pubSnap.payload.holdings[0]?.market, 'US');

    // Wave 11: upsertPortfolioSnapshot ignores empty/boolean niftyClose & sp500Close; sanitizeSettings rejects boolean priceIntervalMin
    const snapDay = store.upsertPortfolioSnapshot(TEST_SUB, {
      day: '2026-12-19',
      invested: 10000,
      current: 12000,
      niftyClose: '',
      sp500Close: true,
    });
    const savedSnap = store.getPortfolioSnapshots(TEST_SUB, 30).find((s) => s.day === snapDay);
    assert.ok(savedSnap);
    assert.equal(savedSnap.niftyClose, null);
    assert.equal(savedSnap.sp500Close, null);

    const profBool = store.updateUserProfile(TEST_SUB, { settings: { priceIntervalMin: false } });
    assert.equal(profBool.settings.priceIntervalMin, 5);

    // Nifty 50 / 100 / 500 DB helpers, settings allowlist, and route validation
    assert.equal(sanitizeSettings({ defaultTab: 'indices' }).defaultTab, 'indices');
    const benchmarks = store.getIndexBenchmarks();
    const n50 = store.getIndexStocks('NIFTY50');
    const n100 = store.getIndexStocks('NIFTY100');
    const n500 = store.getIndexStocks('NIFTY500');
    assert.ok(Array.isArray(benchmarks));
    assert.ok(Array.isArray(n50) && Array.isArray(n100) && Array.isArray(n500));
    assert.ok(n50.length <= n100.length && n100.length <= n500.length);
    if (n50.length > 0) {
      assert.equal(n50.length, 50);
      assert.equal(n100.length, 100);
      assert.ok(n500.length >= 490);
      const sample = store.getIndexStockBySym(n50[0].sym);
      assert.ok(sample && sample.sym === n50[0].sym && typeof sample.fundamentals === 'object' && typeof sample.tech === 'object');
      const idxRes = await invoke(handleIndicesRoutes, 'GET', '/api/indices?index=NIFTY50');
      assert.equal(idxRes.status, 200);
      assert.equal(idxRes.json.ok, true);
      assert.equal(idxRes.json.items.length, 50);
      const stRes = await invoke(handleIndicesRoutes, 'GET', `/api/indices/stock?sym=${encodeURIComponent(n50[0].sym)}`);
      assert.equal(stRes.status, 200);
      assert.equal(stRes.json.stock.sym, n50[0].sym);
      assert.ok(Array.isArray(stRes.json.stock.series));
      assert.ok(Array.isArray(stRes.json.stock.patterns));
    }
    const badSymRes = await invoke(handleIndicesRoutes, 'GET', '/api/indices/stock?sym=bad!!sym');
    assert.equal(badSymRes.status, 400);
    const nonAdminFull = await invoke(handleIndicesRoutes, 'POST', '/api/indices/refresh', { mode: 'full' });
    assert.equal(nonAdminFull.status, 403);

    // Waves 12-14: boolean rejections, US chart collision guard, Nifty alerts fallback, listAllUsers NMS/OTC, malformed JSON 400
    assert.equal((await invoke(handleWealthRoutes, 'POST', '/api/wealth/cashflows', { amount: true, kind: 'deposit' })).status, 400);
    assert.equal((await invoke(handleWealthRoutes, 'POST', '/api/wealth/cashflows', { amount: '', kind: 'deposit' })).status, 400);
    // Malformed JSON in PUT /api/profile and POST /api/analytics/snapshots must return 400
    const invokeRaw = async (handler, method, rawUrl, rawStr) => {
      const req = Readable.from([Buffer.from(rawStr)]);
      req.method = method;
      req.headers = { 'content-type': 'application/json' };
      const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(s) { this.body = s; } };
      await handler(req, res, new URL(`http://127.0.0.1:5179${rawUrl}`), { sub: TEST_SUB, session: { sub: TEST_SUB, profile: { email: 'user@example.com' }, isAdminFlag: false, pwv: '' } });
      return res.statusCode;
    };
    assert.equal(await invokeRaw(handleAccountRoutes, 'PUT', '/api/profile', '{bad-json'), 400);
    assert.equal(await invokeRaw(handleAnalyticsRoutes, 'POST', '/api/analytics/snapshots', '{bad-json'), 400);

    // Boolean threshold/fx/sector/ttlDays guards in DB helpers
    const boolAlId = store.createAlert(TEST_SUB, { sym: 'TCS', kind: 'price_below', threshold: true });
    const boolAl = store.listAlerts(TEST_SUB).find((a) => a.id === boolAlId);
    assert.equal(boolAl?.threshold, null);
    const boolLotId = store.createTaxLot(TEST_SUB, { sym: 'TCS', qty: 2, buyPrice: 100, fxRateAtBuy: true, soldPrice: false });
    const boolLot = store.listTaxLots(TEST_SUB).find((l) => l.id === boolLotId);
    assert.equal(boolLot?.fxRateAtBuy, null);
    assert.equal(boolLot?.soldPrice, null);
    const boolTgt = store.saveRebalanceTargets(TEST_SUB, { inPct: 70, sectors: { IT: true, Pharma: 15 } });
    assert.equal(Object.prototype.hasOwnProperty.call(boolTgt.sectors, 'IT'), false);
    assert.equal(boolTgt.sectors.Pharma, 15);
    const boolShare = store.createSharedSnapshot(TEST_SUB, { title: 'Bool TTL', payload: {}, ttlDays: true });
    const ttlDiffDays = (Date.parse(boolShare.expiresAt) - Date.now()) / 86400000;
    assert.ok(ttlDiffDays > 6.5 && ttlDiffDays < 7.5, `Expected 7-day default for boolean ttlDays, got ${ttlDiffDays}`);
    store.deleteSharedSnapshot(TEST_SUB, boolShare.token);

    // upsertUserBroker NaN holdingsCount -> 0; listAllUsers classifies NMS/OTC as US even with empty market
    store.upsertUserBroker(TEST_SUB, 'custom', { label: 'Other', holdingsCount: 'not-a-num' });
    assert.equal(store.getUserBrokers(TEST_SUB).custom.holdingsCount, 0);
    const listedUser = store.listAllUsers().find((u) => u.sub === TEST_SUB);
    assert.equal(listedUser?.usCount, 1);
    assert.equal(listedUser?.inCount, 0);

    // getChart normalizes lowercase sym; GET /api/chart?market=US never falls back to NSE index_charts
    db.prepare('INSERT OR REPLACE INTO user_charts (sub, sym, series_json) VALUES (?, ?, ?)').run(
      TEST_SUB, 'MYTEST', JSON.stringify([['2026-12-18', 100]])
    );
    assert.equal(store.getChart(TEST_SUB, 'mytest').length, 1);
    if (n50.length > 0) {
      const nSym = n50[0].sym;
      assert.ok(typeof n50[0].tier === 'string' && n50[0].tier.length > 0);
      const usChartRes = await invoke(handlePortfolioRoutes, 'GET', `/api/chart?sym=${encodeURIComponent(nSym)}&market=US`);
      assert.deepEqual(usChartRes.json, []);
      const inChartRes = await invoke(handlePortfolioRoutes, 'GET', `/api/chart?sym=${encodeURIComponent(nSym)}&market=IN`);
      assert.ok(Array.isArray(inChartRes.json) && inChartRes.json.length > 0);

      // evaluateUserAlerts evaluates Nifty 50/100/500 stock even when not owned or watchlisted
      const niftyAlId = store.createAlert(TEST_SUB, { sym: nSym, kind: 'price_above', threshold: 1 });
      const evalRes = evaluateUserAlerts(TEST_SUB);
      assert.ok(evalRes.newlyTriggered.some((a) => a.id === niftyAlId), `Expected Nifty alert on ${nSym} to trigger`);
      store.deleteAlert(TEST_SUB, niftyAlId);
    }

    // restoreUserBackupData rejects boolean qty and non-object entries in taxLots
    const restCounts = store.restoreUserBackupData(TEST_SUB, {
      version: 1,
      taxLots: [null, 'bad', { sym: 'TCS', qty: true, buyPrice: 100 }, { sym: 'TCS', qty: 3, buyPrice: 3000 }],
    });
    assert.equal(restCounts.taxLots, 1);

    // Security hardening: non-admin cannot trigger host MCP watchlist fetch or US broker-only MCP price refresh, and sees autoFetch=false
    const wlNonAdmin = await invoke(handleMarketRoutes, 'POST', '/api/watchlist/fetch', { symbols: [{ sym: 'TCS', exch: 'NSE' }] });
    assert.equal(wlNonAdmin.status, 403);
    const prUsNonAdmin = await invoke(handleMarketRoutes, 'POST', '/api/prices/refresh', { includeIn: false, includeUs: true, skipNifty: true });
    assert.equal(prUsNonAdmin.status, 403);
    const capNonAdmin = await invoke(handleAccountRoutes, 'GET', '/api/capabilities');
    assert.equal(capNonAdmin.status, 200);
    assert.equal(capNonAdmin.json.autoFetch, false);

    // 10-feature suite: FIFO Tradebook importer, Trailing Stops, Stock+Fund Overlap, US indices, Nifty X-Ray/Scanner/Upgrades/RRG/Backtester
    const sampleCsv = [
      'symbol,trade_date,exchange,trade_type,quantity,price,charges',
      'INFY-EQ,2025-01-10,NSE,BUY,10,1500,20',
      'INFY-EQ,2025-03-15,NSE,BUY,5,1600,10',
      'INFY-EQ,2025-08-20,NSE,SELL,12,1800,24',
    ].join('\n');
    const parsedTb = parseAndMatchTradebook(sampleCsv);
    assert.equal(parsedTb.mode, 'tradebook');
    assert.equal(parsedTb.closedTrades.length, 2); // 10 from lot 1 + 2 from lot 2 FIFO
    assert.equal(parsedTb.closedTrades[0].qty, 10);
    assert.equal(parsedTb.closedTrades[1].qty, 2);
    assert.equal(parsedTb.openLots.length, 1);
    assert.equal(parsedTb.openLots[0].qty, 3);
    assert.equal(parsedTb.openLots[0].buyPrice, 1600);

    const directPnlCsv = 'symbol,buy_date,sell_date,qty,buy_price,sell_price,charges\nTCS,2024-01-05,2025-06-10,5,3200,3800,15';
    const parsedPnl = parseAndMatchTradebook(directPnlCsv);
    assert.equal(parsedPnl.mode, 'pnl');
    assert.equal(parsedPnl.closedTrades.length, 1);

    const impRes1 = importTradebookToDb(TEST_SUB, sampleCsv, { importClosed: true, importOpenLots: true, importCashflows: true });
    assert.equal(impRes1.ok, true);
    assert.equal(impRes1.insertedClosed, 2);
    assert.equal(impRes1.insertedLots, 1);
    assert.equal(impRes1.insertedFlows, 3);
    // Re-importing identical CSV deduplicates cleanly
    const impRes2 = importTradebookToDb(TEST_SUB, sampleCsv, { importClosed: true, importOpenLots: true, importCashflows: true });
    assert.equal(impRes2.insertedClosed, 0);
    assert.equal(impRes2.insertedLots, 0);
    assert.ok(impRes2.duplicatesSkipped >= 6);

    // Dynamic Trailing Stop-Loss: high-water peak ratchets up & triggers on breach
    const tsCalc = computeTrailingStopLevel({ mode: 'pct', param: 10, peakPrice: 100, active: true }, 120, null);
    assert.equal(tsCalc.peakPrice, 120);
    assert.equal(tsCalc.stopLevel, 108);
    assert.equal(tsCalc.status, 'safe');
    const tsHit = computeTrailingStopLevel({ mode: 'atr', param: 2, peakPrice: 100, active: true }, 89, 5);
    assert.equal(tsHit.stopLevel, 90);
    assert.equal(tsHit.hit, true);
    assert.equal(tsHit.status, 'triggered');

    const tsPost = await invoke(handleAnalyticsRoutes, 'POST', '/api/analytics/trailing-stops', { sym: 'NVDA', mode: 'pct', param: 10, peakPrice: 15000 });
    assert.equal(tsPost.status, 200);
    assert.ok(tsPost.json.trailingStops.some((t) => t.sym === 'NVDA' && t.status === 'triggered')); // LTP 12000 <= 13500
    const tsGet = await invoke(handleAnalyticsRoutes, 'GET', '/api/analytics/trailing-stops');
    assert.equal(tsGet.status, 200);
    assert.ok(evaluateTrailingStops(TEST_SUB).trailingStops.length >= 1);

    // Stock + ETF / Mutual Fund Overlap X-Ray
    store.createOtherAsset(TEST_SUB, { category: 'mutual_fund', name: 'Nifty 50 Index Direct Growth', invested: 100000, current: 120000 });
    const ovlRes = await invoke(handleAnalyticsRoutes, 'GET', '/api/analytics/overlap');
    assert.equal(ovlRes.status, 200);
    assert.equal(ovlRes.json.ok, true);
    assert.ok(ovlRes.json.summary && Array.isArray(ovlRes.json.overlaps));
    assert.ok(computeStockFundOverlap(TEST_SUB).summary.matchedFundCount >= (n50.length > 0 ? 1 : 0));

    // US Nasdaq 100 / S&P 500 DB + routes + non-admin full-sync 403 guard
    const usStatus = store.getUsIndexStatus();
    const usRes = await invoke(handleIndicesRoutes, 'GET', '/api/indices/us?index=NASDAQ100');
    assert.equal(usRes.status, 200);
    assert.equal(usRes.json.ok, true);
    assert.ok(Array.isArray(usRes.json.items));
    if (usStatus.nasdaq100 > 0) {
      assert.ok(usRes.json.items.length >= 95);
      const usSt = await invoke(handleIndicesRoutes, 'GET', `/api/indices/us/stock?sym=${encodeURIComponent(usRes.json.items[0].sym)}`);
      assert.equal(usSt.status, 200);
      assert.equal(usSt.json.stock.market, 'US');
    }
    const usNonAdminFull = await invoke(handleIndicesRoutes, 'POST', '/api/indices/us/refresh', { mode: 'full' });
    assert.equal(usNonAdminFull.status, 403);

    // Nifty X-Ray, Scanner, Upgrades, RRG Rotation, and Backtester engines + routes
    const xray = computePortfolioXray(TEST_SUB);
    assert.ok(Array.isArray(xray.buckets) && Array.isArray(xray.missingLeaders));
    const scan = scanNiftyPatternsAndBreakouts({ index: 'NIFTY50', minScore: 0 });
    assert.ok(Array.isArray(scan.items) && Array.isArray(scan.setupCounts));
    const upg = computeUpgradeIdeas(TEST_SUB);
    assert.ok(Array.isArray(upg.items));
    const rrg = computeSectorRotation(TEST_SUB);
    assert.ok(Array.isArray(rrg.sectors) && typeof rrg.quadSummary === 'object');
    const bt = runNiftyBacktest({ index: 'NIFTY50', minScore: 50, topN: 10, rebalance: 'quarterly' });
    assert.equal(bt.ok, true);
    assert.ok(Array.isArray(bt.curve) && Array.isArray(bt.selectedStocks));
    const btRoute = await invoke(handleIndicesRoutes, 'POST', '/api/indices/backtest', { index: 'NIFTY50', topN: 5 });
    assert.equal(btRoute.status, 200);
    assert.equal(btRoute.json.ok, true);

    // Security regression guards: CSV DoS / overflow / control-char stripping, trailing-stop validation & backup restore
    const tooBigCsv = parseAndMatchTradebook('a'.repeat(2 * 1024 * 1024 + 5));
    assert.ok(tooBigCsv.error && tooBigCsv.status === 400);
    const commaFlood = parseAndMatchTradebook(`symbol,trade_date,trade_type,quantity,price${','.repeat(10000)}\nINFY,2025-01-10,BUY,10,1500`);
    assert.equal(commaFlood.mode, 'tradebook');
    assert.equal(commaFlood.openLots.length, 1);
    const overflowCsv = parseAndMatchTradebook('symbol,trade_date,trade_type,quantity,price,notes\nINFY,2025-01-10,BUY,1e300,1e300,bad\nTCS,2025-01-10,BUY,2,3500,hi\u0007there');
    assert.equal(overflowCsv.openLots.length, 1);
    assert.equal(overflowCsv.openLots[0].sym, 'TCS');
    assert.equal(overflowCsv.skippedCount, 1);
    const ctrlPnl = parseAndMatchTradebook('symbol,buy_date,sell_date,qty,buy_price,sell_price,notes\nTCS,2024-01-01,2025-01-01,2,3000,3500,"clean\u0000\u0007note"');
    assert.ok(!/[\u0000-\u001f\u007f]/.test(ctrlPnl.closedTrades[0].notes));

    assert.equal((await invoke(handleAnalyticsRoutes, 'POST', '/api/analytics/trailing-stops', { sym: 'NVDA', mode: 'pct', param: 999 })).status, 400);
    assert.equal((await invoke(handleAnalyticsRoutes, 'POST', '/api/analytics/trailing-stops', { sym: 'NVDA', mode: 'atr', param: 0.1 })).status, 400);
    assert.equal((await invoke(handleAnalyticsRoutes, 'POST', '/api/analytics/trailing-stops', { sym: 'NVDA', mode: 'pct', param: 10, peakPrice: -50 })).status, 400);
    assert.equal((await invoke(handleAnalyticsRoutes, 'POST', '/api/analytics/trailing-stops', { sym: 'NVDA', mode: 'pct', param: 10, peakPrice: true })).status, 400);

    const tsRestore = store.restoreUserBackupData(TEST_SUB, {
      version: 1,
      trailingStops: [
        { sym: 'TCS', mode: 'pct', param: true, peakPrice: 100 },
        { sym: 'INFY', mode: 'pct', param: 10, peakPrice: -5 },
        { sym: 'RELIANCE', mode: 'pct', param: 12, peakPrice: 1500 },
      ],
    });
    assert.equal(tsRestore.trailingStops, 1);

    // Wave 17 edge cases:
    // 1. GET /api/indices/scanner with omitted setup/pattern/bias defaults to ALL (never empty string filtering out all rows)
    if (n50.length > 0) {
      const scanDefaultRes = await invoke(handleIndicesRoutes, 'GET', '/api/indices/scanner?index=NIFTY500&minScore=0');
      assert.equal(scanDefaultRes.status, 200);
      assert.ok(scanDefaultRes.json.matchedCount > 0, 'Scanner with omitted setup/pattern/bias must return matches');
    }

    // 2. US index tech levels & chart series scale from USD -> INR using fxRate (matching StockDrawer / PriceChart convention)
    if (usStatus.nasdaq100 > 0) {
      const usAllRes = await invoke(handleIndicesRoutes, 'GET', '/api/indices/us?index=ALL');
      assert.equal(usAllRes.status, 200);
      assert.ok(usAllRes.json.items.length >= 500, `Expected >=500 combined US stocks, got ${usAllRes.json.items.length}`);
      const nvda100 = store.getUsIndexStockBySym('NVDA', 100);
      const nvda50 = store.getUsIndexStockBySym('NVDA', 50);
      assert.ok(nvda100 && nvda50);
      assert.ok(Math.abs(nvda100.ltp - nvda50.ltp * 2) < 1, 'US LTP must scale linearly with fxRate');
      if (nvda100.tech?.s1 && nvda50.tech?.s1) {
        assert.ok(Math.abs(nvda100.tech.s1 - nvda50.tech.s1 * 2) < 1, 'US tech.s1 must scale linearly with fxRate');
      }
      if (nvda100.tech?.rsi != null && nvda50.tech?.rsi != null) {
        assert.equal(nvda100.tech.rsi, nvda50.tech.rsi, 'Dimensionless RSI must NOT be scaled by fxRate');
      }
      if (nvda100.series.length > 0 && nvda50.series.length > 0) {
        assert.ok(Math.abs(nvda100.series[0][1] - nvda50.series[0][1] * 2) < 1, 'US chart close must scale with fxRate');
        assert.equal(nvda100.series[0][8], nvda50.series[0][8], 'US chart volume must NOT be scaled by fxRate');
      }
    }

    // 3. Tradebook CSV: BONUS/SPLIT never treated as BUY/SELL; dust qty 1e-9 rejected; sellDate < buyDate rejected; Rs./NMS/US date parsed
    const w17Csv = [
      'symbol,trade_date,exchange,trade_type,quantity,price,charges',
      'INFY,Jan 15 2025,NSE,BONUS,5,0,0',
      'INFY,Jan 16 2025,NSE,SPLIT,5,0,0',
      'INFY,Jan 17 2025,NSE,BUY,0.000000001,1500,0',
      'NVDA,"Jan 18, 2025",NMS,BUY,2,"Rs. 120.50",1',
    ].join('\n');
    const w17Tb = parseAndMatchTradebook(w17Csv);
    assert.equal(w17Tb.openLots.length, 1);
    assert.equal(w17Tb.openLots[0].sym, 'NVDA');
    assert.equal(w17Tb.openLots[0].market, 'US');
    assert.equal(w17Tb.openLots[0].buyDate, '2025-01-18');
    assert.equal(w17Tb.openLots[0].buyPrice, 120.5);
    assert.equal(w17Tb.skippedCount, 3);
    const badDatePnl = parseAndMatchTradebook('symbol,buy_date,sell_date,qty,buy_price,sell_price\nTCS,2025-06-10,2025-01-01,5,3000,3500');
    assert.equal(badDatePnl.closedTrades.length, 0);
    assert.equal(badDatePnl.skippedCount, 1);

    // 4. Overlap X-Ray: Large & Mid Cap maps to NIFTY100 and NMS holding classifies as US
    store.createOtherAsset(TEST_SUB, { category: 'mutual_fund', name: 'HDFC Large & Mid Cap Direct Growth', invested: 50000, current: 60000 });
    const ovl17 = computeStockFundOverlap(TEST_SUB);
    if (n50.length > 0) {
      assert.ok(ovl17.matchedFunds.some((f) => f.name.includes('Large & Mid Cap') && f.basket === 'NIFTY100'));
    }
    assert.ok(ovl17.topConcentrations.some((c) => c.sym === 'NVDA' && c.market === 'US'));

    // Wave 19 edge cases:
    // 1. Multiset partial-fill deduplication: 2 identical partial fills in one CSV BOTH import; re-import skips BOTH
    const partialFillCsv = [
      'symbol,trade_date,order_execution_time,exchange,trade_type,quantity,price,charges',
      'WIPRO,2025-02-01,9:15:00,NSE,BUY,10,300,5',
      'WIPRO,2025-02-01,9:15:00,NSE,BUY,10,300,5',
      'WIPRO,2025-02-01,10:05:00,NSE,SELL,10,330,5',
      'WIPRO,2025-02-01,10:05:00,NSE,SELL,10,330,5',
      'NIFTY25FEB,2025-02-01,10:10:00,NFO,BUY,50,100,10',
      'BONUSCO,2025-02-01,10:15:00,NSE,BUY,5,0,0',
    ].join('\n');
    const pf1 = importTradebookToDb(TEST_SUB, partialFillCsv, { importClosed: true, importOpenLots: true, importCashflows: true });
    assert.equal(pf1.ok, true);
    assert.equal(pf1.insertedClosed, 2, 'Both identical intra-CSV partial fills must be imported');
    assert.equal(pf1.insertedLots, 1, 'Zero-price open lot imports, NFO row is skipped');
    assert.equal(pf1.insertedFlows, 4, 'Zero-price BUY must NOT create a 0-amount cashflow');
    assert.equal(pf1.skippedCount, 1, 'NFO exchange must be skipped even without segment column');
    const pf2 = importTradebookToDb(TEST_SUB, partialFillCsv, { importClosed: true, importOpenLots: true, importCashflows: true });
    assert.equal(pf2.insertedClosed, 0);
    assert.equal(pf2.insertedLots, 0);
    assert.equal(pf2.insertedFlows, 0);
    assert.equal(pf2.duplicatesSkipped, 7, 'Re-importing identical CSV must skip all 7 rows cleanly');

    // US tradebook realizedPnlEstimate scales USD net P&L into INR using FX
    const usTbCsv = [
      'symbol,trade_date,exchange,trade_type,quantity,price,charges',
      'AAPL,2025-01-05,NASDAQ,BUY,10,200,0',
      'AAPL,2025-06-05,NASDAQ,SELL,10,210,0',
    ].join('\n');
    const usDry = importTradebookToDb(TEST_SUB, usTbCsv, { dryRun: true });
    assert.equal(usDry.ok, true);
    assert.ok(usDry.realizedPnlEstimate >= 8000, `Expected FX-scaled INR P&L (~₹8600 for +$100), got ${usDry.realizedPnlEstimate}`);

    // 2. Paused trailing stop freezes peakPrice instead of ratcheting upward; NMS holding classifies as US
    const pausedCalc = computeTrailingStopLevel({ mode: 'pct', param: 10, peakPrice: 100, active: false }, 140, null);
    assert.equal(pausedCalc.peakPrice, 100, 'Paused trailing stop must freeze peakPrice');
    assert.equal(pausedCalc.status, 'paused');
    const nmsTsId = store.upsertTrailingStop(TEST_SUB, { sym: 'NVDA', mode: 'pct', param: 10, peakPrice: 10000, active: true });
    const evalTs19 = evaluateTrailingStops(TEST_SUB);
    const nmsTsRow = evalTs19.trailingStops.find((s) => s.id === nmsTsId);
    assert.equal(nmsTsRow?.market, 'US', 'NMS holding in trailing stops must report market=US');

    // 3. runNiftyBacktest handles lowercase sector='all' cleanly
    if (n50.length > 0) {
      const btLower = runNiftyBacktest({ index: 'NIFTY50', sector: 'all', topN: 5 });
      assert.equal(btLower.ok, true);
      assert.ok(btLower.selectedCount > 0, 'Lowercase sector="all" must not filter out all stocks');
    }

    // Wave 20 edge cases:
    // Manual sl_hit alert with omitted/empty threshold succeeds (uses stock custom/tech SL), while invalid negative/boolean sl_hit threshold rejects with 400
    const slEmptyRes = await invoke(handleAnalyticsRoutes, 'POST', '/api/analytics/alerts', { sym: 'TCS', kind: 'sl_hit', threshold: '' });
    assert.equal(slEmptyRes.status, 200);
    assert.equal(slEmptyRes.json.ok, true);
    assert.equal((await invoke(handleAnalyticsRoutes, 'POST', '/api/analytics/alerts', { sym: 'TCS', kind: 'sl_hit', threshold: -10 })).status, 400);
    assert.equal((await invoke(handleAnalyticsRoutes, 'POST', '/api/analytics/alerts', { sym: 'TCS', kind: 'sl_hit', threshold: true })).status, 400);
    if (slEmptyRes.json.id) store.deleteAlert(TEST_SUB, slEmptyRes.json.id);
  });

  it('persists IST schedules, paper-trading sandboxes, forensic filing vault, AMFI asset NAVs, and atomic corporate-action lot splits', () => {
    // 1. IST Scheduler
    const savedSch = store.saveUserSchedule(TEST_SUB, { enabled: true, autoSnapshotTime: '15:40', preMarketDigest: true });
    assert.equal(savedSch.config.enabled, true);
    assert.equal(savedSch.config.autoSnapshotTime, '15:40');
    store.recordScheduleRun(TEST_SUB, 'auto_snapshot', { ok: true, summary: 'test' });
    assert.ok(store.getUserSchedule(TEST_SUB).lastRuns.auto_snapshot?.ok);

    // 2. Paper-Trading Sandbox (open, insufficient cash guard, close & cash credit)
    const pfId = store.createPaperPortfolio(TEST_SUB, { name: 'Eval Sandbox', strategy: 'momentum', initialCash: 100_000 });
    assert.ok(typeof pfId === 'string');
    const overBuy = store.openPaperTrade(TEST_SUB, { portfolioId: pfId, sym: 'TCS', market: 'IN', qty: 100, entryPrice: 3500 });
    assert.ok(overBuy?.error, 'Must reject paper order exceeding sandbox cash');
    const ptId = store.openPaperTrade(TEST_SUB, { portfolioId: pfId, sym: 'TCS', market: 'IN', qty: 10, entryPrice: 3500, sl: 3200, target: 4000 });
    assert.ok(typeof ptId === 'string');
    assert.equal(store.listPaperPortfolios(TEST_SUB).find((p) => p.id === pfId).cash, 65_000);
    assert.equal(store.closePaperTrade(TEST_SUB, ptId, 3800), true);
    assert.equal(store.listPaperPortfolios(TEST_SUB).find((p) => p.id === pfId).cash, 103_000);

    // 3. Filing Vault & Forensic Red Flags
    const flId = store.createFilingNote(TEST_SUB, {
      sym: 'TCS',
      filingType: 'quarterly',
      period: 'Q3 FY27',
      title: 'Q3 Update',
      promoterPct: 50,
      pledgePct: 18.5,
      cfoToPat: 0.45,
      debtToEquity: 1.9,
      guidanceStatus: 'cut',
      summary: 'Auditor resignation mentioned in note 12.',
    });
    assert.ok(typeof flId === 'string');
    const filings = store.listFilingNotes(TEST_SUB, 'TCS');
    assert.ok(filings[0].redFlags.length >= 4, `Expected >=4 forensic flags, got ${filings[0].redFlags.length}`);

    // 4. Corporate Action Atomic Lot Adjustment (5:1 split)
    const lotId = store.createTaxLot(TEST_SUB, { sym: 'SPLITME', market: 'IN', buyDate: '2025-01-10', qty: 10, buyPrice: 1000 });
    assert.ok(typeof lotId === 'string');
    const adj = store.adjustLotsForCorporateAction(TEST_SUB, { sym: 'SPLITME', market: 'IN', actionType: 'split', ratioNew: 5, ratioOld: 1, effectiveDate: '2026-01-01' });
    assert.equal(adj.adjustedCount, 1);
    const updatedLot = store.listTaxLots(TEST_SUB).find((l) => l.id === lotId);
    assert.equal(updatedLot.qty, 50);
    assert.equal(updatedLot.buyPrice, 200);

    // 5. AMFI NAV update on other_assets + custom_screen saved view
    const mfId = store.createOtherAsset(TEST_SUB, { category: 'mutual_fund', name: 'PPFAS Direct', units: 100, invested: 5000, current: 7000, amfiCode: '122639', planType: 'direct' });
    assert.equal(store.updateOtherAssetNav(TEST_SUB, mfId, { nav: 85.5, navDate: '18-Dec-2026' }), true);
    const mfRow = store.listOtherAssets(TEST_SUB).find((a) => a.id === mfId);
    assert.equal(mfRow.current, 8550);
    const svId = store.saveView(TEST_SUB, { kind: 'custom_screen', name: 'High ROE', config: { universe: 'ALL', rules: [{ field: 'roe', op: '>=', value: 18 }] } });
    assert.ok(typeof svId === 'string');
    assert.ok(store.listSavedViews(TEST_SUB, 'custom_screen').some((v) => v.id === svId));
  });

  it('guards Waves 23-26 DB, scheduler, backup restore, custom_screen routes, and screener validation edge cases', async () => {
    const invoke = async (handler, method, rawPath, bodyObj) => {
      const chunks = bodyObj !== undefined ? [Buffer.from(JSON.stringify(bodyObj), 'utf8')] : [];
      const req = Readable.from(chunks);
      req.method = method;
      req.headers = { 'content-type': 'application/json' };
      req.socket = { remoteAddress: '127.0.0.1' };
      let statusCode = 200;
      let rawOut = '';
      const res = {
        get statusCode() { return statusCode; },
        set statusCode(v) { statusCode = v; },
        setHeader() {},
        end(s) { rawOut = String(s || ''); },
      };
      const url = new URL(`http://127.0.0.1:5179${rawPath}`);
      await handler(req, res, url, { sub: TEST_SUB });
      return { status: statusCode, json: JSON.parse(rawOut || '{}') };
    };

    // 1. Scheduler IST h23 midnight formatting (never "24:00"), window catch-up, prototype key & boolean weeklyReviewDay guard
    const midnightIstUtc = new Date('2026-12-18T18:30:00Z'); // 00:00 IST on 2026-12-19
    assert.equal(getIstClock(midnightIstUtc).hhmm, '00:00');
    assert.equal(isDueWithinWindow('15:40', '15:40'), true);
    assert.equal(isDueWithinWindow('15:45', '15:40'), true);
    assert.equal(isDueWithinWindow('15:39', '15:40'), false);
    assert.equal(isDueWithinWindow('16:00', '15:40'), false);
    const schBool = store.saveUserSchedule(TEST_SUB, { enabled: true, weeklyReviewDay: true });
    assert.equal(schBool.config.weeklyReviewDay, 0);
    store.recordScheduleRun(TEST_SUB, '__proto__', { ok: true });
    store.recordScheduleRun(TEST_SUB, 'auto_snapshot', { ok: true });
    const runs = store.getUserSchedule(TEST_SUB).lastRuns;
    assert.equal(Object.prototype.hasOwnProperty.call(runs, '__proto__'), false);
    assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(runs.auto_snapshot?.day || ''));

    // 2. Paper portfolio initialCash & negative SL/target validation; Filing Vault percentage/DE validation
    assert.ok(store.createPaperPortfolio(TEST_SUB, { name: 'Neg', initialCash: -50000 })?.error);
    assert.ok(store.createPaperPortfolio(TEST_SUB, { name: 'Bool', initialCash: true })?.error);
    const pfId = store.createPaperPortfolio(TEST_SUB, { name: 'Restore Lab', strategy: 'value', initialCash: 200_000 });
    assert.ok(typeof pfId === 'string');
    assert.ok(store.openPaperTrade(TEST_SUB, { portfolioId: pfId, sym: 'TCS', qty: 1, entryPrice: 3000, sl: -10 })?.error);
    const ptId = store.openPaperTrade(TEST_SUB, { portfolioId: pfId, sym: 'TCS', qty: 10, entryPrice: 3000 });
    assert.ok(typeof ptId === 'string');

    assert.ok(store.createFilingNote(TEST_SUB, { sym: 'TCS', title: 'Bad Prom', promoterPct: 120 })?.error);
    assert.ok(store.createFilingNote(TEST_SUB, { sym: 'TCS', title: 'Bad Pledge', pledgePct: -5 })?.error);
    assert.ok(store.createFilingNote(TEST_SUB, { sym: 'TCS', title: 'Bad DE', debtToEquity: -1 })?.error);

    // 3. Backup export + restore preserves paperPortfolios cash, remapped paperTrades, and filingNotes, and skips oversized savedViews without aborting
    const bk = store.exportUserBackupData(TEST_SUB);
    bk.savedViews = [...(bk.savedViews || []), { name: 'TooBig', kind: 'screen', config: { blob: 'x'.repeat(20_000) } }];
    const rest = store.restoreUserBackupData(OTHER_SUB, bk);
    assert.ok(rest.paperPortfolios >= 1 && rest.paperTrades >= 1 && rest.filingNotes >= 1);
    const restPf = store.listPaperPortfolios(OTHER_SUB).find((p) => p.name === 'Restore Lab');
    assert.ok(restPf && restPf.cash === 170_000, `Expected preserved paper cash 170000, got ${restPf?.cash}`);
    assert.ok(store.listPaperTrades(OTHER_SUB, restPf.id).some((t) => t.sym === 'TCS' && t.qty === 10));

    // 4. Corporate-action lot adjuster skips lots sold on/before ex-date and rejects extreme ratios (> 1000)
    const soldLotId = store.createTaxLot(TEST_SUB, { sym: 'SOLDCORP', market: 'IN', buyDate: '2024-01-01', qty: 10, buyPrice: 500, soldDate: '2025-06-01', soldPrice: 700 });
    const openLotId = store.createTaxLot(TEST_SUB, { sym: 'SOLDCORP', market: 'IN', buyDate: '2024-01-01', qty: 10, buyPrice: 500 });
    const adj = store.adjustLotsForCorporateAction(TEST_SUB, { sym: 'SOLDCORP', market: 'IN', actionType: 'split', ratioNew: 2, ratioOld: 1, effectiveDate: '2025-07-01' });
    assert.equal(adj.adjustedCount, 1);
    const lotsAfter = store.listTaxLots(TEST_SUB);
    assert.equal(lotsAfter.find((l) => l.id === soldLotId).qty, 10, 'Sold lot before ex-date must stay untouched');
    assert.equal(lotsAfter.find((l) => l.id === openLotId).qty, 20);
    assert.ok(store.adjustLotsForCorporateAction(TEST_SUB, { sym: 'SOLDCORP', actionType: 'split', ratioNew: 5000, ratioOld: 1 })?.error);

    // 5. updateOtherAssetNav scales current proportionally when units is null and prior last_nav > 0
    const noUnitMf = store.createOtherAsset(TEST_SUB, { category: 'mutual_fund', name: 'No Units MF', invested: 100_000, current: 100_000, lastNav: 50 });
    assert.equal(store.updateOtherAssetNav(TEST_SUB, noUnitMf, { nav: 60, navDate: '19-Dec-2026' }), true);
    assert.equal(store.listOtherAssets(TEST_SUB).find((a) => a.id === noUnitMf).current, 120_000);

    // 6. Saved Views route supports kind='custom_screen' across POST, GET, DELETE, and scheduler evaluates expression rules
    const svPost = await invoke(handleAnalyticsRoutes, 'POST', '/api/analytics/saved-views', {
      kind: 'custom_screen',
      name: 'Eval Custom Screen',
      config: { universe: 'NIFTY50', rules: [], expression: 'SCORE >= 50', alertEnabled: true },
    });
    assert.equal(svPost.status, 200);
    assert.ok(svPost.json.views.some((v) => v.id === svPost.json.id && v.kind === 'custom_screen'));
    const svGet = await invoke(handleAnalyticsRoutes, 'GET', '/api/analytics/saved-views?kind=custom_screen');
    assert.equal(svGet.status, 200);
    assert.ok(svGet.json.views.every((v) => v.kind === 'custom_screen'));
    const schScr = await runScheduledTaskForUser(TEST_SUB, 'custom_screens');
    assert.equal(schScr.ok, true);
    const svDel = await invoke(handleAnalyticsRoutes, 'DELETE', `/api/analytics/saved-views?id=${encodeURIComponent(svPost.json.id)}&kind=custom_screen`);
    assert.equal(svDel.status, 200);
    assert.ok(svDel.json.views.every((v) => v.kind === 'custom_screen'));

    // 7. POST /api/indices/screener validates universe & expression length
    assert.equal((await invoke(handleIndicesRoutes, 'POST', '/api/indices/screener', { universe: 'INVALID_UNI', rules: [] })).status, 400);
    assert.equal((await invoke(handleIndicesRoutes, 'POST', '/api/indices/screener', { universe: 'ALL', expression: 'A'.repeat(600) })).status, 400);
    const okScr = await invoke(handleIndicesRoutes, 'POST', '/api/indices/screener', { universe: 'NIFTY50', rules: [{ field: 'score', op: '>=', value: 0 }], limit: 5 });
    assert.equal(okScr.status, 200);
    assert.equal(okScr.json.ok, true);

    // 8. Wave 28: US index stocks scale s20/ema9/ema21/vwap20/superTrend to INR alongside ltp/s50/s200 and populate mcapCr
    const usAllStocks = store.getUsIndexStocks('ALL', 86);
    const sampleUs = usAllStocks.find((s) => s.ltp > 0 && s.tech?.s20 > 0 && s.tech?.s50 > 0);
    if (sampleUs) {
      const ratio20 = sampleUs.tech.s20 / sampleUs.ltp;
      assert.ok(ratio20 > 0.2 && ratio20 < 5, `US tech.s20 must be scaled to INR alongside ltp (ratio=${ratio20})`);
      if (sampleUs.tech.vwap20 > 0) {
        const rVwap = sampleUs.tech.vwap20 / sampleUs.ltp;
        assert.ok(rVwap > 0.2 && rVwap < 5, `US tech.vwap20 must be scaled to INR (ratio=${rVwap})`);
      }
      if (sampleUs.tech.superTrend > 0) {
        const rSt = sampleUs.tech.superTrend / sampleUs.ltp;
        assert.ok(rSt > 0.2 && rSt < 5, `US tech.superTrend must be scaled to INR (ratio=${rSt})`);
      }
      if (sampleUs.mcapUsd > 0) {
        assert.ok(sampleUs.mcapCr > 0, 'US index stock must expose FX-converted mcapCr for cross-market screener');
      }
    }

    // 9. Wave 30: scheduler skips empty/invalid custom screens; corrupted red_flags_json/last_runs_json safely normalized; buildThesisDrift wording
    const badSv = await invoke(handleAnalyticsRoutes, 'POST', '/api/analytics/saved-views', {
      kind: 'custom_screen',
      name: 'Broken Expr Screen',
      config: { universe: 'NIFTY50', rules: [], expression: 'UNKNOWN_METRIC > 10', alertEnabled: true },
    });
    const emptySv = await invoke(handleAnalyticsRoutes, 'POST', '/api/analytics/saved-views', {
      kind: 'custom_screen',
      name: 'Empty Rules Screen',
      config: { universe: 'NIFTY50', rules: [], expression: '', alertEnabled: true },
    });
    assert.equal(badSv.status, 200);
    assert.equal(emptySv.status, 200);
    const badRun = await runScheduledTaskForUser(TEST_SUB, 'custom_screens');
    assert.equal(badRun.ok, true);
    assert.ok(badRun.summary.includes('0 matched'), `Broken/empty screens must not match all stocks (got: ${badRun.summary})`);
    store.deleteSavedView(TEST_SUB, badSv.json.id);
    store.deleteSavedView(TEST_SUB, emptySv.json.id);

    const { handleLabsRoutes } = await import('../server/routes/labs.mjs');
    const flId = store.createFilingNote(TEST_SUB, { sym: 'DRIFTTEST', title: 'Q3 Cut', period: 'Q3 FY27', guidanceStatus: 'cut' });
    db.prepare("UPDATE filing_notes SET red_flags_json = '{}' WHERE id = ?").run(flId);
    const flGet = await invoke(handleLabsRoutes, 'GET', '/api/labs/filings?sym=DRIFTTEST');
    assert.equal(flGet.status, 200);
    assert.deepEqual(flGet.json.filings[0].redFlags, []);
    assert.equal(flGet.json.drift?.status, 'drift_alert');
    assert.ok(!flGet.json.drift.message.includes('0 high-severity'), `Drift alert must not say 0 high-severity flags: ${flGet.json.drift.message}`);
    assert.ok(flGet.json.drift.message.includes('guidance cut'), `Drift alert should cite guidance cut: ${flGet.json.drift.message}`);
    db.prepare("UPDATE user_schedules SET last_runs_json = 'null' WHERE sub = ?").run(TEST_SUB);
    assert.deepEqual(store.getUserSchedule(TEST_SUB).lastRuns, {});

    // 10. Wave 32: Mode A Direct P&L CSV skips NFO/MCX/FO non-equity rows; /api/wealth/trades rejects inverted/invalid dates; safeNum guards non-finite fallback; backup restore downgrades closed paper trade without exitPrice; corrupt JSON columns normalize safely
    const modeAFoCsv = [
      'symbol,segment,exchange,buy_date,sell_date,qty,buy_price,sell_price',
      'NIFTY26DEC,FO,NFO,2026-11-01,2026-11-15,50,120,150',
      'GOLDM,MCX,MCX,2026-11-01,2026-11-15,1,70000,72000',
      'INFY,EQ,NSE,2026-01-05,2026-06-10,10,1500,1700',
    ].join('\n');
    const modeARes = parseAndMatchTradebook(modeAFoCsv);
    assert.equal(modeARes.mode, 'pnl');
    assert.equal(modeARes.closedTrades.length, 1);
    assert.equal(modeARes.closedTrades[0].sym, 'INFY');
    assert.equal(modeARes.skippedCount, 2);

    const invTradeDate = await invoke(handleWealthRoutes, 'POST', '/api/wealth/trades', {
      sym: 'INFY', buyDate: '2026-08-10', sellDate: '2026-01-05', qty: 10, buyPrice: 1500, sellPrice: 1600,
    });
    assert.equal(invTradeDate.status, 400);
    const badTradeDate = await invoke(handleWealthRoutes, 'POST', '/api/wealth/trades', {
      sym: 'INFY', buyDate: '2026-02-30', sellDate: '2026-03-05', qty: 10, buyPrice: 1500, sellPrice: 1600,
    });
    assert.equal(badTradeDate.status, 400);

    const { safeNum } = await import('../db/helpers.mjs');
    assert.equal(safeNum(undefined, Infinity), 0);
    assert.equal(safeNum('bad', NaN), 0);

    const paperBadCloseRestore = store.restoreUserBackupData(OTHER_SUB, {
      version: 1,
      paperPortfolios: [{ id: 'old_pf', name: 'BadCloseLab', initialCash: 100_000, cash: 80_000 }],
      paperTrades: [{ portfolioId: 'old_pf', sym: 'TCS', market: 'IN', qty: 5, entryPrice: 3000, status: 'closed', exitPrice: null }],
    });
    assert.equal(paperBadCloseRestore.paperTrades, 1);
    const restBadPt = store.listPaperTrades(OTHER_SUB).find((t) => t.sym === 'TCS' && t.entryPrice === 3000);
    assert.equal(restBadPt?.status, 'open', 'Closed paper trade with null exitPrice must downgrade to open on restore');

    db.prepare("UPDATE user_state SET custom_sls_json = 'null', queue_json = 'null' WHERE sub = ?").run(TEST_SUB);
    const normSt = store.getState(TEST_SUB);
    assert.deepEqual(normSt.customSLs, {});
    assert.deepEqual(normSt.queue, []);

    // 11. Wave 34: computeTrailingStopLevel clamps negative, non-numeric, boolean, and Infinity param safely
    for (const badParam of [-5, 'bad', true, Infinity, NaN]) {
      const tsPct = computeTrailingStopLevel({ mode: 'pct', param: badParam, peakPrice: 100, active: true }, 100, null);
      assert.ok(Number.isFinite(tsPct.stopLevel) && tsPct.stopLevel > 0 && tsPct.stopLevel < tsPct.peakPrice, `Bad pct param ${String(badParam)} produced invalid stopLevel ${tsPct.stopLevel}`);
      assert.equal(tsPct.hit, false);
      const tsAtr = computeTrailingStopLevel({ mode: 'atr', param: badParam, peakPrice: 100, active: true }, 100, 4);
      assert.ok(Number.isFinite(tsAtr.stopLevel) && tsAtr.stopLevel > 0 && tsAtr.stopLevel < tsAtr.peakPrice, `Bad atr param ${String(badParam)} produced invalid stopLevel ${tsAtr.stopLevel}`);
      assert.equal(tsAtr.hit, false);
    }

    // 12. Security audit fixes: webhookUrl masked on read & encrypted at rest; outbound notification rate limit enforced in deliverNotificationText; paper portfolio cash bounded & ignored on POST /api/labs/paper
    store.saveNotificationChannels(TEST_SUB, {
      webhookUrl: 'enc:v1:dGVzdGl2:dGVzdHRhZw:dGVzdGN0',
      webhookHost: 'https://hooks.slack.com',
    });
    const chMasked = store.getNotificationChannels(TEST_SUB, true);
    assert.equal(chMasked.webhookUrl, '', 'Masked channel read must never expose webhookUrl');
    assert.equal(chMasked.hasWebhookUrl, true);
    assert.equal(chMasked.webhookHost, 'https://hooks.slack.com');
    const chCleared = store.saveNotificationChannels(TEST_SUB, { clearWebhookUrl: true });
    assert.equal(chCleared.hasWebhookUrl, false);
    assert.equal(chCleared.webhookHost, '');

    const { deliverNotificationText } = await import('../server/utils/channelDelivery.mjs');
    store.saveNotificationChannels(TEST_SUB, { telegramBotToken: 'bad-token-format', telegramChatId: '123456' });
    for (let i = 0; i < 6; i += 1) {
      await deliverNotificationText(TEST_SUB, 'test', 'hello');
    }
    const rlOut = await deliverNotificationText(TEST_SUB, 'test', 'hello');
    assert.ok(rlOut.some((m) => /rate limit/i.test(m)), `7th rapid outbound delivery must hit shared rate limit (got: ${JSON.stringify(rlOut)})`);

    const hugeCashId = store.createPaperPortfolio(TEST_SUB, { name: 'ClampedCash', initialCash: 100_000, cash: 1e300 });
    const clampedPf = store.listPaperPortfolios(TEST_SUB).find((p) => p.id === hugeCashId);
    assert.ok(clampedPf && clampedPf.cash <= 1_000_000_000, `Paper cash must be capped at 1e9, got ${clampedPf?.cash}`);
    const apiPfRes = await invoke(handleLabsRoutes, 'POST', '/api/labs/paper', { name: 'ApiNoCashOverride', initialCash: 50_000, cash: 500_000_000 });
    assert.equal(apiPfRes.status, 200);
    const apiPf = apiPfRes.json.portfolios.find((p) => p.id === apiPfRes.json.id);
    assert.equal(apiPf?.cash, 50_000, 'POST /api/labs/paper must ignore client-supplied cash override');

    // 13. Wave 39: long encrypted webhook ciphertext (>600 chars) preserved without truncation; >1024-char webhookUrl rejected; boolean fxRate in getUsIndexStockBySym falls back to 86; negative units in createOtherAsset doesn't zero out current; inverted tax_lot soldDate nulled
    const longEnc = `enc:v1:${'a'.repeat(16)}:${'b'.repeat(22)}:${'c'.repeat(800)}`;
    store.saveNotificationChannels(TEST_SUB, { webhookUrl: longEnc, webhookHost: 'https://teams.webhook.office.com' });
    assert.equal(store.getNotificationChannels(TEST_SUB, false).webhookUrl.length, longEnc.length, 'Encrypted webhook ciphertext >600 chars must not be truncated');
    const tooLongWh = await invoke(handleWealthRoutes, 'PUT', '/api/wealth/channels', { webhookUrl: `https://example.com/${'x'.repeat(1020)}` });
    assert.equal(tooLongWh.status, 400);
    store.saveNotificationChannels(TEST_SUB, { clearWebhookUrl: true });

    const usSt39 = store.getUsIndexStatus();
    if (usSt39.nasdaq100 > 0) {
      const nvdaBoolFx = store.getUsIndexStockBySym('NVDA', true);
      const nvdaDefFx = store.getUsIndexStockBySym('NVDA', 86);
      assert.equal(nvdaBoolFx?.ltp, nvdaDefFx?.ltp, 'Boolean fxRate must fall back to 86 in getUsIndexStockBySym');
    }

    const negUnitAssetId = store.createOtherAsset(TEST_SUB, { category: 'mutual_fund', name: 'NegUnitFund', invested: 5000, units: -5, lastNav: 100 });
    const negUnitAsset = store.listOtherAssets(TEST_SUB).find((a) => a.id === negUnitAssetId);
    assert.equal(negUnitAsset?.current, 5000, 'Negative units must not override current fallback to 0');

    const invLotId = store.createTaxLot(TEST_SUB, { sym: 'INFY', market: 'IN', buyDate: '2026-06-01', soldDate: '2025-01-01', qty: 5, buyPrice: 1500 });
    const invLot = store.listTaxLots(TEST_SUB).find((l) => l.id === invLotId);
    assert.equal(invLot?.soldDate, null, 'Tax lot with soldDate < buyDate must clear invalid soldDate');

    // 14. Wave 40: closePaperTrade rejects overflow exitPrice (1e308) and boolean fxRate falls back to 86
    const w40Pf = store.createPaperPortfolio(TEST_SUB, { name: 'W40Lab', initialCash: 200_000 });
    const w40Tr = store.openPaperTrade(TEST_SUB, { portfolioId: w40Pf, sym: 'AAPL', market: 'US', qty: 1, entryPrice: 100, fxRate: true });
    assert.equal(typeof w40Tr, 'string');
    const pfAfterOpen = store.listPaperPortfolios(TEST_SUB).find((p) => p.id === w40Pf);
    assert.equal(pfAfterOpen?.cash, 200_000 - 100 * 86, 'Boolean fxRate in openPaperTrade must fall back to 86, not 1');
    const badClose = store.closePaperTrade(TEST_SUB, w40Tr, 1e308, 86);
    assert.ok(badClose && badClose.error, 'Overflow exitPrice in closePaperTrade must be rejected');

    // 15. Indicator visibility persistence via PUT /api/profile & US new price-level FX scaling
    const hideRes = await invoke(handleAccountRoutes, 'PUT', '/api/profile', {
      settings: { hiddenIndicators: ['peg', 'ichimoku', 'peg', 'bogus_ind', '__proto__', 42] },
    });
    assert.equal(hideRes.status, 200);
    assert.deepEqual(hideRes.json.user.settings.hiddenIndicators, ['peg', 'ichimoku']);
    const reloadedUser = store.readUserProfile(TEST_SUB);
    assert.deepEqual(reloadedUser.settings.hiddenIndicators, ['peg', 'ichimoku']);
    // Reset back to empty
    const resetHide = await invoke(handleAccountRoutes, 'PUT', '/api/profile', { settings: { hiddenIndicators: [] } });
    assert.deepEqual(resetHide.json.user.settings.hiddenIndicators, []);

    if (usSt39.nasdaq100 > 0) {
      const nvda100b = store.getUsIndexStockBySym('NVDA', 100);
      const nvda50b = store.getUsIndexStockBySym('NVDA', 50);
      if (nvda100b?.tech?.kcUp && nvda50b?.tech?.kcUp) {
        assert.ok(Math.abs(nvda100b.tech.kcUp - nvda50b.tech.kcUp * 2) < 1, 'US kcUp must scale linearly with fxRate');
      }
      if (nvda100b?.tech?.dcUp && nvda50b?.tech?.dcUp) {
        assert.ok(Math.abs(nvda100b.tech.dcUp - nvda50b.tech.dcUp * 2) < 1, 'US dcUp must scale linearly with fxRate');
      }
      if (nvda100b?.tech?.roc14 != null && nvda50b?.tech?.roc14 != null) {
        assert.equal(nvda100b.tech.roc14, nvda50b.tech.roc14, 'Dimensionless roc14 must NOT scale with fxRate');
      }
      if (nvda100b?.tech?.aroonOsc != null && nvda50b?.tech?.aroonOsc != null) {
        assert.equal(nvda100b.tech.aroonOsc, nvda50b.tech.aroonOsc, 'Dimensionless aroonOsc must NOT scale with fxRate');
      }
    }

    // 16. Wave 41: destructive /api/data/purge rejects malformed JSON (400), openPaperTrade bounds qty/price, listFilingNotes normalizes lowercase sym
    const badPurgeReq = Readable.from([Buffer.from('{invalid-json', 'utf8')]);
    badPurgeReq.method = 'POST';
    badPurgeReq.headers = { 'content-type': 'application/json' };
    badPurgeReq.socket = { remoteAddress: '127.0.0.1' };
    let purgeStatus = 200;
    let purgeOut = '';
    await handleAccountRoutes(
      badPurgeReq,
      {
        get statusCode() { return purgeStatus; },
        set statusCode(v) { purgeStatus = v; },
        setHeader() {},
        end(s) { purgeOut = String(s || ''); },
      },
      new URL('http://127.0.0.1:5179/api/data/purge'),
      { session: { sub: TEST_SUB, isAdminFlag: false }, sub: TEST_SUB }
    );
    assert.equal(purgeStatus, 400, 'Malformed JSON to destructive /api/data/purge must return 400 without purging');
    assert.equal(JSON.parse(purgeOut).ok, false);

    const hugeTrade = store.openPaperTrade(TEST_SUB, { portfolioId: w40Pf, sym: 'TCS', market: 'IN', qty: 1e12, entryPrice: 1e-6 });
    assert.ok(hugeTrade && hugeTrade.error, 'openPaperTrade must reject qty > 1e8 even when notional <= cash');

    const w41FlId = store.createFilingNote(TEST_SUB, { sym: 'INFY', title: 'Q3 Filing Wave 41' });
    assert.equal(typeof w41FlId, 'string');
    const lowerMatches = store.listFilingNotes(TEST_SUB, 'infy');
    assert.ok(lowerMatches.some((f) => f.id === w41FlId), 'listFilingNotes must match lowercase sym via cleanSym');

    // 17. Wave 42: CAS negative current fallback, US .US tradebook strip, cleared soldPrice, lowercase listJournal, backup paperTrade cap, suffixed ETF overlap, /api/zerodha/disconnect malformed JSON, /api/chart US fallback
    const casNegCur = parseCasHoldingsText('Scheme Name,Invested,Current Value\nParag Parikh Flexi Cap Direct,50000,-100\n');
    assert.equal(casNegCur.error, null);
    assert.equal(casNegCur.items[0]?.current, 50000, 'Negative CSV current must fall back to invested, not 0');

    const usTb = parseAndMatchTradebook('symbol,exchange,buy_date,sell_date,qty,buy_price,sell_price\nAAPL.US,NASDAQ,2025-01-10,2025-06-10,5,180,210\n', { defaultMarket: 'US' });
    assert.equal(usTb.closedTrades.length, 1);
    assert.equal(usTb.closedTrades[0].sym, 'AAPL', 'US tradebook symbol must strip trailing .US');

    const badLotId = store.createTaxLot(TEST_SUB, { sym: 'TCS', market: 'IN', buyDate: '2026-06-01', soldDate: '2025-01-01', soldPrice: 4100, qty: 2, buyPrice: 3500 });
    const badLot = store.listTaxLots(TEST_SUB).find((l) => l.id === badLotId);
    assert.equal(badLot?.soldDate, null);
    assert.equal(badLot?.soldPrice, null, 'Invalid soldDate < buyDate must also clear stale soldPrice');

    const w42JnId = store.createJournalEntry(TEST_SUB, { sym: 'INFY', title: 'Wave 42 Journal' });
    assert.ok(store.listJournal(TEST_SUB, 'infy').some((j) => j.id === w42JnId), 'listJournal must normalize lowercase sym');

    const restoreHuge = store.restoreUserBackupData(TEST_SUB, {
      version: 1,
      paperPortfolios: [{ id: 'old1', name: 'RestoreCap', initialCash: 100000 }],
      paperTrades: [
        { portfolioId: 'old1', sym: 'TCS', qty: 1e12, entryPrice: 100, status: 'open' },
        { portfolioId: 'old1', sym: 'INFY', qty: 2, entryPrice: 1500, status: 'open' },
      ],
    });
    assert.equal(restoreHuge.paperTrades, 1, 'restoreUserBackupData must skip paperTrades with qty > 1e8');

    // Overlap recognizes suffixed ETFs like NIFTYBEES-EQ & GOLDBEES-EQ
    db.prepare('DELETE FROM holdings WHERE sub = ?').run(TEST_SUB);
    db.prepare(
      `INSERT INTO holdings (
        sub, sym, market, exch, currency, token, isin, name, sector, tier,
        qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt,
        brokers_json, score_breakdown_json, fundamentals_json, tech_json
      ) VALUES
        (?, 'GOLDBEES-EQ', 'IN', 'NSE', 'INR', 0, '', 'Gold ETF', 'Commodity', 'D', 100, 60, 65, 64, 6000, 6500, 500, 8, 100, 1, 50, '[]', '{}', '{}', '{}'),
        (?, 'NIFTYBEES-EQ', 'IN', 'NSE', 'INR', 0, '', 'Nifty 50 ETF', 'Index', 'D', 100, 250, 260, 258, 25000, 26000, 1000, 4, 200, 1, 50, '[]', '{}', '{}', '{}')`
    ).run(TEST_SUB, TEST_SUB);
    const ovl = computeStockFundOverlap(TEST_SUB);
    assert.ok(ovl.nonEquityFunds.some((x) => x.name.includes('GOLDBEES-EQ')), 'Suffixed GOLDBEES-EQ must be classified as non-equity ETF');

    // Malformed JSON to destructive /api/zerodha/disconnect returns 400
    const badDiscReq = Readable.from([Buffer.from('{broken', 'utf8')]);
    badDiscReq.method = 'POST';
    badDiscReq.headers = { 'content-type': 'application/json' };
    badDiscReq.socket = { remoteAddress: '127.0.0.1' };
    let discStatus = 200;
    await handleBrokerRoutes(
      badDiscReq,
      { get statusCode() { return discStatus; }, set statusCode(v) { discStatus = v; }, setHeader() {}, end() {} },
      new URL('http://127.0.0.1:5179/api/zerodha/disconnect'),
      { session: { sub: TEST_SUB, isAdminFlag: false }, sub: TEST_SUB }
    );
    assert.equal(discStatus, 400, 'Malformed JSON to /api/zerodha/disconnect must return 400');

    // /api/chart?sym=NVDA (without market param) falls back cleanly to US index chart
    const chartRes = await invoke(handlePortfolioRoutes, 'GET', '/api/chart?sym=NVDA');
    assert.equal(chartRes.status, 200);
    if (usSt39.nasdaq100 > 0 && store.getUsIndexChart('NVDA', 86).length > 0) {
      assert.ok(Array.isArray(chartRes.json) && chartRes.json.length > 0, '/api/chart without market must fall back to US index chart');
    }

    // 18. Wave 45: searchInstruments({ includeUs: true }) returns US index stocks (e.g. NVDA) when populated; scheduler getIstClock/isDueWithinWindow guard invalid inputs
    const clkBad = getIstClock(new Date('invalid-date'));
    assert.match(clkBad.day, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(isDueWithinWindow('15:40', '15:40', NaN), true);
    assert.equal(isDueWithinWindow('15:40', '15:40', -5), true);
    if (usSt39.nasdaq100 > 0) {
      const usHits = store.searchInstruments('NVDA', 5, { includeUs: true });
      assert.ok(usHits.some((x) => x.sym === 'NVDA' && (x.exch === 'NASDAQ' || x.exch === 'NYSE')), 'searchInstruments({ includeUs: true }) must find NVDA');
      const inOnlyHits = store.searchInstruments('NVDA', 5);
      assert.ok(!inOnlyHits.some((x) => x.exch === 'NASDAQ'), 'Default searchInstruments without includeUs must remain NSE/BSE scoped');
    }

    // 19. Wave 46: detectFilingRedFlags handles string/empty/boolean inputs cleanly without throwing .toFixed TypeError
    const rfStr = store.detectFilingRedFlags({ promoterPct: '18.5', pledgePct: '28', cfoToPat: '0.35', debtToEquity: '2.9', guidanceStatus: 'maintained' });
    assert.equal(rfStr.length, 4);
    assert.deepEqual(store.detectFilingRedFlags({ promoterPct: '', pledgePct: true, cfoToPat: null, debtToEquity: 'bad' }), []);

    // 20. Wave 47: getApiMetrics/getPortfolioSnapshots reject boolean daysRaw; markAlertTriggered ignores empty/boolean lastValue
    const apiMetBool = store.getApiMetrics(true);
    assert.equal(apiMetBool.windowDays, 14, 'Boolean daysRaw=true must default to 14 days, not 1');
    const alBoolId = store.createAlert(TEST_SUB, { sym: 'TCS', kind: 'price_above', threshold: 100 });
    store.updateAlertTrigger(TEST_SUB, alBoolId, new Date().toISOString(), true);
    const alBoolRow = store.listAlerts(TEST_SUB).find((a) => a.id === alBoolId);
    assert.equal(alBoolRow?.lastValue, null, 'Boolean lastValue must store null, not 1');
    store.deleteAlert(TEST_SUB, alBoolId);

    // 21. Conviction Checklists CRUD + /api/labs/checklists route + scoringProfile settings + backup round-trip + riskEngine VaR/monthlyMatrix
    const chkPut = await invoke(handleLabsRoutes, 'PUT', '/api/labs/checklists', {
      sym: 'TCS',
      market: 'IN',
      items: [
        { id: 'moat', checked: true },
        { id: 'balance_sheet', checked: true },
        { id: 'valuation', checked: true },
        { id: 'earnings', checked: true },
        { id: 'technical', checked: true },
        { id: 'sizing', checked: true },
      ],
      thesisNote: 'Cash-rich IT compounder',
      invalidation: 'Close below 3100',
    });
    assert.equal(chkPut.status, 200);
    assert.equal(chkPut.json.checklist.score, 6);
    assert.equal(chkPut.json.checklist.verdict, 'High Conviction');
    const chkGet = await invoke(handleLabsRoutes, 'GET', '/api/labs/checklists?sym=TCS');
    assert.equal(chkGet.status, 200);
    assert.equal(chkGet.json.checklist.thesisNote, 'Cash-rich IT compounder');

    const profSp = store.updateUserProfile(TEST_SUB, {
      settings: { scoringProfile: { preset: 'custom', weights: { valuation: 40, profitability: 40, growth: 20, balanceSheet: 0, trend: 0, momentum: 0 } } },
    });
    assert.equal(profSp.settings.scoringProfile.preset, 'custom');
    assert.equal(profSp.settings.scoringProfile.weights.valuation, 40);

    const bkChk = store.exportUserBackupData(TEST_SUB);
    assert.ok(Array.isArray(bkChk.convictionChecklists) && bkChk.convictionChecklists.length >= 1);
    const restChk = store.restoreUserBackupData(OTHER_SUB, { version: 1, convictionChecklists: bkChk.convictionChecklists });
    assert.equal(restChk.convictionChecklists, bkChk.convictionChecklists.length);

    const riskOut = computeRiskAndBackcast(TEST_SUB);
    assert.ok(riskOut.varAndStress && riskOut.varAndStress.varMetrics && Array.isArray(riskOut.varAndStress.scenarios));
    assert.ok(riskOut.monthlyMatrix && Array.isArray(riskOut.monthlyMatrix.years));

    // 22. Wave 49: Dual-market checklist isolation (GET/DELETE honor market filter & reject invalid market)
    await invoke(handleLabsRoutes, 'PUT', '/api/labs/checklists', {
      sym: 'DUALTK',
      market: 'IN',
      items: [{ id: 'moat', checked: true }],
      thesisNote: 'India thesis',
    });
    await invoke(handleLabsRoutes, 'PUT', '/api/labs/checklists', {
      sym: 'DUALTK',
      market: 'US',
      items: [{ id: 'moat', checked: true }, { id: 'valuation', checked: true }],
      thesisNote: 'US thesis',
    });
    const dualIn = await invoke(handleLabsRoutes, 'GET', '/api/labs/checklists?sym=DUALTK&market=IN');
    assert.equal(dualIn.json.checklist?.market, 'IN');
    assert.equal(dualIn.json.checklist?.thesisNote, 'India thesis');
    const dualUs = await invoke(handleLabsRoutes, 'GET', '/api/labs/checklists?sym=DUALTK&market=US');
    assert.equal(dualUs.json.checklist?.market, 'US');
    assert.equal(dualUs.json.checklist?.thesisNote, 'US thesis');
    const badDelMkt = await invoke(handleLabsRoutes, 'DELETE', '/api/labs/checklists?sym=DUALTK&market=INVALID');
    assert.equal(badDelMkt.status, 400, 'DELETE checklist with unrecognized market must return 400');
    assert.equal(store.listConvictionChecklists(TEST_SUB, 'DUALTK').length, 2, 'Invalid market DELETE must not wipe checklists');
    await invoke(handleLabsRoutes, 'DELETE', '/api/labs/checklists?sym=DUALTK&market=US');
    assert.equal(store.listConvictionChecklists(TEST_SUB, 'DUALTK').length, 1);
    assert.equal(store.listConvictionChecklists(TEST_SUB, 'DUALTK')[0].market, 'IN');

    // 23. Wave 51: isDueWithinWindow ignores boolean/empty windowMins (falls back to default 10m window)
    assert.equal(isDueWithinWindow('15:45', '15:40', false), true, 'Boolean windowMins=false must fall back to 10m default');
    assert.equal(isDueWithinWindow('15:45', '15:40', ''), true, 'Empty windowMins="" must fall back to 10m default');

    // 24. Security hardening wave: backup passphrase type coercion, prototype stripping, news URL defense-in-depth, route type guards
    await assert.rejects(() => encryptBackup({ version: 1 }, {}), /8 to 256/);
    await assert.rejects(() => encryptBackup({ version: 1 }, 123456789), /8 to 256/);
    await assert.rejects(() => decryptBackup([], 'correct-horse-battery'), /Invalid backup file format/);
    const validBk = await encryptBackup({ version: 1, ok: true }, 'valid-passphrase-99');
    await assert.rejects(() => decryptBackup(validBk, {}), /Invalid passphrase/);
    await assert.rejects(() => decryptBackup({ ...validBk, data: 'A'.repeat(17 * 1024 * 1024) }, 'valid-passphrase-99'), /Malformed/);
    assert.equal((await invoke(handleAnalyticsRoutes, 'POST', '/api/backup/export', { passphrase: {} })).status, 400);
    assert.equal((await invoke(handleAnalyticsRoutes, 'POST', '/api/backup/restore', { passphrase: {}, backup: validBk })).status, 400);
    assert.equal((await invoke(handleAnalyticsRoutes, 'POST', '/api/analytics/alerts/toggle', { id: { bad: 1 }, active: true })).status, 400);
    assert.equal((await invoke(handleWealthRoutes, 'POST', '/api/wealth/sips/toggle', { id: ['bad'], active: true })).status, 400);
    assert.equal((await invoke(handleLabsRoutes, 'POST', '/api/labs/paper/close', { id: {}, exitPrice: 100 })).status, 400);

    // saveState & saveWatchlist strip prototype-pollution keys and drop oversized watchlist rows
    const cleanSt = store.saveState(OTHER_SUB, {
      queue: [JSON.parse('{"sym":"TCS","__proto__":{"polluted":true},"constructor":"bad","action":"Buy"}')],
    });
    assert.equal(Object.hasOwn(cleanSt.queue[0], 'constructor'), false);
    assert.equal(Object.hasOwn(cleanSt.queue[0], '__proto__'), false);
    const cleanWl = store.saveWatchlist(OTHER_SUB, [
      JSON.parse('{"sym":"TCS","__proto__":{"x":1},"constructor":"evil","note":"ok"}'),
      { sym: 'HUGE', note: 'x'.repeat(40_000) },
    ]);
    assert.equal(cleanWl.items.length, 1);
    assert.equal(Object.hasOwn(cleanWl.items[0], 'constructor'), false);

    // createNewsItem enforces https:// at DB layer & strips userinfo/javascript URLs
    const jsNewsId = store.createNewsItem(OTHER_SUB, { sym: 'TCS', title: 'XSS Check', url: 'javascript:alert(1)' });
    const credNewsId = store.createNewsItem(OTHER_SUB, { sym: 'TCS', title: 'Cred URL', url: 'https://user:pass@example.com/a' });
    const okNewsId = store.createNewsItem(OTHER_SUB, { sym: 'TCS', title: 'Clean URL', url: 'https://example.com/news' });
    const newsList = store.listNews(OTHER_SUB);
    assert.equal(newsList.find((n) => n.id === jsNewsId)?.url, '');
    assert.equal(newsList.find((n) => n.id === credNewsId)?.url, '');
    assert.equal(newsList.find((n) => n.id === okNewsId)?.url, 'https://example.com/news');

    // restoreUserBackupData skips array/primitive entries cleanly
    const arrSkip = store.restoreUserBackupData(OTHER_SUB, {
      version: 1,
      alerts: [['not-an-obj'], 42, null],
      otherAssets: [['not-an-obj']],
      filingNotes: [['not-an-obj']],
    });
    assert.equal(arrSkip.alerts, 0);
    assert.equal(arrSkip.otherAssets, 0);
    assert.equal(arrSkip.filingNotes, 0);

    // Wave 56: tradebookCsvParser rejects blank/currency-only/boolean prices (no silent ₹0 trades) & niftyXray rejects boolean cur
    const { parseCsvNum } = await import('../server/utils/tradebookCsvParser.mjs');
    assert.ok(Number.isNaN(parseCsvNum('   ')), 'whitespace-only price must parse as NaN, not 0');
    assert.ok(Number.isNaN(parseCsvNum('₹ ')), 'currency-only price must parse as NaN, not 0');
    assert.ok(Number.isNaN(parseCsvNum('INR')), 'INR-only price must parse as NaN, not 0');
    assert.ok(Number.isNaN(parseCsvNum(true)), 'boolean price must parse as NaN');
    assert.equal(parseCsvNum('₹1,250.50'), 1250.5);
    const blankPriceCsv = parseAndMatchTradebook('symbol,trade_date,trade_type,quantity,price\nTCS,2026-01-10,BUY,10,"   "\nINFY,2026-01-10,BUY,5,₹ \n');
    assert.equal(blankPriceCsv.openLots.length, 0, 'Rows with blank/currency-only prices must be skipped');
    assert.equal(blankPriceCsv.skippedCount, 2);

    const { computePortfolioXrayImpl } = await import('../server/utils/niftyXray.mjs');
    const emptyXray = computePortfolioXrayImpl('__eval_nonexistent_sub__', () => ({ map: new Map(), n50Bench: [] }));
    assert.equal(emptyXray.inHoldingsCount, 0);

    // Wave 56 Pass 2: upsertUserBroker rejects boolean cash/usdInr; pruneExpiredIpos rejects boolean retentionDays
    const brBool = store.upsertUserBroker(OTHER_SUB, 'w56test', { label: 'W56', connected: true, cash: true, usdInr: true });
    assert.equal(brBool.cash, 0, 'Boolean cash in upsertUserBroker must coerce to 0, not 1');
    assert.equal(brBool.usdInr, null, 'Boolean usdInr in upsertUserBroker must coerce to null, not 1');
    store.db.prepare('DELETE FROM user_brokers WHERE sub = ? AND broker_id = ?').run(OTHER_SUB, 'w56test');
    const prunedBool = store.pruneExpiredIpos(true);
    assert.equal(typeof prunedBool.deleted, 'number');

    // Wave 56 Pass 4: computeTrailingStopLevel rejects boolean ltp/peakPrice/atr cleanly
    const tsBoolLtp = computeTrailingStopLevel({ mode: 'pct', param: 10, peakPrice: 100, active: true }, true, null);
    assert.equal(tsBoolLtp.hit, false, 'Boolean ltp=true must NOT coerce to 1 and falsely trigger stop-loss');
    assert.equal(tsBoolLtp.distPct, null);
    assert.equal(tsBoolLtp.drawdownPct, null);
    const tsBoolPeak = computeTrailingStopLevel({ mode: 'pct', param: 10, peakPrice: true, active: true }, 200, null);
    assert.equal(tsBoolPeak.peakPrice, 200);
    assert.equal(tsBoolPeak.stopLevel, 180);
    const tsBoolAtr = computeTrailingStopLevel({ mode: 'atr', param: 2, peakPrice: 100, active: true }, 95, true);
    assert.equal(tsBoolAtr.effectiveMode, 'pct', 'Boolean ATR must fall back to pct mode rather than coercing to ATR=1');
    assert.equal(tsBoolAtr.stopLevel, 90);
    const tsDefaultActive = computeTrailingStopLevel({ mode: 'pct', param: 10, peakPrice: 100 }, 85, null);
    assert.equal(tsDefaultActive.hit, true, 'Omitted active flag must consistently behave as active');
    assert.equal(tsDefaultActive.status, 'triggered');

    // Wave 56 Pass 5: dual-market /api/chart collision guard, non-string object name/title rejection, CAS Total row skipping
    const casWithTotal = parseCasHoldingsText('Scheme Name,Units,NAV,Invested,Current Value\nParag Parikh Flexi Cap Direct,100,80,7000,8000\nGrand Total,100,80,7000,8000\nTotal,100,80,7000,8000\n');
    assert.equal(casWithTotal.items.length, 1, 'CAS CSV must skip Total / Grand Total summary rows');
    assert.equal(casWithTotal.items[0].name, 'Parag Parikh Flexi Cap Direct');
    const casJsonTotal = parseCasHoldingsText(JSON.stringify([
      { scheme: 'Nifty 50 Index Direct', units: 50, nav: 200, current: 10000 },
      { scheme: 'Portfolio Total', units: 50, nav: 200, current: 10000 },
    ]));
    assert.equal(casJsonTotal.items.length, 1, 'CAS JSON must skip Portfolio Total summary rows');

    // Non-string object/array name & title rejected with 400 instead of "[object Object]"
    assert.equal((await invoke(handleLabsRoutes, 'POST', '/api/labs/paper', { name: { bad: 1 } })).status, 400);
    assert.equal((await invoke(handleWealthRoutes, 'POST', '/api/wealth/goals', { name: { bad: 1 }, targetAmount: 10000 })).status, 400);
    assert.equal((await invoke(handleWealthRoutes, 'POST', '/api/wealth/sips', { name: ['bad'], amount: 5000 })).status, 400);
    assert.equal((await invoke(handleWealthRoutes, 'POST', '/api/wealth/family', { name: { x: 1 } })).status, 400);
    assert.equal((await invoke(handleWealthRoutes, 'POST', '/api/wealth/news', { sym: 'TCS', title: { x: 1 } })).status, 400);
    assert.equal(store.createFilingNote(TEST_SUB, { sym: 'TCS', title: { bad: 1 } }).status, 400);

    // Dual-market /api/chart?sym=...&market=IN must NOT serve a US holding's user_chart (and vice versa)
    db.prepare(
      `INSERT OR REPLACE INTO holdings (
        sub, sym, market, exch, currency, token, isin, name, sector, tier,
        qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt,
        brokers_json, score_breakdown_json, fundamentals_json, tech_json
      ) VALUES (?, 'DUALCH', 'US', 'NASDAQ', 'USD', 0, '', 'Dual Chart Corp', 'Tech', 'A', 1, 10000, 12000, 11800, 10000, 12000, 2000, 20, 200, 1.7, 100, '[]', '{}', '{}', '{}')`
    ).run(TEST_SUB);
    db.prepare('INSERT OR REPLACE INTO user_charts (sub, sym, series_json) VALUES (?, ?, ?)').run(
      TEST_SUB, 'DUALCH', JSON.stringify([['2026-12-18', 12000]])
    );
    const dualUsChart = await invoke(handlePortfolioRoutes, 'GET', '/api/chart?sym=DUALCH&market=US');
    assert.equal(dualUsChart.json.length, 1, 'US holding DUALCH must return user_chart for market=US');
    const dualInChart = await invoke(handlePortfolioRoutes, 'GET', '/api/chart?sym=DUALCH&market=IN');
    assert.deepEqual(dualInChart.json, [], 'US-only holding DUALCH must NOT serve its user_chart for market=IN');

    // Wave 56 Pass 6: analytics assets & saved-views reject non-string object/array name instead of coercing to "[object Object]"
    assert.equal((await invoke(handleAnalyticsRoutes, 'POST', '/api/analytics/assets', { name: { bad: 1 }, category: 'fd' })).status, 400);
    assert.equal((await invoke(handleAnalyticsRoutes, 'POST', '/api/analytics/saved-views', { name: ['bad'], kind: 'screen', config: {} })).status, 400);

    // Wave 56 Pass 7: backup restore skips entries with non-string object/array name or title
    const bkBadNames = store.restoreUserBackupData(OTHER_SUB, {
      version: 1,
      otherAssets: [{ name: { bad: 1 }, category: 'fd', current: 1000 }],
      savedViews: [{ name: ['bad'], kind: 'screen', config: {} }],
      filingNotes: [{ sym: 'TCS', title: { bad: 1 } }],
      paperPortfolios: [{ name: { bad: 1 }, initialCash: 100000 }],
    });
    assert.equal(bkBadNames.otherAssets, 0);
    assert.equal(bkBadNames.savedViews, 0);
    assert.equal(bkBadNames.filingNotes, 0);
    assert.equal(bkBadNames.paperPortfolios, 0);

    // Wave 57 Pass 1: patternsCache invalidation on purge & buildUniverseSummary boolean/Infinity safety
    const { patternsCache: pCache57 } = await import('../server/security.mjs');
    pCache57.set(TEST_SUB, { ts: Date.now(), data: { STALE: { patterns: [{ name: 'Double Bottom' }] } } });
    const purgeRes = await invoke(handleAccountRoutes, 'POST', '/api/data/purge', { clearCache: false, clearCorporateActions: false });
    assert.equal(purgeRes.status, 200);
    assert.equal(pCache57.has(TEST_SUB), false, 'POST /api/data/purge must invalidate cached patterns for user');

    const { buildUniverseSummary } = await import('../server/utils/indexRefresher.mjs');
    const uniBool = buildUniverseSummary(
      [{ sym: 'BOOLTEST', dayPct: true, ltp: true, score: true, tech: { rsi: true, s200: true } }],
      new Map([['BOOLTEST', { sym: 'BOOLTEST', qty: true, pnlPct: true }]]),
      new Set()
    );
    assert.equal(uniBool.summary.advances, 0, 'Boolean dayPct must not count as advance');
    assert.equal(uniBool.summary.avgScore, null, 'Boolean score must not bias avgScore');
    assert.equal(uniBool.items[0].portfolioQty, 0, 'Boolean qty must default to 0');
    assert.equal(uniBool.items[0].portfolioPnlPct, null, 'Boolean pnlPct must resolve to null');

    // Wave 57 Pass 2: analytics snapshots ?days=abc & ?days=-5 clamp cleanly without NaN
    const badSnapDays = await invoke(handleAnalyticsRoutes, 'GET', '/api/analytics/snapshots?days=abc');
    assert.equal(badSnapDays.status, 200);
    assert.ok(Array.isArray(badSnapDays.json.snapshots));
    const negSnapDays = await invoke(handleAnalyticsRoutes, 'GET', '/api/analytics/snapshots?days=-10');
    assert.equal(negSnapDays.status, 200);
    assert.ok(Array.isArray(negSnapDays.json.snapshots));

    // Wave 58 Pass 6: overlapXray skips blank symbols & normalizes -EQ suffix; riskEngine rejects boolean chart closes & non-positive qty
    db.prepare(
      `INSERT OR REPLACE INTO holdings (
        sub, sym, market, exch, currency, token, isin, name, sector, tier,
        qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt,
        brokers_json, score_breakdown_json, fundamentals_json, tech_json
      ) VALUES
        (?, '', 'IN', 'NSE', 'INR', 0, '', 'Blank', 'Other', 'B', 1, 100, 100, 100, 100, 50000, 0, 0, 0, 0, 0, '[]', '{}', '{}', '{}'),
        (?, 'RELIANCE-EQ', 'IN', 'NSE', 'INR', 0, '', 'Reliance', 'Energy', 'A', 10, 1000, 1500, 1500, 10000, 15000, 5000, 50, 0, 0, 0, '[]', '{}', '{}', '{}'),
        (?, 'NEGQTY', 'IN', 'NSE', 'INR', 0, '', 'NegQty', 'Other', 'B', -5, 100, 100, 100, 500, 500, 0, 0, 0, 0, 0, '[]', '{}', '{}', '{}')`
    ).run(TEST_SUB, TEST_SUB, TEST_SUB);
    db.prepare('INSERT OR REPLACE INTO user_charts (sub, sym, series_json) VALUES (?, ?, ?)').run(
      TEST_SUB, 'NEGQTY', JSON.stringify([['2026-12-17', true], ['2026-12-18', 100]])
    );
    const ovl58 = computeStockFundOverlap(TEST_SUB);
    assert.ok(!ovl58.topConcentrations.some((r) => !r.sym), 'overlapXray must never emit blank-symbol holdings');
    assert.ok(ovl58.topConcentrations.some((r) => r.sym === 'RELIANCE'), 'overlapXray must normalize RELIANCE-EQ to RELIANCE');
    const risk58 = computeRiskAndBackcast(TEST_SUB);
    assert.ok(risk58.backcast.every((p) => Number.isFinite(p.value) && p.value > 0), 'riskEngine backcast must ignore negative qty & boolean closes');

    // AMFI parser supports both 2026 8-column (Plan + Option) and legacy 6-column NAVAll.txt formats
    const { parseAmfiNavText } = await import('../server/utils/amfiSync.mjs');
    const amfiMixed = parseAmfiNavText([
      'PPFAS Mutual Fund',
      '122639;INF879O01027;-;Parag Parikh Flexi Cap Fund;Direct Plan;Growth Option;88.4215;18-Dec-2026',
      '119551;INF209K01YM2;-;Aditya Birla Sun Life Frontline Equity Fund - Regular Plan - Growth;412.50;18-Dec-2026',
    ].join('\n'));
    assert.equal(amfiMixed.schemes.length, 2, 'parseAmfiNavText must parse both 8-col and 6-col AMFI rows');
    assert.equal(amfiMixed.byCode.get('122639')?.planType, 'direct');
    assert.equal(amfiMixed.byCode.get('122639')?.nav, 88.4215);
    assert.ok(amfiMixed.byCode.get('122639')?.name.includes('Direct Plan'));
    assert.equal(amfiMixed.byCode.get('119551')?.planType, 'regular');
    assert.equal(amfiMixed.byCode.get('119551')?.nav, 412.5);

    // Global Markets Pre-Open Snapshot persistence & 08:15 slot preservation
    const testDay = '1999-01-04';
    try {
      const saved0815 = store.saveGlobalMarketSnapshot({
        day: testDay,
        slot: '08:15',
        fetchedAt: '1999-01-04T02:45:00.000Z',
        triggerSource: 'scheduled_0815',
        score: 36.5,
        verdict: 'Strong Gap-Up Expected',
        estGapPct: 0.62,
        niftyPrevClose: 25728.55,
        quotes: { 'ES=F': { price: 7372, prevClose: 7200, changePct: 2.39 } },
      });
      assert.equal(saved0815.slot, '08:15');
      assert.equal(store.hasScheduledGlobalSnapshotForDay(testDay), true);
      // A manual live refresh later on the same day must preserve the '08:15' scheduled marker
      const savedLive = store.saveGlobalMarketSnapshot({
        day: testDay,
        slot: 'live',
        fetchedAt: '1999-01-04T03:10:00.000Z',
        triggerSource: 'manual',
        score: 40.0,
        verdict: 'Strong Gap-Up Expected',
        estGapPct: 0.70,
        niftyPrevClose: 25728.55,
        quotes: { 'ES=F': { price: 7390, prevClose: 7200, changePct: 2.64 } },
      });
      assert.equal(savedLive.slot, '08:15', 'Subsequent manual refresh must preserve same-day 08:15 slot flag');
      assert.equal(savedLive.quotes['ES=F'].price, 7390);

      // Calendar-impossible dates, circular quotes, and prototype-pollution keys must be rejected/stripped safely
      assert.equal(store.hasScheduledGlobalSnapshotForDay('2026-02-31'), false, 'Invalid calendar date must return false');
      const circ = { 'ES=F': { price: 7000 } };
      circ.self = circ;
      const savedCirc = store.saveGlobalMarketSnapshot({ day: testDay, quotes: circ });
      assert.deepEqual(savedCirc.quotes, {}, 'Non-serializable circular quotes must safely fall back to empty object');
      const dirtyQuotes = JSON.parse('{"__proto__":{"polluted":true},"ES=F":{"price":7100}}');
      const savedClean = store.saveGlobalMarketSnapshot({ day: testDay, quotes: dirtyQuotes });
      assert.equal(Object.hasOwn(savedClean.quotes, '__proto__'), false, 'Unsafe __proto__ key must be stripped');
      assert.equal(savedClean.quotes['ES=F'].price, 7100);
    } finally {
      db.prepare('DELETE FROM global_market_snapshots WHERE day = ?').run(testDay);
    }

    // Risk cache must invalidate when a holding's sector changes (stress scenario impact changes)
    db.prepare(
      `INSERT OR REPLACE INTO holdings (
        sub, sym, market, exch, currency, token, isin, name, sector, tier,
        qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt,
        brokers_json, score_breakdown_json, fundamentals_json, tech_json
      ) VALUES (?, 'SECSWAP', 'IN', 'NSE', 'INR', 0, '', 'SecSwap', 'IT Services', 'A', 100, 1000, 1000, 1000, 100000, 100000, 0, 0, 0, 0, 100, '[]', '{}', '{}', '{}')`
    ).run(TEST_SUB);
    const rIt = computeRiskAndBackcast(TEST_SUB);
    const itTechCrash = rIt.varAndStress.scenarios.find((s) => s.id === 'tech_2022')?.impactPct;
    db.prepare("UPDATE holdings SET sector = 'Oil & Gas' WHERE sub = ? AND sym = 'SECSWAP'").run(TEST_SUB);
    const rOil = computeRiskAndBackcast(TEST_SUB);
    const oilTechCrash = rOil.varAndStress.scenarios.find((s) => s.id === 'tech_2022')?.impactPct;
    assert.notEqual(itTechCrash, oilTechCrash, 'riskCache must invalidate when holding sector changes');

    // Pass 4 edge cases: runNiftyBacktest(null) & xrayCache sector invalidation
    const { runNiftyBacktest } = await import('../server/utils/niftyStrategy.mjs');
    const { computePortfolioXray } = await import('../server/utils/niftyAnalytics.mjs');
    const nullBt = runNiftyBacktest(null, () => ({ map: new Map(), n50Bench: [] }));
    assert.equal(nullBt.ok, true, 'runNiftyBacktest must tolerate null params without throwing');
    const xBefore = computePortfolioXray(TEST_SUB);
    const hadOilBefore = xBefore.sectorDeltas.some((d) => d.sector === 'Oil & Gas' && d.portWt > 0);
    db.prepare("UPDATE holdings SET sector = 'Special Niche Sector' WHERE sub = ? AND sym = 'SECSWAP'").run(TEST_SUB);
    const xAfter = computePortfolioXray(TEST_SUB);
    const hasNicheAfter = xAfter.sectorDeltas.some((d) => d.sector === 'Special Niche Sector' && d.portWt > 0);
    assert.ok(hadOilBefore && hasNicheAfter, 'xrayCache must invalidate when off-index holding sector changes');

    // Pass 5 edge case: whitespace pledgePct on insider deal must store null (not coerce to 0%)
    const wsDeal = await invoke(handleWealthRoutes, 'POST', '/api/wealth/deals', {
      sym: 'INFY',
      dealType: 'pledge',
      actor: 'Promoter',
      pledgePct: '   ',
    });
    assert.equal(wsDeal.status, 200);
    const savedWsDeal = (wsDeal.json.deals || []).find((d) => d.id === wsDeal.json.id);
    assert.equal(savedWsDeal?.pledgePct, null, 'Whitespace pledgePct must store null rather than 0');

    // Security audit regressions: server-side session revocation on logout, token domain separation, and prototype-safe JSON parsing
    const { getSessionUser, issueSessionCookie, signToken } = await import('../server/security.mjs');
    const cookie1 = issueSessionCookie(TEST_SUB, false).split(';')[0];
    const reqWithCookie = (c) => ({ headers: { cookie: c } });
    assert.equal(getSessionUser(reqWithCookie(cookie1))?.sub, TEST_SUB, 'Fresh session cookie must authenticate');

    // OAuth-typed token must never authenticate as a session cookie
    const oauthSpoof = signToken({ typ: 'oauth', sub: TEST_SUB, provider: 'github', state: 'abc', exp: Math.floor(Date.now() / 1000) + 300 });
    assert.equal(getSessionUser(reqWithCookie(`meridian_session=${encodeURIComponent(oauthSpoof)}`)), null, 'OAuth token must be rejected as session cookie');

    // Revoking sessions (logout) must immediately invalidate the previous cookie even though HMAC & exp are valid
    store.revokeUserSessions(TEST_SUB);
    assert.equal(getSessionUser(reqWithCookie(cookie1)), null, 'Revoked session cookie must be rejected after logout');

    // Re-issuing a new session cookie after logout must succeed even within the same millisecond
    const cookie2 = issueSessionCookie(TEST_SUB, false).split(';')[0];
    assert.equal(getSessionUser(reqWithCookie(cookie2))?.sub, TEST_SUB, 'Re-issued session cookie after logout must authenticate');

    // Second immediate revocation must also invalidate cookie2
    store.revokeUserSessions(TEST_SUB);
    assert.equal(getSessionUser(reqWithCookie(cookie2)), null, 'Second immediate revocation must invalidate re-issued cookie');

    // parseJsonSafe and decryptBackup must strip __proto__/constructor/prototype keys
    const parsedSafe = store.parseJsonSafe('{"ok":1,"__proto__":{"polluted":true},"nested":{"constructor":"x","a":2}}', {});
    assert.equal(Object.hasOwn(parsedSafe, '__proto__'), false);
    assert.equal(Object.hasOwn(parsedSafe.nested, 'constructor'), false);
    assert.equal(parsedSafe.nested.a, 2);

    const dirtyBackupPayload = JSON.parse('{"version":1,"alerts":[],"__proto__":{"p":1},"nested":{"prototype":"bad","keep":true}}');
    const encDirty = await encryptBackup(dirtyBackupPayload, 'valid-passphrase-123');
    const decClean = await decryptBackup(encDirty, 'valid-passphrase-123');
    assert.equal(Object.hasOwn(decClean, '__proto__'), false);
    assert.equal(Object.hasOwn(decClean.nested, 'prototype'), false);
    assert.equal(decClean.nested.keep, true);

    // Daily 08:00 IST USD/INR FX sync: parsers, schedule window, meta persistence, and scoped US holding revaluation
    const {
      DAILY_FX_UPDATE_HHMM,
      getNextDailyFxSchedule,
      isValidUsdInr,
      parseErApiUsdInr,
      parseFrankfurterUsdInr,
    } = await import('../server/utils/fxRateSync.mjs');
    assert.equal(DAILY_FX_UPDATE_HHMM, '08:00');
    assert.equal(isValidUsdInr(85.5), true);
    assert.equal(isValidUsdInr(5), false);
    assert.equal(isValidUsdInr(999), false);
    assert.equal(isValidUsdInr('NaN'), false);
    const ff = parseFrankfurterUsdInr(JSON.stringify({ date: '2026-12-21', rates: { INR: 85.42 } }));
    assert.equal(ff?.rate, 85.42);
    assert.equal(parseFrankfurterUsdInr('{"rates":{"INR":-10}}'), null);
    const er = parseErApiUsdInr(JSON.stringify({ result: 'success', rates: { INR: 85.61 } }));
    assert.equal(er?.rate, 85.61);
    assert.equal(parseErApiUsdInr('{"result":"error","rates":{"INR":85}}'), null);
    // 07:45 IST (02:15 UTC) is before 08:00 IST; 08:00 IST (02:30 UTC) is dueToday
    assert.equal(getNextDailyFxSchedule(new Date('2026-12-21T02:15:00Z')).dueToday, false);
    assert.equal(getNextDailyFxSchedule(new Date('2026-12-21T02:30:00Z')).dueToday, true);

    // Preserve any existing FX meta row around test writes
    const prevFxRow = db.prepare("SELECT value FROM meta WHERE key = 'fx_usd_inr_json'").get();
    try {
      const testFxDay = '2099-05-10';
      const savedFx = store.saveUsdInrMeta({ rate: 88.25, prevClose: 88.0, changePct: 0.28, day: testFxDay, slot: '08:00', source: 'Test FX', triggerSource: 'scheduled_0800' });
      assert.equal(savedFx?.rate, 88.25);
      assert.equal(store.hasScheduledUsdInrForDay(testFxDay), true);
      // Subsequent manual refresh on same day preserves 08:00 scheduled marker
      store.saveUsdInrMeta({ rate: 88.5, day: testFxDay, slot: 'live', source: 'Manual FX', triggerSource: 'manual' });
      assert.equal(store.hasScheduledUsdInrForDay(testFxDay), true);
      assert.equal(store.getUsdInrMeta()?.rate, 88.5);
      assert.equal(store.saveUsdInrMeta({ rate: 5 }), null, 'Out-of-range USD/INR must be rejected');

      // Revalue US holding for TEST_SUB while preserving historical INR cost basis
      db.prepare(
        `INSERT OR REPLACE INTO holdings (
          sub, sym, market, exch, currency, token, isin, name, sector, tier,
          qty, avg, ltp, close, avg_usd, ltp_usd, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt,
          brokers_json, score_breakdown_json, fundamentals_json, tech_json
        ) VALUES (?, 'NVDA', 'US', 'NASDAQ', 'USD', 0, '', 'NVIDIA', 'Technology', 'A', 2, 8500, 8600, 8600, 100, 100, 17000, 17200, 200, 1.18, 0, 0, 50, '[]', '{}', '{}', '{}')`
      ).run(TEST_SUB);
      const rev = store.revalueAllPortfoliosForFx(90.0, { sub: TEST_SUB, source: 'Test FX' });
      assert.equal(rev.updatedUsers, 1);
      assert.equal(rev.updatedHoldings, 1);
      const portAfter = store.getPortfolio(TEST_SUB);
      const nvdaAfter = portAfter.holdings.find((h) => h.sym === 'NVDA');
      assert.equal(portAfter.summary.usdInr, 90.0);
      assert.equal(nvdaAfter.ltp, 9000);
      assert.equal(nvdaAfter.cur, 18000);
      assert.equal(nvdaAfter.inv, 17000, 'Historical INR cost basis must remain untouched');
      assert.equal(nvdaAfter.pnl, 1000);
    } finally {
      if (prevFxRow?.value != null) {
        db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('fx_usd_inr_json', ?)").run(prevFxRow.value);
      } else {
        db.prepare("DELETE FROM meta WHERE key = 'fx_usd_inr_json'").run();
      }
    }

    // Morning Global Cues WhatsApp integration: phone/provider validation, encrypted storage, schedule activation & message formatter
    const { normalizeE164Phone, validateWhatsappConfig } = await import('../server/utils/whatsappDelivery.mjs');
    const { buildMorningGlobalCuesAlertText } = await import('../src/utils/globalCuesAlertText.js');

    assert.equal(normalizeE164Phone('+91 98765-43210'), '+919876543210');
    assert.equal(normalizeE164Phone('919876543210'), '+919876543210');
    assert.equal(normalizeE164Phone('abc'), '');
    assert.ok(validateWhatsappConfig({ provider: 'unknown', phone: '+919876543210', secret: 'abc123' }).error);
    assert.ok(validateWhatsappConfig({ provider: 'callmebot', phone: '+919876543210', secret: '1234567' }).error, 'Removed callmebot provider must be rejected');
    assert.ok(validateWhatsappConfig({ provider: 'meta', phone: 'bad', phoneId: '123456789012345', secret: 'A'.repeat(40) }).error);
    assert.ok(validateWhatsappConfig({ provider: 'meta', phone: '+919876543210', phoneId: 'abc', secret: 'A'.repeat(40) }).error);
    assert.equal(validateWhatsappConfig({ provider: 'meta', phone: '+919876543210', phoneId: '123456789012345', secret: 'A'.repeat(40) }).provider, 'meta');
    assert.ok(validateWhatsappConfig({ provider: 'twilio', phone: '+919876543210', accountSid: 'BAD', fromPhone: '+14155238886', secret: 'A'.repeat(32) }).error);
    assert.equal(validateWhatsappConfig({ provider: 'twilio', phone: '+919876543210', accountSid: `AC${'a'.repeat(32)}`, fromPhone: '+14155238886', secret: 'A'.repeat(32) }).provider, 'twilio');

    // Removed callmebot provider must be rejected with HTTP 400
    const badWa = await invoke(handleWealthRoutes, 'PUT', '/api/wealth/channels', {
      whatsappProvider: 'callmebot',
      whatsappPhone: '+91 98765 43210',
      whatsappSecret: '1234567',
    });
    assert.equal(badWa.status, 400);

    // Save WhatsApp credentials via PUT /api/wealth/channels — secret must be encrypted in DB and masked in API response
    const saveWa = await invoke(handleWealthRoutes, 'PUT', '/api/wealth/channels', {
      whatsappProvider: 'meta',
      whatsappPhone: '+91 98765 43210',
      whatsappPhoneId: '123456789012345',
      whatsappSecret: 'E'.repeat(40),
    });
    assert.equal(saveWa.status, 200);
    assert.equal(saveWa.json.channels?.whatsappConfigured, true);
    assert.equal(saveWa.json.channels?.whatsappProvider, 'meta');
    assert.equal(saveWa.json.channels?.whatsappPhone, '+919876543210');
    assert.equal(saveWa.json.channels?.hasWhatsappSecret, true);
    assert.equal(saveWa.json.channels?.whatsappSecret, '', 'WhatsApp secret must never be returned in plaintext');
    const rawWaCfg = store.getNotificationChannels(TEST_SUB, false);
    assert.ok(rawWaCfg.whatsappSecret.startsWith('enc:v2:'), 'WhatsApp secret must be HKDF+AAD AES-256-GCM (enc:v2:) encrypted in SQLite');

    // Channel crypto AAD context binding, v1 compatibility, and unknown enc:* rejection
    const { encryptChannelSecret, decryptChannelSecret } = await import('../server/utils/channelDelivery.mjs');
    const secCt = encryptChannelSecret('tok-secret-123', `${TEST_SUB}:whatsappSecret`);
    assert.ok(secCt.startsWith('enc:v2:'));
    assert.equal(decryptChannelSecret(secCt, `${TEST_SUB}:whatsappSecret`), 'tok-secret-123');
    assert.equal(decryptChannelSecret(secCt, `${OTHER_SUB}:whatsappSecret`), '', 'Cross-user AAD replay must fail');
    assert.equal(decryptChannelSecret(secCt, `${TEST_SUB}:telegramBotToken`), '', 'Cross-field AAD replay must fail');
    assert.equal(decryptChannelSecret('enc:v99:bogus:tag:ct', `${TEST_SUB}:whatsappSecret`), '', 'Unknown enc:* prefix must never fall back to plaintext');

    // DB read-layer URL sanitization for picture and news.url even if raw SQL row contains javascript: URI
    db.prepare('UPDATE users SET picture = ? WHERE sub = ?').run('javascript:alert(1)', TEST_SUB);
    assert.equal(store.readUserProfile(TEST_SUB)?.picture, '');
    assert.equal(store.listAllUsers().find((u) => u.sub === TEST_SUB)?.picture, '');
    db.prepare('UPDATE users SET picture = ? WHERE sub = ?').run('https://example.com/avatar.png', TEST_SUB);
    assert.equal(store.readUserProfile(TEST_SUB)?.picture, 'https://example.com/avatar.png');

    const badNewsId = `nw_sec_${Date.now()}`;
    db.prepare(
      `INSERT INTO news_items (id, sub, sym, title, source, url, sentiment, high_impact, published_at, created_at)
       VALUES (?, ?, 'TCS', 'Sec test', 'test', 'javascript:alert(1)', 'neutral', 0, '2026-12-21', ?)`
    ).run(badNewsId, TEST_SUB, new Date().toISOString());
    assert.equal(store.listNews(TEST_SUB).find((n) => n.id === badNewsId)?.url, '');
    db.prepare('DELETE FROM news_items WHERE id = ?').run(badNewsId);

    // Non-admin force:true on FX & Global Cues refresh must respect MIN_REFRESH_GAP_MS cache (no amplification)
    const { handleGlobalCuesRoutes } = await import('../server/routes/globalCues.mjs');
    const prevFxRowSec = db.prepare("SELECT value FROM meta WHERE key = 'fx_usd_inr_json'").get();
    const freshIsoSec = new Date().toISOString();
    const testSecDay = '2099-05-11';
    store.saveUsdInrMeta({ rate: 88.5, prevClose: 88.4, changePct: 0.11, day: testSecDay, slot: 'live', updatedAt: freshIsoSec, source: 'EvalMock', triggerSource: 'manual' });
    store.saveGlobalMarketSnapshot({ day: testSecDay, slot: 'live', fetchedAt: freshIsoSec, triggerSource: 'manual', score: 10, verdict: 'Mildly Positive', estGapPct: 0.2, quotes: { 'ES=F': { price: 6000, changePct: 0.2 } } });
    try {
      const fxNonAdmin = await invoke(handleGlobalCuesRoutes, 'POST', '/api/market/fx/refresh', { force: true });
      assert.equal(fxNonAdmin.status, 200);
      assert.equal(fxNonAdmin.json.cached, true, 'Non-admin force:true must respect FX cooldown window');
      const gcNonAdmin = await invoke(handleGlobalCuesRoutes, 'POST', '/api/market/global-cues/refresh', { force: true });
      assert.equal(gcNonAdmin.status, 200);
      assert.equal(gcNonAdmin.json.cached, true, 'Non-admin force:true must respect Global Cues cooldown window');
    } finally {
      if (prevFxRowSec?.value != null) {
        db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('fx_usd_inr_json', ?)").run(prevFxRowSec.value);
      } else {
        db.prepare("DELETE FROM meta WHERE key = 'fx_usd_inr_json'").run();
      }
      db.prepare('DELETE FROM global_market_snapshots WHERE day = ?').run(testSecDay);
    }

    // Server-side Auto: Off enforcement on POST /api/prices/refresh (mode === 'auto' must be skipped when priceIntervalMin === 0 and must never starve manual rate limit)
    const { handleMarketRoutes } = await import('../server/routes/market.mjs');
    store.updateUserProfile(TEST_SUB, { settings: { priceIntervalMin: 0 } });
    assert.equal(store.readUserProfile(TEST_SUB)?.settings?.priceIntervalMin, 0);
    for (let i = 0; i < 20; i++) {
      const autoOffRes = await invoke(handleMarketRoutes, 'POST', '/api/prices/refresh', { mode: 'auto', includeIn: true, includeUs: true });
      assert.equal(autoOffRes.status, 200);
      assert.equal(autoOffRes.json.ok, true);
      assert.equal(autoOffRes.json.skipped, true);
      assert.equal(autoOffRes.json.autoDisabled, true, 'Server must skip auto price refresh when user set priceIntervalMin=0 without tripping 429');
    }
    const manualAfterAuto = await invoke(handleMarketRoutes, 'POST', '/api/prices/refresh', { mode: 'manual', includeIn: false, includeUs: false, skipNifty: true });
    assert.notEqual(manualAfterAuto.status, 429, 'Auto-disabled pings from stale tabs must never consume the manual price refresh rate bucket');
    store.updateUserProfile(TEST_SUB, { settings: { priceIntervalMin: 5 } });

    // Full Functional Audit Wave regressions (schema bootstrap, alertText real schema, brokerRowToObj cash/usdInr, sl_hit explicit threshold, backup paused alert state, ex-date lot boundaries, tradebook AM/PM & mixed timestamps, scheduler manual vs scheduled day)
    // 1. Fresh SQLite DB bootstrap via initSchema must succeed without pre-existing Python tables
    const { DatabaseSync } = await import('node:sqlite');
    const { initSchema } = await import('../db/schema.mjs');
    const memDb = new DatabaseSync(':memory:');
    initSchema(memDb);
    const memTables = new Set(memDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
    for (const coreTbl of ['users', 'user_brokers', 'broker_holdings', 'user_portfolios', 'holdings', 'user_charts', 'user_state', 'watchlist_items', 'instruments', 'enrichment_cache', 'corporate_actions']) {
      assert.ok(memTables.has(coreTbl), `initSchema must create core table ${coreTbl} on fresh DB`);
    }
    memDb.close();

    // 2. buildMorningGlobalCuesAlertText uses real computeIndiaOpeningImpact fields (prevClose+gapPts, strongest headwinds, tailwindWeightPct/tailwindHoldings)
    const waRealMsg = buildMorningGlobalCuesAlertText({
      compositeScore: 18.2,
      verdict: { label: 'Mildly Positive' },
      confidence: 'High',
      niftyProjection: { prevClose: 25000, estGapPct: 0.4, estGapPts: 100 },
      instruments: [],
      sectorImpacts: [
        { sector: 'Oil & Gas', score: -45 },
        { sector: 'Metals', score: -25 },
        { sector: 'FMCG', score: -10 },
        { sector: 'IT', score: 38 },
      ],
      portfolioImpact: {
        indianHoldingsCount: 12,
        tailwindWeightPct: 68.4,
        headwindWeightPct: 21.6,
        tailwindHoldings: [{ sym: 'INFY' }, { sym: 'TCS' }],
        headwindHoldings: [{ sym: 'ONGC' }],
      },
    }, { day: '2026-12-21', slot: '08:15' });
    assert.ok(waRealMsg.includes('25,100'), 'Must derive Est. Nifty open from prevClose + estGapPts');
    assert.ok(waRealMsg.includes('Oil & Gas (-45)') && !waRealMsg.includes('FMCG (-10)'), 'Must pick strongest headwind sectors, not weakest tail');
    assert.ok(waRealMsg.includes('68% tailwind / 22% headwind') && waRealMsg.includes('INFY') && waRealMsg.includes('ONGC'), 'Must render real portfolio tailwind/headwind & watched holdings');

    // 3. brokerRowToObj preserves cash & usdInr on read
    store.upsertUserBroker(TEST_SUB, 'indmoney', { connected: true, status: 'ready', label: 'INDmoney', cash: 12345.5, usdInr: 89.25, holdingsCount: 2 });
    const indBr = store.getUserBrokers(TEST_SUB).indmoney;
    assert.equal(indBr.cash, 12345.5, 'brokerRowToObj must preserve persisted cash');
    assert.equal(indBr.usdInr, 89.25, 'brokerRowToObj must preserve persisted usdInr');

    // 4. sl_hit alert explicit threshold takes precedence over tech.sl
    db.prepare(
      `INSERT OR REPLACE INTO holdings (
        sub, sym, market, exch, currency, token, isin, name, sector, tier,
        qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt,
        brokers_json, score_breakdown_json, fundamentals_json, tech_json
      ) VALUES (?, 'SLTEST', 'IN', 'NSE', 'INR', 0, '', 'SL Test', 'IT', 'A', 10, 100, 100, 100, 1000, 1000, 0, 0, 0, 0, 100, '[]', '{}', '{}', '{"sl":90,"rsi":50}')`
    ).run(TEST_SUB);
    db.prepare('DELETE FROM user_alerts WHERE sub = ?').run(TEST_SUB);
    const explicitSlId = store.createAlert(TEST_SUB, { sym: 'SLTEST', kind: 'sl_hit', threshold: 105, note: 'Explicit SL' });
    const slEv = evaluateUserAlerts(TEST_SUB);
    assert.ok(slEv.newlyTriggered.some((a) => a.id === explicitSlId), 'sl_hit must honor explicit alert threshold over lower tech.sl');

    // 5. restoreUserBackupData preserves paused alerts (active=false) and triggeredAt
    const bkRes = store.restoreUserBackupData(OTHER_SUB, {
      version: 1,
      alerts: [{ sym: 'TCS', kind: 'price_below', threshold: 3000, note: 'Paused', active: false, triggeredAt: '2026-12-01T10:00:00Z', lastValue: 2990 }],
    });
    assert.equal(bkRes.alerts, 1);
    const restoredAl = store.listAlerts(OTHER_SUB)[0];
    assert.equal(restoredAl.active, false, 'Backup restore must preserve paused alert active=false');
    assert.equal(restoredAl.triggeredAt, '2026-12-01T10:00:00Z', 'Backup restore must preserve triggeredAt');

    // 6. adjustLotsForCorporateAction uses strict ex-date boundaries: buy_date < effDate AND (sold_date IS NULL OR sold_date >= effDate)
    db.prepare('DELETE FROM tax_lots WHERE sub = ?').run(OTHER_SUB);
    const lotBefore = store.createTaxLot(OTHER_SUB, { sym: 'SPLITX', market: 'IN', buyDate: '2026-01-09', qty: 10, buyPrice: 100 });
    const lotOnEx = store.createTaxLot(OTHER_SUB, { sym: 'SPLITX', market: 'IN', buyDate: '2026-01-10', qty: 10, buyPrice: 50 });
    const lotSoldOnEx = store.createTaxLot(OTHER_SUB, { sym: 'SPLITX', market: 'IN', buyDate: '2026-01-01', qty: 10, buyPrice: 100, soldDate: '2026-01-10', soldPrice: 55 });
    const adjRes = store.adjustLotsForCorporateAction(OTHER_SUB, { sym: 'SPLITX', market: 'IN', actionType: 'split', ratioNew: 2, ratioOld: 1, effectiveDate: '2026-01-10' });
    assert.equal(adjRes.adjustedCount, 2, 'Lots bought before ex-date (including sold ON ex-date) adjust; lot bought ON ex-date must not');
    const lotsAfterAdj = store.listTaxLots(OTHER_SUB);
    assert.equal(lotsAfterAdj.find((l) => l.id === lotBefore)?.qty, 20);
    assert.equal(lotsAfterAdj.find((l) => l.id === lotOnEx)?.qty, 10);
    assert.equal(lotsAfterAdj.find((l) => l.id === lotSoldOnEx)?.qty, 20);

    // 7. parseExecSeconds supports 12h AM/PM & recordScheduleRun separates manual runs from scheduledDay
    const { parseExecSeconds } = await import('../server/utils/tradebookCsvParser.mjs');
    assert.equal(parseExecSeconds('1:30:00 PM'), 13 * 3600 + 30 * 60);
    assert.equal(parseExecSeconds('11:00:00 AM'), 11 * 3600);
    assert.equal(parseExecSeconds('12:05:00 AM'), 5 * 60);
    const runsAfterManual = store.recordScheduleRun(OTHER_SUB, 'pre_market', { ok: true, manual: true, summary: 'Manual test' });
    assert.equal(runsAfterManual.pre_market?.scheduledDay, undefined, 'Manual scheduler run must not set scheduledDay');
    const runsAfterSched = store.recordScheduleRun(OTHER_SUB, 'pre_market', { ok: true, scheduled: true, summary: 'Scheduled' });
    assert.equal(runsAfterSched.pre_market?.scheduledDay, store.getIstDay(), 'Successful scheduled tick must record scheduledDay');

    // Updating recipient phone without re-entering secret must retain saved encrypted secret
    const updWa = await invoke(handleWealthRoutes, 'PUT', '/api/wealth/channels', {
      whatsappProvider: 'meta',
      whatsappPhone: '+919876500001',
      whatsappPhoneId: '123456789012345',
    });
    assert.equal(updWa.status, 200);
    assert.equal(updWa.json.channels?.whatsappPhone, '+919876500001');
    assert.equal(updWa.json.channels?.hasWhatsappSecret, true);

    // Clearing WhatsApp wipes provider, phone & secret
    const clrWa = await invoke(handleWealthRoutes, 'PUT', '/api/wealth/channels', { clearWhatsapp: true });
    assert.equal(clrWa.status, 200);
    assert.equal(clrWa.json.channels?.whatsappConfigured, false);
    assert.equal(clrWa.json.channels?.hasWhatsappSecret, false);

    // Schedule config activates morning Global Cues WhatsApp alert even if general scheduler enabled=false
    const waSched = store.saveUserSchedule(TEST_SUB, { enabled: false, globalCuesWhatsappEnabled: true, globalCuesWhatsappTime: '08:15' });
    assert.equal(waSched.config.globalCuesWhatsappEnabled, true);
    assert.equal(waSched.config.globalCuesWhatsappTime, '08:15');
    assert.ok(store.listActiveSchedules().some((s) => s.sub === TEST_SUB), 'listActiveSchedules must include globalCuesWhatsappEnabled users');

    // Morning Global Cues WhatsApp message formatter
    const waMsg = buildMorningGlobalCuesAlertText({
      compositeScore: 34.5,
      verdict: { label: 'Positive Open Expected' },
      confidence: 'High',
      niftyProjection: { estGapPct: 0.48, estGapPts: 122, estOpen: 25620 },
      instruments: [
        { sym: 'ES=F', price: 6050, changePct: 0.72 },
        { sym: 'INR=X', price: 92.30, changePct: -0.1, unit: '₹' },
      ],
      sectorImpacts: [{ sector: 'IT', score: 42 }, { sector: 'Oil & Gas', score: -18 }],
      bullishDrivers: [{ name: 'S&P 500 Futures', changePct: 0.72 }],
      riskFactors: [{ name: 'Brent Crude', changePct: 1.4 }],
      portfolioImpact: { indianHoldingsCount: 15, weightedOpeningSkewPct: 0.41, topExposed: [{ sym: 'TCS' }, { sym: 'INFY' }] },
    }, { day: '2026-12-21', slot: '08:15' });
    assert.ok(waMsg.includes('Positive Open Expected') && waMsg.includes('+0.48%') && waMsg.includes('₹92.30') && waMsg.includes('TCS'));
    assert.ok(waMsg.length <= 1750);

    // Indicator accuracy DB regressions: revalueAllPortfoliosForFx rescales US tech_json (including negative MACD) & user_charts; getUsIndexStocks scales signed MACD
    const fxTestSym = 'NVDA';
    db.prepare(
      `INSERT OR REPLACE INTO user_portfolios (sub, as_of, cash, prices_updated_at, summary_json, sectors_json)
       VALUES (?, '2026-12-22', 0, '2026-12-22T00:00:00Z', ?, '[]')`
    ).run(TEST_SUB, JSON.stringify({ usdInr: 80, count: 1, usCount: 1, invested: 8000, current: 10000 }));
    db.prepare(
      `INSERT OR REPLACE INTO holdings (sub, sym, market, exch, currency, token, isin, name, sector, tier, qty, avg, ltp, close, avg_usd, ltp_usd, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, fundamentals_json, tech_json)
       VALUES (?, ?, 'US', 'NASDAQ', 'USD', 0, '', 'NVIDIA', 'Technology', 'A', 1, 8000, 8000, 8000, 100, 100, 8000, 8000, 0, 0, 0, 0, 100, '{}', ?)`
    ).run(TEST_SUB, fxTestSym, JSON.stringify({ s20: 8000, superTrend: 7200, macd: -160, macdHist: -80, rsi: 45 }));
    db.prepare(
      `INSERT OR REPLACE INTO user_charts (sub, sym, series_json) VALUES (?, ?, ?)`
    ).run(TEST_SUB, fxTestSym, JSON.stringify([['2026-12-21', 8000, 7600, 8400, 7200, 7900, 8100, 7800]]));

    store.revalueAllPortfoliosForFx(100, { sub: TEST_SUB, source: 'Eval FX' });
    const revalH = db.prepare('SELECT ltp, tech_json FROM holdings WHERE sub = ? AND sym = ?').get(TEST_SUB, fxTestSym);
    const revalTech = JSON.parse(revalH.tech_json);
    assert.equal(revalH.ltp, 10000);
    assert.equal(revalTech.s20, 10000, 'revalueAllPortfoliosForFx must rescale US tech price levels proportionally');
    assert.equal(revalTech.macd, -200, 'revalueAllPortfoliosForFx must rescale negative signed MACD proportionally');
    assert.equal(revalTech.macdHist, -100);
    assert.equal(revalTech.rsi, 45, 'Oscillators like RSI must stay unchanged on FX revaluation');
    const revalChart = JSON.parse(db.prepare('SELECT series_json FROM user_charts WHERE sub = ? AND sym = ?').get(TEST_SUB, fxTestSym).series_json);
    assert.equal(revalChart[0][1], 10000, 'revalueAllPortfoliosForFx must rescale US user_charts OHLC series proportionally');

    // Non-held US watchlist stock must ALSO have its user_charts series rescaled on FX change (without double-scaling held stocks)
    const wlOnlySym = 'MSFT';
    store.saveWatchlist(TEST_SUB, [{ sym: wlOnlySym, market: 'US', exch: 'NASDAQ', status: 'ready', ltp: 40000, close: 40000, ltpUsd: 400, tech: { s20: 40000 } }]);
    db.prepare('INSERT OR REPLACE INTO user_charts (sub, sym, series_json) VALUES (?, ?, ?)').run(
      TEST_SUB, wlOnlySym, JSON.stringify([['2026-12-21', 40000, 39000, 41000, 38500, 39500, 40500, 39200]])
    );
    store.revalueAllPortfoliosForFx(110, { sub: TEST_SUB, source: 'Eval FX 2' });
    const wlChartAfter = JSON.parse(db.prepare('SELECT series_json FROM user_charts WHERE sub = ? AND sym = ?').get(TEST_SUB, wlOnlySym).series_json);
    assert.equal(wlChartAfter[0][1], 44000, 'revalueAllPortfoliosForFx must rescale non-held US watchlist user_charts proportionally');

    // Pass 3 regression: user with null summary.usdInr + US watchlist stored at 92 must scale by newFx/92 (not newFx/86!)
    const nullFxSub = `eval_nullfx_${crypto.randomBytes(4).toString('hex')}`;
    store.ensureUser(nullFxSub, { email: 'nullfx@example.com', name: 'NullFX' });
    try {
      store.saveWatchlist(nullFxSub, [{ sym: 'AAPL', market: 'US', exch: 'NASDAQ', status: 'ready', ltp: 9200, close: 9200, ltpUsd: 100, tech: { s1: 8740 } }]);
      db.prepare('INSERT OR REPLACE INTO user_charts (sub, sym, series_json) VALUES (?, ?, ?)').run(
        nullFxSub, 'AAPL', JSON.stringify([['2026-12-21', 9200, 9100, 9300, 9000, 9150, 9250, 9050]])
      );
      store.revalueAllPortfoliosForFx(92.5, { sub: nullFxSub, source: 'Eval NullFX' });
      const wlNullAfter = store.getWatchlist(nullFxSub).items[0];
      assert.ok(Math.abs(wlNullAfter.tech.s1 - 8787.5) < 0.2, `Expected s1 ~8787.5 (92.5/92), got ${wlNullAfter.tech.s1}`);
      const chNullAfter = JSON.parse(db.prepare('SELECT series_json FROM user_charts WHERE sub = ? AND sym = ?').get(nullFxSub, 'AAPL').series_json);
      assert.ok(Math.abs(chNullAfter[0][1] - 9250) < 0.2, `Expected chart close ~9250 (92.5/92), got ${chNullAfter[0][1]}`);
    } finally {
      store.deleteUserAccount(nullFxSub);
    }

    db.prepare('DELETE FROM watchlist_items WHERE sub = ?').run(TEST_SUB);
    db.prepare('DELETE FROM user_charts WHERE sub = ? AND sym = ?').run(TEST_SUB, wlOnlySym);
    db.prepare('DELETE FROM holdings WHERE sub = ? AND sym = ?').run(TEST_SUB, fxTestSym);
    db.prepare('DELETE FROM user_charts WHERE sub = ? AND sym = ?').run(TEST_SUB, fxTestSym);
    db.prepare('DELETE FROM user_portfolios WHERE sub = ?').run(TEST_SUB);

    // Signal Paper Trading: BUY & SELL directional trades, entry/exit dates, auto default sandbox, check-ins, and backup round-trip
    const autoSub = `eval_paper_${crypto.randomBytes(4).toString('hex')}`;
    store.ensureUser(autoSub, { email: 'paper@example.com', name: 'Paper Test' });
    try {
      // Opening a paper trade with omitted portfolioId auto-creates Signal Audit Sandbox
      const sellTradeId = store.openPaperTrade(autoSub, {
        sym: 'WEAKCO',
        market: 'IN',
        side: 'SELL',
        qty: 10,
        entryPrice: 1000,
        entryDate: '2026-11-10',
        signalAtEntry: 'Strong Sell',
        scoreAtEntry: 22,
        fundScoreAtEntry: 14,
        techScoreAtEntry: 8,
        reviewCadence: 'monthly',
        sl: 1100,
        target: 800,
        note: 'Audit Strong Sell signal',
      });
      assert.ok(typeof sellTradeId === 'string', 'openPaperTrade must auto-create sandbox when portfolioId is omitted');
      const autoPfs = store.listPaperPortfolios(autoSub);
      assert.equal(autoPfs.length, 1);
      assert.equal(autoPfs[0].name, 'Signal Audit Sandbox');
      assert.equal(autoPfs[0].cash, 990_000, 'SELL paper trade must reserve margin notional from sandbox cash');

      // Record weekly/monthly follow-up check-ins and reject invalid inputs
      assert.ok(store.addPaperCheckin(autoSub, sellTradeId, { date: '2026-02-30', price: 900 })?.error);
      assert.ok(store.addPaperCheckin(autoSub, sellTradeId, { date: '2026-11-20', price: -5 })?.error);
      const chk1 = store.addPaperCheckin(autoSub, sellTradeId, { date: '2026-11-24', price: 920, note: 'Week 2 down 8%' });
      const chk2 = store.addPaperCheckin(autoSub, sellTradeId, { date: '2026-11-17', price: 960, note: 'Week 1 down 4%' });
      assert.ok(chk1 && chk2 && !chk1.error && !chk2.error);
      const tBeforeClose = store.listPaperTrades(autoSub).find((t) => t.id === sellTradeId);
      assert.equal(tBeforeClose.side, 'SELL');
      assert.equal(tBeforeClose.entryDate, '2026-11-10');
      assert.equal(tBeforeClose.signalAtEntry, 'Strong Sell');
      assert.equal(tBeforeClose.scoreAtEntry, 22);
      assert.equal(tBeforeClose.reviewCadence, 'monthly');
      assert.equal(tBeforeClose.checkins.length, 2);
      assert.equal(tBeforeClose.checkins[0].date, '2026-11-17', 'Check-ins must be sorted chronologically');

      // Close profitable SELL trade (entry 1000 -> exit 800, qty 10 => +2000 profit => credit 12000 back to cash)
      assert.ok(store.closePaperTrade(autoSub, sellTradeId, 800, 86, '2026-11-01')?.error, 'Exit date before entry date must be rejected');
      assert.ok(store.closePaperTrade(autoSub, sellTradeId, 800, 86, '2099-01-01')?.error, 'Future exit date must be rejected');
      assert.equal(store.closePaperTrade(autoSub, sellTradeId, 800, 86, '2026-12-10'), true);
      const pfAfterClose = store.listPaperPortfolios(autoSub)[0];
      assert.equal(pfAfterClose.cash, 1_002_000, 'Closing profitable SELL must credit margin + profit');
      const tAfterClose = store.listPaperTrades(autoSub).find((t) => t.id === sellTradeId);
      assert.equal(tAfterClose.exitDate, '2026-12-10');

      // Check-ins on closed trades, future dates, pre-entry dates, and inverted directional SL/target must be rejected
      assert.ok(store.addPaperCheckin(autoSub, sellTradeId, { date: '2026-12-11', price: 790 })?.error, 'Check-in on closed trade must be rejected');
      assert.ok(store.openPaperTrade(autoSub, { portfolioId: pfAfterClose.id, sym: 'FUTCO', market: 'IN', side: 'BUY', qty: 1, entryPrice: 100, entryDate: '2099-01-01' })?.error, 'Future entryDate must be rejected');
      assert.ok(store.openPaperTrade(autoSub, { portfolioId: pfAfterClose.id, sym: 'BADSL', market: 'IN', side: 'BUY', qty: 1, entryPrice: 100, sl: 110 })?.error, 'BUY SL above entry must be rejected');
      assert.ok(store.openPaperTrade(autoSub, { portfolioId: pfAfterClose.id, sym: 'BADSL', market: 'IN', side: 'SELL', qty: 1, entryPrice: 100, sl: 90 })?.error, 'SELL SL below entry must be rejected');
      assert.ok(store.openPaperTrade(autoSub, { portfolioId: pfAfterClose.id, sym: 'BADTG', market: 'IN', side: 'SELL', qty: 1, entryPrice: 100, target: 110 })?.error, 'SELL target above entry must be rejected');
      assert.ok(store.openPaperTrade(autoSub, { portfolioId: pfAfterClose.id, sym: 'HUGE', market: 'IN', side: 'BUY', qty: 1e7, entryPrice: 1e6 })?.error, 'Overflow order notional must be rejected');

      // Backup export + restore preserves side, entryDate, exitDate, signalAtEntry, scoreAtEntry, reviewCadence, and checkins (and sanitizes bad dates/bounds)
      const exported = store.exportUserBackupData(autoSub);
      const restSub = `eval_paper_rest_${crypto.randomBytes(4).toString('hex')}`;
      store.ensureUser(restSub, { email: 'paperrest@example.com', name: 'Paper Rest' });
      try {
        const tampered = structuredClone(exported);
        tampered.paperTrades[0].checkins.push({ date: '2026-02-30', price: 900, note: 'Bad calendar date' });
        tampered.paperTrades[0].checkins.push({ date: '2026-11-25', price: 2e8, note: 'Over cap' });
        const restRes = store.restoreUserBackupData(restSub, tampered);
        assert.equal(restRes.paperPortfolios, 1);
        assert.equal(restRes.paperTrades, 1);
        const rt = store.listPaperTrades(restSub)[0];
        assert.equal(rt.side, 'SELL');
        assert.equal(rt.entryDate, '2026-11-10');
        assert.equal(rt.exitDate, '2026-12-10');
        assert.equal(rt.signalAtEntry, 'Strong Sell');
        assert.equal(rt.scoreAtEntry, 22);
        assert.equal(rt.reviewCadence, 'monthly');
        assert.equal(rt.checkins.length, 2, 'Backup restore must drop invalid calendar dates and >1e8 prices');
      } finally {
        store.deleteUserAccount(restSub);
      }

      // Deleting a closed trade must reverse its realized P&L from sandbox cash
      assert.equal(store.deletePaperTrade(autoSub, sellTradeId, 86), true);
      assert.equal(store.listPaperPortfolios(autoSub)[0].cash, 1_000_000, 'Deleting a closed trade must reverse realized P&L from cash');

      // SELL loss > 100% deducts excess loss from remaining sandbox cash
      const shortBoomId = store.openPaperTrade(autoSub, {
        portfolioId: pfAfterClose.id,
        sym: 'SQUEEZE',
        market: 'IN',
        side: 'SELL',
        qty: 100,
        entryPrice: 1000,
        entryDate: '2026-11-10',
      });
      assert.ok(typeof shortBoomId === 'string');
      assert.equal(store.listPaperPortfolios(autoSub)[0].cash, 900_000);
      assert.equal(store.closePaperTrade(autoSub, shortBoomId, 2500, 86, '2026-12-10'), true);
      assert.equal(store.listPaperPortfolios(autoSub)[0].cash, 850_000, 'SELL losing 150% (-150k) must reduce cash from 1M to 850k');

      // Zero-cash minting prevention & future-version enc: origin masking
      const zeroPf = store.createPaperPortfolio(autoSub, { name: 'Zero Test', initialCash: 10_000, cash: 0 });
      assert.ok(store.openPaperTrade(autoSub, { portfolioId: zeroPf, sym: 'MINT', market: 'IN', side: 'BUY', qty: 1, entryPrice: 0.5 })?.error, 'Zero-cash sandbox must reject tiny orders (no +1 tolerance)');

      // Non-enc:v1 encrypted webhook URL must still mask origin cleanly
      store.saveNotificationChannels(autoSub, { webhookUrl: 'enc:v2:opaque-ciphertext', webhookHost: '' });
      const chMasked = store.getNotificationChannels(autoSub, true);
      assert.equal(chMasked.webhookHost, '', 'extractOriginSafe must ignore all enc:* ciphertexts');

      // Fail-closed indicatorSync on invalid userSub
      const { runIndicatorSync } = await import('../server/utils/indicatorSync.mjs');
      const badSubRes = await runIndicatorSync({ market: 'IN', userSub: '--flag-injection' });
      assert.equal(badSubRes.ok, false, 'runIndicatorSync must fail closed on invalid userSub');

      // Route-level check: GET /api/labs/paper & directional SELL SL/Target orientation
      const { handleLabsRoutes } = await import('../server/routes/labs.mjs');
      const paperGet = await invoke(handleLabsRoutes, 'GET', '/api/labs/paper');
      assert.equal(paperGet.status, 200);
      assert.ok(Array.isArray(paperGet.json.signalCandidates));
      assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(paperGet.json.todayIso || ''));
      for (const c of paperGet.json.signalCandidates) {
        if (c.suggestedSide === 'SELL') {
          if (c.sl != null) assert.ok(c.sl > c.price, `SELL candidate ${c.sym} SL (${c.sl}) must be above price (${c.price})`);
          if (c.target != null) assert.ok(c.target < c.price, `SELL candidate ${c.sym} target (${c.target}) must be below price (${c.price})`);
        } else {
          if (c.sl != null) assert.ok(c.sl < c.price, `BUY candidate ${c.sym} SL (${c.sl}) must be below price (${c.price})`);
          if (c.target != null) assert.ok(c.target > c.price, `BUY candidate ${c.sym} target (${c.target}) must be above price (${c.price})`);
        }
      }
    } finally {
      store.deleteUserAccount(autoSub);
    }
  });

  it('guards Pass 1 edge cases: market-scoped alerts/trailing stops, frozen peakPrice post-trigger, backup restore sanitization, FX chart collision, and WhatsApp retry cap', async () => {
    const p1Sub = `eval_p1_${crypto.randomBytes(4).toString('hex')}`;
    store.ensureUser(p1Sub, { email: 'p1@example.com', name: 'Pass 1 Test' });
    try {
      // 1. Seed colliding IN:HAL and US:HAL holdings + separate charts
      db.prepare(
        `INSERT OR REPLACE INTO user_portfolios (sub, as_of, cash, summary_json, sectors_json)
         VALUES (?, '2026-12-23', 0, ?, '[]')`
      ).run(p1Sub, JSON.stringify({ usdInr: 86, count: 2 }));
      const insH = db.prepare(
        `INSERT INTO holdings (
          sub, sym, market, exch, currency, token, isin, name, sector, tier,
          qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt,
          brokers_json, score_breakdown_json, fundamentals_json, tech_json
        ) VALUES (?, ?, ?, ?, ?, 0, '', ?, 'Test', 'A', 1, ?, ?, ?, ?, ?, 0, 0, 0, 0, 50, '[]', '{}', '{}', ?)`
      );
      insH.run(p1Sub, 'HAL', 'IN', 'NSE', 'INR', 'Hindustan Aeronautics', 4000, 4200, 4100, 4000, 4200, JSON.stringify({ atr: 50 }));
      insH.run(p1Sub, 'HAL.US', 'US', 'NYSE', 'USD', 'Halliburton Co', 2500, 2600, 2550, 2500, 2600, JSON.stringify({ atr: 30 }));
      db.prepare('INSERT OR REPLACE INTO user_charts (sub, sym, series_json) VALUES (?, ?, ?)').run(
        p1Sub, 'HAL', JSON.stringify([['2026-12-20', 4100], ['2026-12-21', 4200]])
      );
      db.prepare('INSERT OR REPLACE INTO user_charts (sub, sym, series_json) VALUES (?, ?, ?)').run(
        p1Sub, 'HAL.US', JSON.stringify([['2026-12-20', 2500], ['2026-12-21', 2600]])
      );

      // Market-scoped alert: US:HAL > 2500 triggers at 2600, while IN:HAL < 3000 stays untriggered (NOT fooled by US:HAL=2600!)
      const alUsId = store.createAlert(p1Sub, { sym: 'HAL', market: 'US', kind: 'price_above', threshold: 2500, note: 'US HAL' });
      const alInId = store.createAlert(p1Sub, { sym: 'HAL', market: 'IN', kind: 'price_below', threshold: 3000, note: 'IN HAL' });
      const ev = evaluateUserAlerts(p1Sub);
      assert.ok(ev.newlyTriggered.some((a) => a.id === alUsId), 'US:HAL > 2500 must trigger');
      assert.ok(!ev.newlyTriggered.some((a) => a.id === alInId), 'IN:HAL < 3000 must NOT trigger from US:HAL price');

      // Trailing stop: once triggeredAt is set, peakPrice must freeze instead of ratcheting upward on a later rebound
      const tsId = store.upsertTrailingStop(p1Sub, { sym: 'HAL', market: 'IN', mode: 'pct', param: 10, peakPrice: 5000, active: true });
      const evTs1 = evaluateTrailingStops(p1Sub);
      const hitRow = evTs1.trailingStops.find((t) => t.id === tsId);
      assert.equal(hitRow?.status, 'triggered', 'IN:HAL at 4200 must breach 10% trail from 5000 (stop=4500)');
      // Simulate rebound to 6000 — peakPrice must remain frozen at 5000 because triggeredAt is already set
      db.prepare("UPDATE holdings SET ltp = 6000 WHERE sub = ? AND sym = 'HAL' AND market = 'IN'").run(p1Sub);
      const evTs2 = evaluateTrailingStops(p1Sub);
      const postRebound = evTs2.trailingStops.find((t) => t.id === tsId);
      assert.equal(postRebound?.peakPrice, 5000, 'Triggered trailing stop must freeze peakPrice');

      // Backup restore must preserve trailing stop triggeredAt and market, and sanitize paperTrades dates/SL/checkins
      const exported = store.exportUserBackupData(p1Sub);
      const restSub = `eval_p1_rest_${crypto.randomBytes(4).toString('hex')}`;
      store.ensureUser(restSub, { email: 'p1r@example.com', name: 'P1 Restore' });
      try {
        const pf = { id: 'pf_p1', name: 'Audit', strategy: 'signals', initialCash: 500000, cash: 500000, notes: '' };
        const tampered = {
          ...exported,
          paperPortfolios: [pf],
          paperTrades: [
            {
              portfolioId: 'pf_p1', sym: 'TCS', market: 'IN', side: 'BUY', qty: 10, entryPrice: 3000,
              entryDate: '2099-12-31', exitDate: '2099-12-31', status: 'open', sl: 3500, target: 2500,
              checkins: [],
            },
            {
              portfolioId: 'pf_p1', sym: 'INFY', market: 'IN', side: 'BUY', qty: 5, entryPrice: 1500,
              entryDate: '2026-11-15', status: 'open',
              checkins: [
                { date: '2026-12-10', price: 1600, note: 'later' },
                { date: '2026-12-01', price: 1550, note: 'earlier' },
              ],
            },
          ],
        };
        store.restoreUserBackupData(restSub, tampered);
        const rTs = store.listTrailingStops(restSub).find((t) => t.sym === 'HAL' && t.market === 'IN');
        assert.ok(rTs && rTs.triggeredAt, 'Backup restore must preserve trailing stop triggeredAt and market');
        const rList = store.listPaperTrades(restSub);
        const rPt = rList.find((t) => t.sym === 'TCS');
        const rPt2 = rList.find((t) => t.sym === 'INFY');
        assert.ok(rPt && rPt.entryDate <= '2026-12-31', 'Backup restore must clamp future entryDate');
        assert.equal(rPt.sl, null, 'Backup restore must strip invalid BUY sl >= entryPrice');
        assert.equal(rPt.target, null, 'Backup restore must strip invalid BUY target <= entryPrice');
        assert.equal(rPt2?.checkins?.[0]?.date, '2026-12-01', 'Backup restore must sort checkins chronologically');
      } finally {
        store.deleteUserAccount(restSub);
      }

      // 2. FX revaluation must NOT rescale IN holding chart user_charts['HAL'] when a colliding US watchlist item exists
      db.prepare(
        `INSERT INTO watchlist_items (sub, sym, exch, position, status, added_at, updated_at, data_json)
         VALUES (?, 'HAL', 'NYSE', 0, 'ready', '2026-12-23T00:00:00Z', '2026-12-23T00:00:00Z', ?)`
      ).run(p1Sub, JSON.stringify({ sym: 'HAL', market: 'US', exch: 'NYSE', ltp: 2600, ltpUsd: 30.23, status: 'ready', tech: { s1: 2400 } }));
      const { revalueAllPortfoliosForFx } = await import('../db/portfolioFx.mjs');
      revalueAllPortfoliosForFx(100.0, { sub: p1Sub });
      const inChartAfterFx = JSON.parse(db.prepare("SELECT series_json FROM user_charts WHERE sub = ? AND sym = 'HAL'").get(p1Sub).series_json);
      assert.equal(inChartAfterFx[0][1], 4100, 'IN holding chart user_charts[HAL] must not be rescaled by USD/INR FX revaluation');

      // 3. Scheduler WhatsApp failed retry tracking caps attempts & persists failAttempts/fatal metadata
      store.recordScheduleRun(p1Sub, 'global_cues_whatsapp', { ok: false, fatal: false, failDay: '2026-12-23', failAttempts: 2, summary: 'HTTP 502' });
      const schRun = store.getUserSchedule(p1Sub).lastRuns.global_cues_whatsapp;
      assert.equal(schRun.ok, false);
      assert.equal(schRun.failAttempts, 2);
      assert.equal(schRun.failDay, '2026-12-23');
      assert.equal(schRun.fatal, false);

      // Pass 2 regressions:
      // 4. Dual-market watchlist items (IN:HAL + US:HAL) coexist without overwriting each other
      const wlSaved = store.saveWatchlist(p1Sub, [
        { sym: 'HAL', market: 'IN', exch: 'NSE', status: 'ready', ltp: 4200 },
        { sym: 'HAL', market: 'US', exch: 'NYSE', status: 'ready', ltp: 2600, ltpUsd: 30.23 },
      ]);
      assert.equal(wlSaved.items.length, 2, 'IN:HAL and US:HAL watchlist items must both persist');
      assert.equal(store.getWatchlist(p1Sub).items.length, 2);

      // 5. Dual-market trailing stops (IN:HAL + US:HAL) coexist without overwriting each other
      const tsUsId = store.upsertTrailingStop(p1Sub, { sym: 'HAL', market: 'US', mode: 'pct', param: 8, peakPrice: 2800, active: true });
      assert.ok(typeof tsUsId === 'string' && tsUsId !== tsId, 'US:HAL trailing stop must get its own row distinct from IN:HAL');
      const allHalTs = store.listTrailingStops(p1Sub).filter((t) => t.sym === 'HAL');
      assert.equal(allHalTs.length, 2, 'Both IN:HAL and US:HAL trailing stops must persist');

      // 6. GET /api/chart?sym=HAL&market=US returns HAL.US (never Indian HAL bare chart)
      const { handlePortfolioRoutes } = await import('../server/routes/portfolio.mjs');
      const invokeGet = async (rawUrl, subId) => {
        const req = Readable.from([]);
        req.method = 'GET';
        req.headers = {};
        const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(s) { this.body = s; } };
        await handlePortfolioRoutes(req, res, new URL(`http://127.0.0.1:5179${rawUrl}`), { sub: subId });
        return { status: res.statusCode, json: JSON.parse(res.body || 'null') };
      };
      const chUsRes = await invokeGet('/api/chart?sym=HAL&market=US', p1Sub);
      assert.equal(chUsRes.status, 200);
      assert.ok(chUsRes.json.length > 0 && chUsRes.json[0][1] !== 4100, 'US:HAL chart request must return HAL.US chart, not Indian HAL');
      const chInRes = await invokeGet('/api/chart?sym=HAL&market=IN', p1Sub);
      assert.equal(chInRes.status, 200);
      assert.equal(chInRes.json[0][1], 4100, 'IN:HAL chart request must return Indian HAL chart');

      // 7. FX revaluation with 0 US holdings must still protect IN holding chart & rescale US watchlist HAL.US chart
      const inOnlySub = `eval_p2_inonly_${crypto.randomBytes(4).toString('hex')}`;
      store.ensureUser(inOnlySub, { email: 'inonly@example.com', name: 'IN Only' });
      try {
        db.prepare(`INSERT OR REPLACE INTO user_portfolios (sub, as_of, cash, summary_json, sectors_json) VALUES (?, '2026-12-23', 0, ?, '[]')`)
          .run(inOnlySub, JSON.stringify({ usdInr: 80, count: 1 }));
        insH.run(inOnlySub, 'HAL', 'IN', 'NSE', 'INR', 'Hindustan Aeronautics', 4000, 4200, 4100, 4000, 4200, '{}');
        db.prepare('INSERT OR REPLACE INTO user_charts (sub, sym, series_json) VALUES (?, ?, ?)').run(inOnlySub, 'HAL', JSON.stringify([['2026-12-20', 4100]]));
        db.prepare('INSERT OR REPLACE INTO user_charts (sub, sym, series_json) VALUES (?, ?, ?)').run(inOnlySub, 'HAL.US', JSON.stringify([['2026-12-20', 2400]]));
        store.saveWatchlist(inOnlySub, [{ sym: 'HAL', market: 'US', exch: 'NYSE', status: 'ready', ltp: 2400, ltpUsd: 30, close: 2400 }]);
        revalueAllPortfoliosForFx(100.0, { sub: inOnlySub });
        const inHalCh = JSON.parse(db.prepare("SELECT series_json FROM user_charts WHERE sub = ? AND sym = 'HAL'").get(inOnlySub).series_json);
        const usHalCh = JSON.parse(db.prepare("SELECT series_json FROM user_charts WHERE sub = ? AND sym = 'HAL.US'").get(inOnlySub).series_json);
        assert.equal(inHalCh[0][1], 4100, 'IN-only user HAL chart must NOT be rescaled by FX when watching US:HAL');
        assert.equal(usHalCh[0][1], 3000, 'US:HAL watchlist chart stored at HAL.US must rescale by 100/80 = 1.25x');
      } finally {
        store.deleteUserAccount(inOnlySub);
      }

      // Pass 3 regressions:
      // 8. Watchlist-only dual-market (IN:HAL + US:HAL, 0 holdings): /api/chart disambiguates cleanly & FX leaves IN:HAL untouched
      const wlOnlySub = `eval_p3_wlonly_${crypto.randomBytes(4).toString('hex')}`;
      store.ensureUser(wlOnlySub, { email: 'wlonly@example.com', name: 'WL Only' });
      try {
        db.prepare(`INSERT OR REPLACE INTO user_portfolios (sub, as_of, cash, summary_json, sectors_json) VALUES (?, '2026-12-23', 0, ?, '[]')`)
          .run(wlOnlySub, JSON.stringify({ usdInr: 80, count: 0 }));
        store.saveWatchlist(wlOnlySub, [
          { sym: 'HAL', market: 'IN', exch: 'NSE', status: 'ready', ltp: 4100, close: 4080 },
          { sym: 'HAL', market: 'US', exch: 'NYSE', status: 'ready', ltp: 2400, ltpUsd: 30, close: 2400 },
        ]);
        db.prepare('INSERT OR REPLACE INTO user_charts (sub, sym, series_json) VALUES (?, ?, ?)').run(wlOnlySub, 'HAL', JSON.stringify([['2026-12-20', 4100]]));
        db.prepare('INSERT OR REPLACE INTO user_charts (sub, sym, series_json) VALUES (?, ?, ?)').run(wlOnlySub, 'HAL.US', JSON.stringify([['2026-12-20', 2400]]));
        const chUsWl = await invokeGet('/api/chart?sym=HAL&market=US', wlOnlySub);
        const chInWl = await invokeGet('/api/chart?sym=HAL&market=IN', wlOnlySub);
        assert.equal(chUsWl.json[0][1], 2400, 'Watchlist-only US:HAL must resolve HAL.US chart');
        assert.equal(chInWl.json[0][1], 4100, 'Watchlist-only IN:HAL must resolve bare HAL chart');
        revalueAllPortfoliosForFx(100.0, { sub: wlOnlySub });
        const inWlAfter = JSON.parse(db.prepare("SELECT series_json FROM user_charts WHERE sub = ? AND sym = 'HAL'").get(wlOnlySub).series_json);
        const usWlAfter = JSON.parse(db.prepare("SELECT series_json FROM user_charts WHERE sub = ? AND sym = 'HAL.US'").get(wlOnlySub).series_json);
        assert.equal(inWlAfter[0][1], 4100, 'Watchlist-only IN:HAL bare chart must NOT be rescaled by FX');
        assert.equal(usWlAfter[0][1], 3000, 'Watchlist-only US:HAL.US chart must rescale by 100/80 = 1.25x');
      } finally {
        store.deleteUserAccount(wlOnlySub);
      }

      // 9. alertEvaluator: IN:HAL customSLs['HAL']=4000 must NOT false-trigger an sl_hit alert on US:HAL (ltp=2600, tech.sl=2300)
      store.saveState(p1Sub, { ...store.getState(p1Sub), customSLs: { HAL: 4000 } });
      const usSlAlertId = store.createAlert(p1Sub, { sym: 'HAL', market: 'US', kind: 'sl_hit', threshold: null, note: 'US HAL SL' });
      const evUsSl = evaluateUserAlerts(p1Sub);
      assert.ok(!evUsSl.newlyTriggered.some((a) => a.id === usSlAlertId), 'US:HAL sl_hit alert must NOT inherit IN:HAL customSLs["HAL"]=4000');
      store.deleteAlert(p1Sub, usSlAlertId);

      // 10. POST /api/assistant/ask preserves market-qualified lastSyms ('IN:HAL', 'US:HAL') for "Compare them"
      const { handleAssistantRoutes } = await import('../server/routes/assistant.mjs');
      const reqAsk = Readable.from([Buffer.from(JSON.stringify({ question: 'compare them', lastSyms: ['IN:HAL', 'US:HAL'], usCurrency: 'USD' }))]);
      reqAsk.method = 'POST';
      reqAsk.headers = { 'content-type': 'application/json' };
      const resAsk = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(s) { this.body = s; } };
      await handleAssistantRoutes(reqAsk, resAsk, new URL('http://127.0.0.1:5179/api/assistant/ask'), {
        sub: p1Sub,
        session: { sub: p1Sub, profile: { email: 'p1@example.com' }, isAdminFlag: false },
      });
      assert.equal(resAsk.statusCode, 200);
      const askJson = JSON.parse(resAsk.body || '{}');
      assert.equal(askJson.ok, true);
      assert.deepEqual(askJson.actions?.[0]?.syms, ['IN:HAL', 'US:HAL'], `Assistant /ask must preserve IN:/US: lastSyms: ${resAsk.body}`);

      // Pass 4 regressions:
      // 11. saveWatchlist strips .US only for US items (no HAL + HAL.US duplicate) and does not strip .US on IN
      const wlDedup = store.saveWatchlist(p1Sub, [
        { sym: 'HAL.US', market: 'US', exch: 'NYSE', status: 'ready', ltp: 2600 },
        { sym: 'HAL', market: 'US', exch: 'NYSE', status: 'pending_fetch' },
        { sym: 'HAL', market: 'IN', exch: 'NSE', status: 'ready', ltp: 4200 },
      ]);
      assert.equal(wlDedup.items.length, 2, 'US HAL.US and HAL must deduplicate into single US:HAL alongside IN:HAL');
      assert.equal(wlDedup.items.find((x) => x.market === 'US')?.sym, 'HAL');

      // 12. alertEvaluator: watched US:HAL (item.sym === 'HAL', NOT held!) must NOT inherit IN:HAL customSLs['HAL']=4000
      const watchOnlyUsSub = `eval_p4_sl_${crypto.randomBytes(4).toString('hex')}`;
      store.ensureUser(watchOnlyUsSub, { email: 'p4sl@example.com', name: 'P4 SL' });
      try {
        db.prepare(`INSERT OR REPLACE INTO user_portfolios (sub, as_of, cash, summary_json, sectors_json) VALUES (?, '2026-12-23', 0, ?, '[]')`)
          .run(watchOnlyUsSub, JSON.stringify({ usdInr: 86, count: 1 }));
        insH.run(watchOnlyUsSub, 'HAL', 'IN', 'NSE', 'INR', 'Hindustan Aeronautics', 4000, 4100, 4050, 4000, 4100, JSON.stringify({ sl: 3700 }));
        store.saveWatchlist(watchOnlyUsSub, [{ sym: 'HAL', market: 'US', exch: 'NYSE', status: 'ready', ltp: 2400, ltpUsd: 27.9, tech: { sl: 2100 } }]);
        store.saveState(watchOnlyUsSub, { customSLs: { HAL: 3800 } });
        const alId = store.createAlert(watchOnlyUsSub, { sym: 'HAL', market: 'US', kind: 'sl_hit', threshold: null, note: 'Watch US HAL' });
        const ev = evaluateUserAlerts(watchOnlyUsSub);
        assert.ok(!ev.newlyTriggered.some((a) => a.id === alId), 'Watched US:HAL (item.sym=HAL) must NOT inherit IN:HAL customSLs["HAL"]=3800');
      } finally {
        store.deleteUserAccount(watchOnlyUsSub);
      }

      // 13. Pending/fetching IN:HAL watchlist item STILL protects bare user_charts['HAL'] during FX revaluation; removing US:HAL promotes HAL.IN -> HAL; unheld/unwatched market never reads orphaned bare chart
      const p4ChSub = `eval_p4_ch_${crypto.randomBytes(4).toString('hex')}`;
      store.ensureUser(p4ChSub, { email: 'p4ch@example.com', name: 'P4 Ch' });
      try {
        db.prepare(`INSERT OR REPLACE INTO user_portfolios (sub, as_of, cash, summary_json, sectors_json) VALUES (?, '2026-12-23', 0, ?, '[]')`)
          .run(p4ChSub, JSON.stringify({ usdInr: 80, count: 0 }));
        store.saveWatchlist(p4ChSub, [
          { sym: 'HAL', market: 'IN', exch: 'NSE', status: 'pending_fetch', ltp: 4100 },
          { sym: 'HAL', market: 'US', exch: 'NYSE', status: 'ready', ltp: 2400, ltpUsd: 30, close: 2400 },
        ]);
        db.prepare("INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES (?, 'HAL', 'IN', ?)").run(p4ChSub, JSON.stringify([['2026-12-20', 4100]]));
        db.prepare("INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES (?, 'HAL.US', 'US', ?)").run(p4ChSub, JSON.stringify([['2026-12-20', 2400]]));
        revalueAllPortfoliosForFx(100.0, { sub: p4ChSub });
        const inPendingAfterFx = JSON.parse(db.prepare("SELECT series_json FROM user_charts WHERE sub = ? AND sym = 'HAL'").get(p4ChSub).series_json);
        const usReadyAfterFx = JSON.parse(db.prepare("SELECT series_json FROM user_charts WHERE sub = ? AND sym = 'HAL.US'").get(p4ChSub).series_json);
        assert.equal(inPendingAfterFx[0][1], 4100, 'pending_fetch IN:HAL chart must NOT be rescaled by FX');
        assert.equal(usReadyAfterFx[0][1], 3000, 'US:HAL.US chart must rescale 2400->3000');

        // Removing IN:HAL from watchlist must promote HAL.US -> HAL and delete zombie HAL.US
        store.saveWatchlist(p4ChSub, [{ sym: 'HAL', market: 'US', exch: 'NYSE', status: 'ready', ltp: 3000, ltpUsd: 30, close: 3000 }]);
        assert.equal(db.prepare("SELECT 1 FROM user_charts WHERE sub = ? AND sym = 'HAL.US'").get(p4ChSub), undefined, 'Removing IN:HAL must delete zombie HAL.US');
        const promotedUs = db.prepare("SELECT market, series_json FROM user_charts WHERE sub = ? AND sym = 'HAL'").get(p4ChSub);
        assert.equal(promotedUs?.market, 'US');
        assert.equal(JSON.parse(promotedUs.series_json)[0][1], 3000, 'Promoting HAL.US -> HAL must preserve US series');

        // Unheld/unwatched IN:HAL must NEVER read US:HAL's bare chart
        const unheldInChart = await invokeGet('/api/chart?sym=HAL&market=IN', p4ChSub);
        assert.ok(unheldInChart.json.length === 0 || unheldInChart.json[0][1] !== 3000, 'Unwatched IN:HAL must never read US:HAL bare chart');

        // Removing ALL watchlist items cleans up orphaned user_charts['HAL']
        store.saveWatchlist(p4ChSub, []);
        assert.equal(db.prepare("SELECT count(*) AS n FROM user_charts WHERE sub = ?").get(p4ChSub).n, 0, 'Removing last watched market must delete orphaned chart');

        // Pass 5 regressions:
        // 14. FX revaluation scales bare user_charts('HAL', market='US') even when an un-charted IN:HAL watchlist peer exists
        store.saveWatchlist(p4ChSub, [
          { sym: 'HAL', market: 'US', exch: 'NYSE', status: 'ready', ltp: 2580, ltpUsd: 30, close: 2580 },
          { sym: 'HAL', market: 'IN', exch: 'NSE', status: 'ready', ltp: 4100, close: 4050 },
        ]);
        db.prepare("INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES (?, 'HAL', 'US', ?)").run(p4ChSub, JSON.stringify([['2026-12-20', 2580]]));
        revalueAllPortfoliosForFx(90.0, { sub: p4ChSub });
        const usBareAfterFx = JSON.parse(db.prepare("SELECT series_json FROM user_charts WHERE sub = ? AND sym = 'HAL'").get(p4ChSub).series_json);
        assert.equal(usBareAfterFx[0][1], 2700, 'Explicitly market=US bare chart must FX-rescale 2580->2700 even with un-charted IN:HAL watchlist peer');

        // 15. Single-PUT watchlist market replacement (US:HAL -> IN:HAL) deletes old US chart instead of letting IN:HAL inherit it
        db.prepare("UPDATE user_charts SET market = '' WHERE sub = ? AND sym = 'HAL'").run(p4ChSub);
        store.saveWatchlist(p4ChSub, [{ sym: 'HAL', market: 'US', exch: 'NYSE', status: 'ready', ltp: 2700, ltpUsd: 30 }]);
        store.saveWatchlist(p4ChSub, [{ sym: 'HAL', market: 'IN', exch: 'NSE', status: 'ready', ltp: 4100 }]);
        assert.equal(db.prepare("SELECT 1 FROM user_charts WHERE sub = ? AND sym = 'HAL'").get(p4ChSub), undefined, 'Single-PUT replacement US:HAL->IN:HAL must not let IN:HAL inherit legacy US chart');

        // 16. reconcileUserChartsForSub relocates opposite-market bare charts & promotes tagged holding charts cleanly
        insH.run(p4ChSub, 'HAL', 'IN', 'NSE', 'INR', 'Hindustan Aeronautics', 4000, 4100, 4050, 4000, 4100, '{}');
        insH.run(p4ChSub, 'HAL.US', 'US', 'NYSE', 'USD', 'Halliburton Co', 2400, 2600, 2500, 2400, 2600, '{}');
        db.prepare("INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES (?, 'HAL', 'US', ?)").run(p4ChSub, JSON.stringify([['2026-12-20', 2600]]));
        store.reconcileUserChartsForSub(p4ChSub);
        assert.equal(db.prepare("SELECT 1 FROM user_charts WHERE sub = ? AND sym = 'HAL'").get(p4ChSub), undefined);
        const relocUs = db.prepare("SELECT market, series_json FROM user_charts WHERE sub = ? AND sym = 'HAL.US'").get(p4ChSub);
        assert.equal(relocUs?.market, 'US');
        assert.equal(JSON.parse(relocUs.series_json)[0][1], 2600, 'reconcileUserChartsForSub must relocate bare US chart to HAL.US when IN:HAL holding owns bare HAL');

        // 17. PUT /api/watchlist invalidates patternsCache immediately
        const { patternsCache } = await import('../server/security.mjs');
        const { handleWatchlistRoutes } = await import('../server/routes/watchlist.mjs');
        patternsCache.set(p4ChSub, { ts: Date.now(), data: { HAL: { patterns: [] } } });
        const reqWlPut = Readable.from([Buffer.from(JSON.stringify({ items: [] }))]);
        reqWlPut.method = 'PUT';
        reqWlPut.headers = { 'content-type': 'application/json' };
        const resWlPut = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(s) { this.body = s; } };
        await handleWatchlistRoutes(reqWlPut, resWlPut, new URL('http://127.0.0.1:5179/api/watchlist'), {
          sub: p4ChSub,
          session: { sub: p4ChSub, profile: { email: 'p4ch@example.com' }, isAdminFlag: false },
        });
        assert.equal(resWlPut.statusCode, 200);
        assert.equal(patternsCache.has(p4ChSub), false, 'PUT /api/watchlist must invalidate patternsCache for sub');

        // Pass 6 regressions:
        // 18. saveWatchlist must NEVER mis-stamp held IN:HAL legacy untagged chart as US when US:HAL is watched
        const p6Sub = `eval_p6_${crypto.randomBytes(4).toString('hex')}`;
        store.ensureUser(p6Sub, { email: 'p6@example.com', name: 'P6' });
        try {
          db.prepare(`INSERT OR REPLACE INTO user_portfolios (sub, as_of, cash, summary_json, sectors_json) VALUES (?, '2026-12-23', 0, ?, '[]')`)
            .run(p6Sub, JSON.stringify({ usdInr: 86, count: 1 }));
          insH.run(p6Sub, 'HAL', 'IN', 'NSE', 'INR', 'Hindustan Aeronautics', 4000, 4100, 4050, 4000, 4100, JSON.stringify({ sl: 3700 }));
          db.prepare("INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES (?, 'HAL', '', ?)").run(p6Sub, JSON.stringify([['2026-12-20', 4100]]));
          store.saveWatchlist(p6Sub, [{ sym: 'HAL', market: 'US', exch: 'NYSE', status: 'pending_fetch' }]);
          // Before saving again: resolveUserChartForMarket for held IN:HAL must still return IN chart (not []) even with un-fetched US:HAL watchlist
          const heldInRes = store.resolveUserChartForMarket(p6Sub, 'HAL', 'IN');
          assert.equal(heldInRes?.[0]?.[1], 4100, 'Held IN:HAL legacy untagged chart must not be blocked by un-fetched US:HAL watchlist');
          // Removing US:HAL via saveWatchlist must stamp HAL as IN (never US) and preserve the Indian holding chart
          store.saveWatchlist(p6Sub, []);
          const preservedIn = db.prepare("SELECT market, series_json FROM user_charts WHERE sub = ? AND sym = 'HAL'").get(p6Sub);
          assert.equal(preservedIn?.market, 'IN', 'saveWatchlist must stamp held IN:HAL bare chart as IN, never US');
          assert.equal(JSON.parse(preservedIn.series_json)[0][1], 4100);

          // 19. Verified HAL.IN promotes over untagged bare HAL when IN:HAL holding syncs
          db.prepare("INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES (?, 'HAL', '', ?)").run(p6Sub, JSON.stringify([['2025-01-01', 2500]]));
          db.prepare("INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES (?, 'HAL.IN', 'IN', ?)").run(p6Sub, JSON.stringify([['2026-12-20', 4500]]));
          db.prepare("INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES (?, 'HAL.US', 'US', ?)").run(p6Sub, JSON.stringify([['2026-12-20', 2600]]));
          store.saveWatchlist(p6Sub, [{ sym: 'HAL', market: 'US', exch: 'NYSE', status: 'ready', ltp: 2600 }]);
          const promIn = db.prepare("SELECT market, series_json FROM user_charts WHERE sub = ? AND sym = 'HAL'").get(p6Sub);
          assert.equal(promIn?.market, 'IN');
          assert.equal(JSON.parse(promIn.series_json)[0][1], 4500, 'Verified HAL.IN (4500) must promote over untagged bare HAL (2500)');

          // 20. alertEvaluator: owned holding's customSLs['HAL'] takes precedence over stale watchlist customSLs['HAL.IN']
          store.saveState(p6Sub, { customSLs: { 'HAL.IN': 5000, HAL: 3800 } });
          const heldAlId = store.createAlert(p6Sub, { sym: 'HAL', market: 'IN', kind: 'sl_hit', threshold: null, note: 'Held IN HAL' });
          const evHeld = evaluateUserAlerts(p6Sub);
          assert.ok(!evHeld.newlyTriggered.some((a) => a.id === heldAlId), 'Held IN:HAL (ltp=4100, customSL=3800) must NOT trigger from stale watchlist customSLs["HAL.IN"]=5000');
          // Resetting holding SL (removing HAL while stale HAL.IN=5000 remains) must fall back to tech.sl (3700), NOT stale HAL.IN=5000
          store.saveState(p6Sub, { customSLs: { 'HAL.IN': 5000 } });
          const evReset = evaluateUserAlerts(p6Sub);
          assert.ok(!evReset.newlyTriggered.some((a) => a.id === heldAlId), 'Reset holding SL must fall back to tech.sl=3700, not stale HAL.IN=5000');

          // 21. buildUserPatternsMap clears stale bare data[bare] when newer tagged HAL.IN has 0 patterns
          const { buildUserPatternsMap } = await import('../server/routes/portfolio.mjs');
          const { detectChartPatterns } = await import('../src/utils/chartPatterns.js');
          // Synthesize a W-shaped series (Double Bottom) vs flat series (0 patterns)
          const wSer = [];
          for (let i = 0; i < 65; i++) {
            const d = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
            const p = i < 15 ? 120 - i * 2 : i < 30 ? 90 + (i - 15) * 1.5 : i < 45 ? 112.5 - (i - 30) * 1.5 : 90 + (i - 45) * 2;
            wSer.push([d, Number(p.toFixed(2))]);
          }
          const flatSer = Array.from({ length: 40 }, (_, i) => [new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), 100]);
          if (detectChartPatterns(wSer).length > 0) {
            db.prepare('DELETE FROM user_charts WHERE sub = ?').run(p6Sub);
            db.prepare("INSERT INTO user_charts (sub, sym, market, series_json) VALUES (?, 'HAL', 'IN', ?)").run(p6Sub, JSON.stringify(wSer));
            db.prepare("INSERT INTO user_charts (sub, sym, market, series_json) VALUES (?, 'HAL.IN', 'IN', ?)").run(p6Sub, JSON.stringify(flatSer));
            const pm = buildUserPatternsMap(p6Sub);
            assert.equal(pm['IN:HAL'], undefined);
            assert.equal(pm.HAL, undefined, 'Tagged HAL.IN with 0 patterns must also clear stale bare data.HAL');
          }

          // Pass 7 regressions:
          // 22. Untagged dual-watchlist bare chart relocates to opposite market on buy before promoting verified tagged chart
          db.prepare('DELETE FROM user_charts WHERE sub = ?').run(p6Sub);
          db.prepare('DELETE FROM holdings WHERE sub = ?').run(p6Sub);
          store.saveWatchlist(p6Sub, [
            { sym: 'HAL', market: 'US', exch: 'NYSE', status: 'ready', ltp: 2600 },
            { sym: 'HAL', market: 'IN', exch: 'NSE', status: 'ready', ltp: 4500 },
          ]);
          db.prepare("INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES (?, 'HAL', '', ?)").run(p6Sub, JSON.stringify([['2026-12-20', 2600]]));
          db.prepare("INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES (?, 'HAL.IN', 'IN', ?)").run(p6Sub, JSON.stringify([['2026-12-20', 4500]]));
          // User buys IN:HAL holding
          insH.run(p6Sub, 'HAL', 'IN', 'NSE', 'INR', 'Hindustan Aeronautics', 4000, 4500, 4450, 4000, 4500, JSON.stringify({ sl: 3900 }));
          store.reconcileUserChartsForSub(p6Sub);
          const p7In = db.prepare("SELECT market, series_json FROM user_charts WHERE sub = ? AND sym = 'HAL'").get(p6Sub);
          const p7Us = db.prepare("SELECT market, series_json FROM user_charts WHERE sub = ? AND sym = 'HAL.US'").get(p6Sub);
          assert.equal(p7In?.market, 'IN');
          assert.equal(JSON.parse(p7In.series_json)[0][1], 4500, 'Verified HAL.IN must promote to bare HAL on IN buy');
          assert.equal(p7Us?.market, 'US');
          assert.equal(JSON.parse(p7Us.series_json)[0][1], 2600, 'Untagged bare HAL (US) must relocate to HAL.US instead of being discarded on IN buy');

          // 23. alertEvaluator: sold IN:HAL bare customSLs['HAL'] must NOT leak onto watched US:HAL
          db.prepare('DELETE FROM holdings WHERE sub = ?').run(p6Sub);
          db.prepare('DELETE FROM user_alerts WHERE sub = ?').run(p6Sub);
          store.saveWatchlist(p6Sub, [{ sym: 'HAL', market: 'US', exch: 'NYSE', status: 'ready', ltp: 2500, tech: { sl: 2300 } }]);
          store.saveState(p6Sub, { customSLs: { HAL: 4200 } });
          const usWatchAlId = store.createAlert(p6Sub, { sym: 'HAL', market: 'US', kind: 'sl_hit', threshold: null, note: 'Watched US HAL' });
          const evSoldLeak = evaluateUserAlerts(p6Sub);
          assert.ok(!evSoldLeak.newlyTriggered.some((a) => a.id === usWatchAlId), 'Sold IN:HAL bare customSLs=4200 must NOT false-trigger watched US:HAL (ltp=2500, tech.sl=2300)');
          store.saveState(p6Sub, { customSLs: { HAL: 4200, 'HAL.US': 2600 } });
          const evTaggedHit = evaluateUserAlerts(p6Sub);
          assert.ok(evTaggedHit.newlyTriggered.some((a) => a.id === usWatchAlId), 'Explicit watchlist customSLs["HAL.US"]=2600 must trigger sl_hit when ltp=2500');

          // 24. buildUserPatternsMap skips ambiguous untagged bare chart when dual-watchlist has neither HAL.IN nor HAL.US
          if (detectChartPatterns(wSer).length > 0) {
            db.prepare('DELETE FROM holdings WHERE sub = ?').run(p6Sub);
            db.prepare('DELETE FROM user_charts WHERE sub = ?').run(p6Sub);
            store.saveWatchlist(p6Sub, [
              { sym: 'HAL', market: 'IN', exch: 'NSE', status: 'ready', ltp: 4200 },
              { sym: 'HAL', market: 'US', exch: 'NYSE', status: 'ready', ltp: 2600 },
            ]);
            db.prepare("INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES (?, 'HAL', '', ?)").run(p6Sub, JSON.stringify(wSer));
            const pmAmb = buildUserPatternsMap(p6Sub);
            assert.equal(pmAmb['IN:HAL'], undefined, 'Ambiguous untagged dual-watchlist bare chart must NOT guess IN:HAL');
            assert.equal(pmAmb['US:HAL'], undefined, 'Ambiguous untagged dual-watchlist bare chart must NOT guess US:HAL');
            assert.equal(pmAmb.HAL, undefined, 'Ambiguous untagged dual-watchlist bare chart must NOT populate bare HAL');
          }
        } finally {
          store.deleteUserAccount(p6Sub);
        }
      } finally {
        store.deleteUserAccount(p4ChSub);
      }
    } finally {
      store.deleteUserAccount(p1Sub);
    }
  });

  it('persists intraday 5m trade book entries per user and automatically deletes prior-day signals at 08:30 IST next morning', () => {
    const day1Late = new Date('2026-12-23T16:00:00Z'); // 21:30 IST Dec 23
    const day2Before = new Date('2026-12-24T02:59:00Z'); // 08:29 IST Dec 24
    const day2Morning = new Date('2026-12-24T03:00:00Z'); // 08:30 IST Dec 24

    store.clearIntradayTradeBook(TEST_SUB, { recordWatermark: false });
    store.clearIntradayTradeBook(OTHER_SUB, { recordWatermark: false });

    const sync1 = store.syncIntradayTradeBookForUser(
      TEST_SUB,
      [
        {
          tradeDate: '2026-12-23',
          symbol: 'RELIANCE',
          strategyId: 'vwap_ema',
          strategyName: 'VWAP + EMA(9/21) Momentum',
          signal: 'BUY',
          isReversal: false,
          candleTs: 1798000500,
          candleTimeIst: '10:05',
          price: 1230,
          stopLoss: 1222,
          target: 1244,
          reason: 'EMA9 crossed above EMA21 above VWAP',
          status: 'REVERSED',
          exitPrice: 1236,
          exitTs: 1798004100,
          exitTimeIst: '11:05',
          pnlPct: 0.49,
        },
        {
          tradeDate: '2026-12-23',
          symbol: 'RELIANCE',
          strategyId: 'vwap_ema',
          strategyName: 'VWAP + EMA(9/21) Momentum',
          signal: 'SELL',
          isReversal: true,
          candleTs: 1798004100,
          candleTimeIst: '11:05',
          price: 1236,
          stopLoss: 1244,
          target: 1222,
          reason: 'Reversal · Broke below Session VWAP',
          status: 'OPEN',
          exitPrice: 1232,
          exitTs: 1798007700,
          exitTimeIst: '12:05',
          pnlPct: 0.32,
        },
      ],
      { nowDate: day1Late }
    );
    assert.equal(sync1.insertedOrUpdated, 2);

    // User isolation: OTHER_SUB sees 0 rows
    assert.equal(store.listIntradayTradeBook(OTHER_SUB, { nowDate: day1Late }).items.length, 0);
    // TEST_SUB sees both rows before 08:30 IST next morning
    const beforePurge = store.listIntradayTradeBook(TEST_SUB, { nowDate: day2Before });
    assert.equal(beforePurge.items.length, 2);
    assert.equal(beforePurge.items[0].signal, 'SELL');
    assert.equal(beforePurge.items[0].isReversal, true);

    // At 08:30 IST next morning, prior-day rows are automatically deleted
    const afterPurge = store.listIntradayTradeBook(TEST_SUB, { nowDate: day2Morning });
    assert.equal(afterPurge.items.length, 0, 'Prior-day trade book rows must be deleted at 08:30 IST next morning');
    assert.ok(afterPurge.purgedCount >= 2);

    // Attempting to re-sync expired Dec 23 rows after 08:30 IST Dec 24 is ignored
    const expiredSync = store.syncIntradayTradeBookForUser(
      TEST_SUB,
      [{ tradeDate: '2026-12-23', symbol: 'TCS', strategyId: 'orb_15m', strategyName: 'ORB', signal: 'BUY', candleTs: 1798000500, candleTimeIst: '10:05', price: 3500 }],
      { nowDate: day2Morning }
    );
    assert.equal(expiredSync.insertedOrUpdated, 0);

    // Insert a fresh Dec 24 row so deleteUserAccount cascade test verifies cleanup
    store.syncIntradayTradeBookForUser(
      TEST_SUB,
      [{ tradeDate: '2026-12-24', symbol: 'TCS', strategyId: 'orb_15m', strategyName: 'ORB', signal: 'BUY', candleTs: 1798086900, candleTimeIst: '10:05', price: 3510 }],
      { nowDate: day2Morning }
    );
    assert.equal(store.listIntradayTradeBook(TEST_SUB, { nowDate: day2Morning }).items.length, 1);

    // E2E Audit regressions:
    // 1. Forming-candle repaint updates entry price cleanly & removes flipped opposite signal at same forming ts
    const formingScope = new Map([['TCS:orb_15m:2026-12-24', { tradeDate: '2026-12-24', symbol: 'TCS', strategyId: 'orb_15m', minFormingTs: 1798086900 }]]);
    store.syncIntradayTradeBookForUser(
      TEST_SUB,
      [{ tradeDate: '2026-12-24', symbol: 'TCS', strategyId: 'orb_15m', strategyName: 'ORB', signal: 'SELL', candleTs: 1798086900, candleTimeIst: '10:05', price: 3495, stopLoss: 3515, target: 3460 }],
      { nowDate: day2Morning, formingCutoffs: formingScope }
    );
    const afterRepaint = store.listIntradayTradeBook(TEST_SUB, { nowDate: day2Morning, symbol: 'TCS' }).items;
    assert.equal(afterRepaint.length, 1, 'Flipped forming bar must replace prior BUY with SELL instead of leaving both OPEN');
    assert.equal(afterRepaint[0].signal, 'SELL');
    assert.equal(afterRepaint[0].price, 3495);

    // 2. Manual Clear Book sets watermark so subsequent regular syncs do NOT resurrect cleared signals,
    // while newer future signals (candleTs > watermark) or ignoreClearedWatermark=true still record cleanly
    const clearedCnt = store.clearIntradayTradeBook(TEST_SUB, { recordWatermark: true, nowDate: day2Morning });
    assert.equal(clearedCnt, 1);
    const resurrAttempt = store.syncIntradayTradeBookForUser(
      TEST_SUB,
      [{ tradeDate: '2026-12-24', symbol: 'TCS', strategyId: 'orb_15m', strategyName: 'ORB', signal: 'SELL', candleTs: 1798086900, candleTimeIst: '10:05', price: 3495 }],
      { nowDate: day2Morning }
    );
    assert.equal(resurrAttempt.insertedOrUpdated, 0, 'Cleared signals must NOT resurrect on subsequent syncs');
    const explicitRescan = store.syncIntradayTradeBookForUser(
      TEST_SUB,
      [
        { tradeDate: '2026-12-24', symbol: 'TCS', strategyId: 'orb_15m', strategyName: 'ORB', signal: 'SELL', candleTs: 1798086900, candleTimeIst: '10:05', price: 3495, status: 'TARGET', exitPrice: 3440, pnlPct: 1.57 },
        { tradeDate: '2026-12-24', symbol: 'INFY', strategyId: 'alpha_consensus', strategyName: 'Alpha Consensus', signal: 'BUY', candleTs: 1798087200, candleTimeIst: '10:10', price: 1800, status: 'TRAIL', exitPrice: 1814, pnlPct: 0.78 },
        { tradeDate: '2026-12-24', symbol: 'SBIN', strategyId: 'gap_fill_reversion', strategyName: 'Gap-Fill', signal: 'SELL', candleTs: 1798087500, candleTimeIst: '10:15', price: 820, status: 'STOP', exitPrice: 829, pnlPct: -1.10 },
      ],
      { nowDate: day2Morning, ignoreClearedWatermark: true }
    );
    assert.equal(explicitRescan.insertedOrUpdated, 3, 'Explicit Scan All (ignoreClearedWatermark) must re-populate trade book including TARGET/TRAIL/STOP');
    assert.equal(store.listIntradayTradeBook(TEST_SUB, { nowDate: day2Morning, status: 'TARGET' }).items.length, 1);
    assert.equal(store.listIntradayTradeBook(TEST_SUB, { nowDate: day2Morning, status: 'TRAIL', strategyId: 'alpha_consensus' }).items.length, 1);
    assert.equal(store.listIntradayTradeBook(TEST_SUB, { nowDate: day2Morning, status: 'STOP', strategyId: 'gap_fill_reversion' }).items.length, 1);
  });

  it('retains prior session 5m candles across incremental pulls while enforcing the 15-day rolling cap and aggregates live Kite WS ticks into exact 5m buckets', async () => {
    const sym = 'EVALTEST5M';
    // Push 15 initial distinct IST days (Dec 01..Dec 15)
    const baseSec = Math.floor(Date.parse('2026-12-01T09:15:00+05:30') / 1000);
    const first14 = Array.from({ length: 14 }, (_, d) => ({
      ts: baseSec + d * 86400,
      o: 100 + d,
      h: 102 + d,
      l: 99 + d,
      c: 101 + d,
      v: 1000 + d * 10,
    }));
    store.upsertIntradayCandlesBatch([{ sym, name: 'Eval Test 5m', sector: 'IT', candles: first14 }], { stampPullMeta: false });

    // Incremental pull returning ONLY Day 15 must preserve Days 1..14
    store.upsertIntradayCandlesBatch([
      { sym, name: 'Eval Test 5m', sector: 'IT', candles: [{ ts: baseSec + 14 * 86400, o: 114, h: 116, l: 113, c: 115, v: 1200 }] },
    ], { stampPullMeta: false });
    const after15 = store.getIntradayCandleRow(sym);
    assert.equal(after15.days.length, 15);
    assert.equal(after15.days[0], '2026-12-01');
    assert.equal(after15.days[14], '2026-12-15');
    assert.equal(after15.candleCount, 15);
    assert.equal(after15.prevClose, 114, 'prevClose should fall back to previous session last bar when omitted');

    // Day 16 pull must drop oldest day (Dec 01) and retain exactly 15 days (Dec 02..Dec 16)
    store.upsertIntradayCandlesBatch([
      { sym, name: 'Eval Test 5m', sector: 'IT', candles: [{ ts: baseSec + 15 * 86400, o: 115, h: 118, l: 114, c: 117, v: 1300 }] },
    ], { stampPullMeta: false });
    const after16 = store.getIntradayCandleRow(sym);
    assert.equal(after16.days.length, 15);
    assert.equal(after16.days[0], '2026-12-02');
    assert.equal(after16.days[14], '2026-12-16');
    assert.equal(after16.candleCount, 15);

    // Realtime Kite WebSocket 5m aggregator: in-place forming bar, incremental volume delta, 15:30 fold, rollover & flush
    const { ingestKiteTickBatch, flushIntradayWsBarsNow, resetIntradayWsEngine } = await import('../server/utils/intradayWsEngine.mjs');
    resetIntradayWsEngine();
    const allow = new Set([sym]);
    const t1 = Math.floor(Date.parse('2026-12-16T09:16:10+05:30') / 1000);
    const t2 = Math.floor(Date.parse('2026-12-16T09:18:45+05:30') / 1000);
    const t3 = Math.floor(Date.parse('2026-12-16T09:20:05+05:30') / 1000);
    const tick1 = { sym, ltp: 119.5, volume: 50000, exchangeTs: t1, close: 115 };
    const r1 = ingestKiteTickBatch([tick1], { allowedNiftySyms: allow, persist: false });
    assert.equal(r1.updated, 1);
    assert.equal(tick1.bar.istTime, '09:15', '09:16:10 tick must fold into 09:15 bucket');
    assert.equal(tick1.bar.h, 119.5);
    assert.equal(tick1.bar.v, 1300, 'First WS tick mid-session must anchor cumulative vol without spiking bar volume');

    const tick2 = { sym, ltp: 113.2, volume: 51250, exchangeTs: t2, close: 115 };
    ingestKiteTickBatch([tick2], { allowedNiftySyms: allow, persist: false });
    assert.equal(tick2.bar.istTime, '09:15');
    assert.equal(tick2.bar.l, 113.2);
    assert.equal(tick2.bar.v, 2550, 'Subsequent WS tick must add exact incremental volume delta (1250)');

    const tick3 = { sym, ltp: 121.0, volume: 52000, exchangeTs: t3, close: 115 };
    const r3 = ingestKiteTickBatch([tick3], { allowedNiftySyms: allow, persist: false });
    assert.equal(r3.rolledOver, true, '09:20:05 tick must roll over to fresh 09:20 5m bar');
    assert.equal(tick3.bar.istTime, '09:20');
    assert.equal(tick3.bar.o, 121.0);
    assert.equal(tick3.bar.v, 750);

    flushIntradayWsBarsNow();
    const persistedAfterWs = store.getIntradayCandleRow(sym);
    assert.equal(persistedAfterWs.candles[persistedAfterWs.candles.length - 1].istTime, '09:20');
    assert.equal(persistedAfterWs.ltp, 121.0);
    resetIntradayWsEngine();
    db.prepare('DELETE FROM intraday_candles WHERE sym = ?').run(sym);
  });

  it('cascades deleteUserAccount cleanly across user tables', async () => {
    const { getSessionUser, issueSessionCookie } = await import('../server/security.mjs');
    const preDelCookie = issueSessionCookie(TEST_SUB, false).split(';')[0];
    store.deleteUserAccount(TEST_SUB);
    for (const tbl of ['users', 'closed_trades', 'cashflows', 'conviction_checklists', 'financial_goals', 'sips', 'family_members', 'news_items', 'insider_deals', 'notification_channels', 'shared_snapshots', 'user_alerts', 'tax_lots', 'saved_views', 'rebalance_targets', 'trailing_stops', 'user_schedules', 'paper_portfolios', 'paper_trades', 'filing_notes', 'intraday_trade_book']) {
      const n = db.prepare(`SELECT count(*) AS n FROM ${tbl} WHERE sub = ?`).get(TEST_SUB).n;
      assert.equal(n, 0, `Expected 0 rows in ${tbl} after deleteUserAccount`);
    }
    // Even if account sub is later re-created, cookie issued prior to deletion remains permanently revoked
    store.ensureUser(TEST_SUB, { email: 'recreated@example.com', name: 'Recreated' });
    assert.equal(getSessionUser({ headers: { cookie: preDelCookie } }), null, 'Pre-deletion session cookie must remain revoked after account re-creation');
    store.deleteUserAccount(TEST_SUB);
    db.prepare('DELETE FROM meta WHERE key = ?').run(`session_revoked_at:${TEST_SUB}`);
  });
});

describe('Consolidated Security Audit backend & DB regressions (H1, H3, H4, M1-M4, M6-M8, M11-M12, M14-M15, L2, L4-L6, L11)', () => {
  const SEC_SUB = `eval_sec_${crypto.randomBytes(6).toString('hex')}`;
  const SEC_OTHER = `eval_sec_other_${crypto.randomBytes(6).toString('hex')}`;

  after(() => {
    store.deleteUserAccount(SEC_SUB);
    store.deleteUserAccount(SEC_OTHER);
    db.prepare('DELETE FROM meta WHERE key = ?').run(`session_revoked_at:${SEC_SUB}`);
    db.prepare('DELETE FROM meta WHERE key = ?').run(`session_revoked_at:${SEC_OTHER}`);
  });

  const invokeRoute = async (handler, method, rawUrl, bodyObj = null, { sub = SEC_SUB, isAdmin = false, headers = {}, remoteAddress = '127.0.0.1', origin = 'http://127.0.0.1:5179', secure = false } = {}) => {
    const rawStr = bodyObj != null ? (typeof bodyObj === 'string' ? bodyObj : JSON.stringify(bodyObj)) : '';
    const req = Readable.from(rawStr ? [Buffer.from(rawStr)] : []);
    req.method = method;
    req.headers = { 'content-type': 'application/json', ...headers };
    req.socket = { remoteAddress };
    const res = {
      statusCode: 200,
      headers: {},
      body: '',
      setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
      end(s = '') { this.body = String(s || ''); },
    };
    const session = {
      sub,
      profile: store.readUserProfile(sub) || { email: 'sec@example.com' },
      isAdminFlag: isAdmin,
      pwv: '',
      iat: Date.now(),
    };
    await handler(req, res, new URL(`http://127.0.0.1:5179${rawUrl}`), { sub, session, origin, secure });
    let json = null;
    try { json = res.body ? JSON.parse(res.body) : null; } catch {}
    return { status: res.statusCode, headers: res.headers, body: res.body, json };
  };

  it('H1 & M2: getSessionUser rejects admin_local cookies on wrong pwv, rotation, or disabled login; adminPwVersion uses HMAC-SHA256', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const { execFileSync } = await import('node:child_process');
    const ROOT = path.resolve(import.meta.dirname, '..');
    const td = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-h1-'));
    const tmpDb = path.join(td, 'h1.db');
    const fixedSecret = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';
    try {
      // 1. Admin enabled: verify HMAC-SHA256 pwv, valid cookie accepted, wrong pwv / missing isAdmin / non-admin isAdmin rejected
      const step1 = execFileSync(process.execPath, ['--input-type=module', '-e', `
        import assert from 'node:assert/strict';
        import crypto from 'node:crypto';
        import * as store from './db.mjs';
        import { adminPwVersion, getSessionUser, issueSessionCookie } from './server/security.mjs';
        store.ensureUser('admin_local', { provider: 'admin', email: 'secadmin', name: 'Admin' });
        store.ensureUser('regular_u1', { provider: 'google', email: 'u1@example.com', name: 'U1' });
        const pwv = adminPwVersion();
        const expectedHmac = crypto.createHmac('sha256', process.env.SESSION_SECRET).update('secadmin:OldPass#1234', 'utf8').digest('hex').slice(0, 16);
        const rawSha = crypto.createHash('sha256').update('secadmin:OldPass#1234', 'utf8').digest('hex').slice(0, 16);
        assert.equal(pwv, expectedHmac, 'M2: adminPwVersion must use HMAC-SHA256 keyed with SESSION_SECRET');
        assert.notEqual(pwv, rawSha, 'M2: adminPwVersion must not be unsalted SHA-256');
        const goodCookie = issueSessionCookie('admin_local', false, { isAdmin: true, pwv }).split(';')[0];
        assert.equal(getSessionUser({ headers: { cookie: goodCookie } })?.sub, 'admin_local');
        const badPwvCookie = issueSessionCookie('admin_local', false, { isAdmin: true, pwv: '0000000000000000' }).split(';')[0];
        assert.equal(getSessionUser({ headers: { cookie: badPwvCookie } }), null, 'H1: wrong pwv must be rejected by getSessionUser');
        const noFlagCookie = issueSessionCookie('admin_local', false, { isAdmin: false, pwv }).split(';')[0];
        assert.equal(getSessionUser({ headers: { cookie: noFlagCookie } }), null, 'H1: admin_local without isAdmin flag must be rejected');
        const spoofAdminCookie = issueSessionCookie('regular_u1', false, { isAdmin: true, pwv }).split(';')[0];
        assert.equal(getSessionUser({ headers: { cookie: spoofAdminCookie } }), null, 'H1: non-admin_local with isAdmin=true must be rejected');
        process.stdout.write(goodCookie);
      `], {
        cwd: ROOT,
        encoding: 'utf8',
        env: { ...process.env, MERIDIAN_DB: tmpDb, SESSION_SECRET: fixedSecret, ADMIN_USERNAME: 'secadmin', ADMIN_PASSWORD: 'OldPass#1234', ADMIN_PASSWORD_HASH: '' },
      }).trim();
      assert.ok(step1.startsWith('kitedesk_session='));

      // 2. Password rotated: previously valid admin_local cookie must now be rejected by getSessionUser()
      execFileSync(process.execPath, ['--input-type=module', '-e', `
        import assert from 'node:assert/strict';
        import { getSessionUser } from './server/security.mjs';
        assert.equal(getSessionUser({ headers: { cookie: process.env.TEST_COOKIE } }), null, 'H1: rotated admin password must invalidate prior admin_local cookie');
      `], {
        cwd: ROOT,
        encoding: 'utf8',
        env: { ...process.env, MERIDIAN_DB: tmpDb, SESSION_SECRET: fixedSecret, ADMIN_USERNAME: 'secadmin', ADMIN_PASSWORD: 'NewRotatedPass#5678', ADMIN_PASSWORD_HASH: '', TEST_COOKIE: step1 },
      });

      // 3. Admin password login disabled: previously valid admin_local cookie must be rejected and adminPwVersion() must be ''
      execFileSync(process.execPath, ['--input-type=module', '-e', `
        import assert from 'node:assert/strict';
        import { adminPwVersion, getSessionUser } from './server/security.mjs';
        assert.equal(adminPwVersion(), '');
        assert.equal(getSessionUser({ headers: { cookie: process.env.TEST_COOKIE } }), null, 'H1: disabled admin password login must invalidate admin_local cookie');
      `], {
        cwd: ROOT,
        encoding: 'utf8',
        env: { ...process.env, MERIDIAN_DB: tmpDb, SESSION_SECRET: fixedSecret, ADMIN_USERNAME: '', ADMIN_PASSWORD: '', ADMIN_PASSWORD_HASH: '', TEST_COOKIE: step1 },
      });
    } finally {
      fs.rmSync(td, { recursive: true, force: true });
    }
  });

  it('H4 & M15: makeTempJsonPath creates atomic 0o600 regular files inside private 0o700 data/tmp', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const { DATA_DIR } = await import('../server/config.mjs');
    const { makeTempJsonPath } = await import('../server/security.mjs');

    const created = makeTempJsonPath('eval-m15-sec');
    try {
      const expectedDir = path.join(DATA_DIR, 'tmp');
      assert.equal(path.dirname(created), expectedDir, 'Temp JSON must reside inside private DATA_DIR/tmp, not os.tmpdir()');
      assert.notEqual(path.dirname(created), os.tmpdir());
      const base = path.basename(created);
      assert.match(base, /^eval-m15-sec-[0-9a-f]{32}\.json$/, 'Temp filename must use 128-bit (32 hex) randomness');
      const dirMode = fs.statSync(expectedDir).mode & 0o777;
      assert.equal(dirMode, 0o700, `Expected data/tmp mode 0o700, got 0o${dirMode.toString(8)}`);
      const st = fs.lstatSync(created);
      assert.equal(st.isFile() && !st.isSymbolicLink(), true, 'Temp path must be pre-created regular non-symlink file');
      assert.equal(st.mode & 0o777, 0o600, `Expected temp file mode 0o600, got 0o${(st.mode & 0o777).toString(8)}`);

      const uncreated = makeTempJsonPath('eval-m15-preview', { create: false });
      assert.equal(path.dirname(uncreated), expectedDir);
      assert.equal(fs.existsSync(uncreated), false, 'create:false preview path must not leave an orphan file on disk');
    } finally {
      try { fs.unlinkSync(created); } catch {}
    }
  });

  it('M1 & L11: db/market enforces IPO hostname allowlist, string-only strengths/risks, debounced pruning, and GET /api/ipos rate limit', async () => {
    store.ensureUser(SEC_SUB, { email: 'm1@example.com', name: 'M1 User' });
    const badId = `eval_ipo_bad_${crypto.randomBytes(4).toString('hex')}`;
    const goodId = `eval_ipo_ok_${crypto.randomBytes(4).toString('hex')}`;
    try {
      const ins = db.prepare(
        `INSERT INTO ipos (id, name, sym, market, status, strengths_json, risks_json, apply_url)
         VALUES (?, ?, ?, 'IN', 'open', ?, ?, ?)`
      );
      ins.run(badId, 'Phish IPO', 'PHISH', JSON.stringify(['Solid margin', { xss: 1 }, 42, null, '  ']), JSON.stringify(['High debt', ['nested'], false]), 'https://evil.example/apply');
      ins.run(goodId, 'Kite IPO', 'KITEIPO', JSON.stringify(['Clean balance sheet']), JSON.stringify(['Cyclical']), 'https://kite.zerodha.com/ipo/test');

      const data = store.getIpos();
      const badRow = data.items.find((x) => x.id === badId);
      const goodRow = data.items.find((x) => x.id === goodId);
      assert.ok(badRow && goodRow);
      assert.equal(badRow.applyUrl, null, 'M1: untrusted applyUrl host must be stripped to null');
      assert.deepEqual(badRow.strengths, ['Solid margin'], 'M1: non-string strengths must be filtered out');
      assert.deepEqual(badRow.risks, ['High debt'], 'M1: non-string risks must be filtered out');
      assert.equal(goodRow.applyUrl, 'https://kite.zerodha.com/ipo/test', 'M1: allowlisted kite.zerodha.com URL must be preserved');

      // L11: debounced pruneExpiredIpos skips repeat non-forced runs within interval
      store.pruneExpiredIpos(14, { force: true });
      const debounced = store.pruneExpiredIpos(14, { force: false });
      assert.equal(debounced.skipped, true, 'L11: non-forced pruneExpiredIpos must debounce repeat calls');

      // L11: GET /api/ipos enforces 60/min/sub rate limit
      const rlSub = `eval_ipo_rl_${crypto.randomBytes(4).toString('hex')}`;
      store.ensureUser(rlSub, { email: 'iporl@example.com', name: 'IPO RL' });
      try {
        for (let i = 0; i < 60; i += 1) {
          const r = await invokeRoute(handleMarketRoutes, 'GET', '/api/ipos', null, { sub: rlSub });
          assert.equal(r.status, 200);
        }
        const blocked = await invokeRoute(handleMarketRoutes, 'GET', '/api/ipos', null, { sub: rlSub });
        assert.equal(blocked.status, 429, 'L11: 61st GET /api/ipos within 1m must return 429');
      } finally {
        store.deleteUserAccount(rlSub);
      }
    } finally {
      db.prepare('DELETE FROM ipos WHERE id IN (?, ?)').run(badId, goodId);
    }
  });

  it('M3 & M4: logout always clears cookie without IP block, getClientIp respects opt-in TRUST_PROXY, and ensureUser clears email on empty string', async () => {
    const { handleAuthRoutes } = await import('../server/routes/authRoutes.mjs');
    const { getClientIp, issueSessionCookie } = await import('../server/security.mjs');

    // M3: getClientIp ignores spoofed X-Forwarded-For by default and honors trusted proxy only when TRUST_PROXY=1
    const origTrust = process.env.TRUST_PROXY;
    const origProxies = process.env.TRUSTED_PROXY_IPS;
    try {
      delete process.env.TRUST_PROXY;
      assert.equal(
        getClientIp({ socket: { remoteAddress: '127.0.0.1' }, headers: { 'x-forwarded-for': '203.0.113.5' } }),
        '127.0.0.1',
        'M3: X-Forwarded-For must be ignored when TRUST_PROXY is off'
      );
      process.env.TRUST_PROXY = '1';
      process.env.TRUSTED_PROXY_IPS = '127.0.0.1,::1';
      assert.equal(
        getClientIp({ socket: { remoteAddress: '::ffff:127.0.0.1' }, headers: { 'x-forwarded-for': '198.51.100.1, 203.0.113.9' } }),
        '203.0.113.9',
        'M3: TRUST_PROXY=1 from trusted loopback proxy must resolve rightmost untrusted hop'
      );
      assert.equal(
        getClientIp({ socket: { remoteAddress: '198.51.100.77' }, headers: { 'x-forwarded-for': '203.0.113.9' } }),
        '198.51.100.77',
        'M3: TRUST_PROXY=1 must ignore XFF from untrusted remoteAddress'
      );
    } finally {
      if (origTrust === undefined) delete process.env.TRUST_PROXY;
      else process.env.TRUST_PROXY = origTrust;
      if (origProxies === undefined) delete process.env.TRUSTED_PROXY_IPS;
      else process.env.TRUSTED_PROXY_IPS = origProxies;
    }

    // M3: POST /api/auth/logout never IP-blocks unauthenticated cookie clearing (>35 calls all return 200 with Max-Age=0)
    for (let i = 0; i < 35; i += 1) {
      const lo = await invokeRoute(handleAuthRoutes, 'POST', '/api/auth/logout', {}, { remoteAddress: '127.0.0.1' });
      assert.equal(lo.status, 200);
      assert.ok(String(lo.headers['set-cookie'] || '').includes('Max-Age=0'), 'Logout must clear session cookie with Max-Age=0');
    }

    // M3: authenticated logout revokes server sessions and emits Max-Age=0 (unauthenticated logout never IP-throttled)
    store.ensureUser(SEC_SUB, { email: 'admin-revoked@example.com', name: 'Sec User' });
    const authedCookie = issueSessionCookie(SEC_SUB, false).split(';')[0];
    const authedLo = await invokeRoute(handleAuthRoutes, 'POST', '/api/auth/logout', {}, { headers: { cookie: authedCookie } });
    assert.equal(authedLo.status, 200);
    assert.ok(String(authedLo.headers['set-cookie'] || '').includes('Max-Age=0'));

    // M4: ensureUser clears stored email on authoritative empty string, preserves only when email key is omitted
    store.ensureUser(SEC_SUB, { provider: 'github', email: 'boss@example.com', name: 'Boss' });
    assert.equal(store.readUserProfile(SEC_SUB).email, 'boss@example.com');
    store.ensureUser(SEC_SUB, { provider: 'github', name: 'Boss Renamed' });
    assert.equal(store.readUserProfile(SEC_SUB).email, 'boss@example.com', 'Omitting email key must preserve existing email');
    store.ensureUser(SEC_SUB, { provider: 'github', email: '', name: 'Boss' });
    assert.equal(store.readUserProfile(SEC_SUB).email, '', 'M4: authoritative empty email must clear stale stored email');
  });

  it('H3, M6, L4 & L5: watchlist blocks unverified status=ready, handles malformed fields, preserves patternsCache on no-op, throttles /api/patterns cache misses, and bounds saveState queue', async () => {
    const { handleWatchlistRoutes } = await import('../server/routes/watchlist.mjs');
    const { patternsCache } = await import('../server/security.mjs');
    store.ensureUser(SEC_SUB, { email: 'wl@example.com', name: 'WL User' });

    // H3 & L4: PUT /api/watchlist as non-admin downgrades client status='ready' on unverified ticker & survives boolean/object status/addedAt
    const put1 = await invokeRoute(handleWatchlistRoutes, 'PUT', '/api/watchlist', {
      items: [
        { sym: 'FAKEIND', exch: 'NSE', market: 'IN', status: 'ready', fetchedAt: '2026-12-23T00:00:00Z', addedAt: { bad: 1 }, name: { bad: true } },
        { sym: 'BOOLST', exch: 'NSE', market: 'IN', status: true, addedAt: 12345 },
      ],
    }, { sub: SEC_SUB, isAdmin: false });
    assert.equal(put1.status, 200, 'L4: malformed watchlist status/addedAt must not throw 500');
    const fakeItem = put1.json.items.find((x) => x.sym === 'FAKEIND');
    const boolItem = put1.json.items.find((x) => x.sym === 'BOOLST');
    assert.equal(fakeItem?.status, 'pending_fetch', 'H3: unverified new ticker cannot claim status=ready via non-admin PUT /api/watchlist');
    assert.equal(fakeItem?.fetchedAt, null);
    assert.equal(boolItem?.status, 'pending_fetch');
    assert.equal(typeof boolItem?.addedAt, 'string');

    // Verify existing DB-verified status='ready' item IS preserved on subsequent PUT
    db.prepare("UPDATE watchlist_items SET status = 'ready' WHERE sub = ? AND sym = 'FAKEIND'").run(SEC_SUB);
    patternsCache.set(SEC_SUB, { ts: Date.now(), data: { sentinel: true } });
    // L5: no-op membership PUT (same symbols/markets) must NOT evict patternsCache
    const put2 = await invokeRoute(handleWatchlistRoutes, 'PUT', '/api/watchlist', {
      items: [
        { sym: 'FAKEIND', exch: 'NSE', market: 'IN', status: 'ready', note: 'updated note' },
        { sym: 'BOOLST', exch: 'NSE', market: 'IN', status: 'pending_fetch' },
      ],
    }, { sub: SEC_SUB, isAdmin: false });
    assert.equal(put2.status, 200);
    assert.equal(put2.json.items.find((x) => x.sym === 'FAKEIND')?.status, 'ready', 'Verified ready status in DB must remain ready');
    assert.ok(patternsCache.has(SEC_SUB), 'L5: no-op watchlist edit without symbol/market change must not evict patternsCache');

    // Changing watchlist symbol membership DOES evict patternsCache
    const put3 = await invokeRoute(handleWatchlistRoutes, 'PUT', '/api/watchlist', {
      items: [{ sym: 'FAKEIND', exch: 'NSE', market: 'IN', status: 'ready' }],
    }, { sub: SEC_SUB, isAdmin: false });
    assert.equal(put3.status, 200);
    assert.equal(patternsCache.has(SEC_SUB), false, 'L5: watchlist membership change must evict patternsCache');

    // L5: GET /api/patterns enforces pat:${sub} 10/min rate limit on every cache-miss recompute even without ?refresh=1
    const patSub = `eval_pat_${crypto.randomBytes(4).toString('hex')}`;
    store.ensureUser(patSub, { email: 'pat@example.com', name: 'Pat RL' });
    try {
      for (let i = 0; i < 10; i += 1) {
        patternsCache.delete(patSub);
        const pr = await invokeRoute(handlePortfolioRoutes, 'GET', '/api/patterns', null, { sub: patSub });
        assert.equal(pr.status, 200);
      }
      patternsCache.delete(patSub);
      const prBlocked = await invokeRoute(handlePortfolioRoutes, 'GET', '/api/patterns', null, { sub: patSub });
      assert.equal(prBlocked.status, 429, 'L5: 11th cache-miss GET /api/patterns without ?refresh=1 must return 429');
    } finally {
      patternsCache.delete(patSub);
      store.deleteUserAccount(patSub);
    }

    // M6: saveState cleanQueue schema validation, control-char stripping, and 256 KB total cap
    const hugeQueue = [
      { id: 'q1', sym: 'TCS', exch: 'NSE', action: 'Buy\r\nEvil', qty: 5, triggerPrice: 3500, status: 'queued', note: 'Line1\nLine2\x00', __proto__: { polluted: 1 } },
      { id: 'q_bad', sym: 'BAD SYM!', exch: 'NSE', action: 'Buy', qty: 1, status: 'queued' },
      ...Array.from({ length: 180 }, (_, i) => ({
        id: `q_big_${i}`,
        sym: `S${i}`,
        exch: 'NSE',
        action: 'Buy',
        qty: 1,
        status: 'queued',
        note: 'A'.repeat(2000),
      })),
    ];
    const savedSt = store.saveState(SEC_SUB, { queue: hugeQueue });
    assert.ok(savedSt.queue.length > 0 && savedSt.queue.every((q) => q.sym !== 'BAD SYM!'), 'M6: invalid queue symbols must be rejected');
    assert.ok(!/[\r\n\x00]/.test(savedSt.queue[0].action) && !/[\r\n\x00]/.test(savedSt.queue[0].note), 'M6: CR/LF/control chars must be stripped from queue fields');
    assert.ok(Buffer.byteLength(JSON.stringify(savedSt.queue), 'utf8') <= 256 * 1024, 'M6: serialized queue_json must stay <= 256 KB');
    assert.equal(({}).polluted, undefined);
  });

  it('M7, M8 & M11: alert dedup/skip-triggered/chart-free quotes, stripUnsafeKeys depth truncation & safe JSON parsing, and bounded portfolio_snapshots', async () => {
    const { checkRowCap, stripUnsafeKeys } = await import('../db/helpers.mjs');
    store.ensureUser(SEC_SUB, { email: 'm7811@example.com', name: 'M7811' });

    // M8: stripUnsafeKeys returns null past maxDepth, strips unsafe keys, and throws on circular refs
    const deep = { a: { b: { c: { __proto__: { evil: 1 }, secret: 'keep?' } } } };
    const stripped = stripUnsafeKeys(deep, 0, { maxDepth: 2 });
    assert.equal(stripped.a.b.c, null, 'M8: object nested beyond maxDepth must return null instead of raw unstripped subtree');
    const circ = { ok: 1 };
    circ.self = circ;
    assert.throws(() => stripUnsafeKeys(circ), TypeError, 'M8: circular references must throw TypeError');

    // M8: listSavedViews & getRebalanceTargets sanitize raw DB JSON safely
    const svId = `sv_eval_${crypto.randomBytes(4).toString('hex')}`;
    db.prepare("INSERT INTO saved_views (id, sub, kind, name, config_json, created_at) VALUES (?, ?, 'screen', 'ProtoTest', ?, ?)").run(
      svId, SEC_SUB, '{"__proto__":{"pollutedSv":true},"nested":{"a":{"b":{"c":{"d":{"e":{"f":{"g":{"h":{"i":{"deep":1}}}}}}}}}}}', new Date().toISOString()
    );
    const views = store.listSavedViews(SEC_SUB);
    const sv = views.find((v) => v.id === svId);
    assert.ok(sv && !Object.hasOwn(sv.config, '__proto__'));
    assert.equal(({}).pollutedSv, undefined);
    db.prepare('INSERT OR REPLACE INTO rebalance_targets (sub, targets_json, updated_at) VALUES (?, ?, ?)').run(
      SEC_SUB, '{"inPct":75,"__proto__":{"pollutedRt":true},"sectors":{"__proto__":50,"IT":30,"Neg":-10,"Huge":999}}', new Date().toISOString()
    );
    const rt = store.getRebalanceTargets(SEC_SUB);
    assert.equal(rt.inPct, 75);
    assert.deepEqual(rt.sectors, { IT: 30 }, 'M8: getRebalanceTargets must sanitize sectors and drop unsafe/out-of-range keys');
    assert.equal(({}).pollutedRt, undefined);

    // M7: createAlert deduplicates identical active alerts; evaluateUserAlerts skips triggered alerts; getIndexQuoteBySym is chart-free
    const al1 = store.createAlert(SEC_SUB, { sym: 'TCS', market: 'IN', kind: 'price_above', threshold: 100 });
    const al2 = store.createAlert(SEC_SUB, { sym: 'TCS', market: 'IN', kind: 'price_above', threshold: 100 });
    assert.equal(al2, al1, 'M7: identical active alert must deduplicate and return existing id');
    const preTrigAt = '2026-12-20T00:00:00.000Z';
    store.updateAlertTrigger(SEC_SUB, al1, preTrigAt, 3500);
    const ev = evaluateUserAlerts(SEC_SUB);
    assert.equal(ev.newlyTriggered.some((a) => a.id === al1), false, 'M7: already-triggered alert must be skipped');
    const n50 = store.getIndexStocks('NIFTY50');
    if (n50.length > 0) {
      const qOnly = store.getIndexQuoteBySym(n50[0].sym);
      assert.ok(qOnly && qOnly.sym === n50[0].sym && !('series' in qOnly), 'M7: getIndexQuoteBySym must omit chart series');
    }

    // M11: portfolio_snapshots capped in ROW_CAP_TABLES, date-bounded <= today, and cleanly replaced on backup restore
    const today = store.getIstDay();
    const clampedFuture = store.upsertPortfolioSnapshot(SEC_SUB, { day: '9999-12-31', invested: 100, current: 110 });
    assert.equal(clampedFuture, today, 'M11: future snapshot day must clamp to today IST');
    const clampedOld = store.upsertPortfolioSnapshot(SEC_SUB, { day: '1980-01-01', invested: 100, current: 110 });
    assert.equal(clampedOld, '2000-01-01', 'M11: pre-2000 snapshot day must clamp to 2000-01-01');
    assert.ok(checkRowCap('portfolio_snapshots', SEC_SUB, 2, 'portfolio snapshots')?.error, 'M11: portfolio_snapshots must be enforced by checkRowCap');
    // Direct future row injected into SQLite must still be filtered out by getPortfolioSnapshots (day <= today)
    db.prepare('INSERT OR REPLACE INTO portfolio_snapshots (sub, day, invested, current) VALUES (?, ?, 1, 2)').run(SEC_SUB, '2099-01-01');
    const snaps = store.getPortfolioSnapshots(SEC_SUB, 365);
    assert.ok(snaps.every((s) => s.day <= today), 'M11: getPortfolioSnapshots must exclude future dates');
    // Backup restore deletes prior portfolio_snapshots before restoring
    store.restoreUserBackupData(SEC_SUB, {
      version: 1,
      snapshots: [{ day: today, invested: 500, current: 600, pnl: 100 }],
    });
    const afterRestoreCount = db.prepare('SELECT count(*) AS n FROM portfolio_snapshots WHERE sub = ?').get(SEC_SUB).n;
    assert.equal(afterRestoreCount, 1, 'M11: backup restore must delete prior portfolio_snapshots before inserting restored rows');
  });

  it('M12, M14, L2 & L6: separate CHANNEL_ENCRYPTION_KEY + enc:v1->v2 upgrade, unified wchs bucket, scoped onlySub FX revaluation, and broker disconnect allowlist', async () => {
    const { CHANNEL_ENCRYPTION_KEY, SESSION_SECRET } = await import('../server/config.mjs');
    const {
      decryptChannelSecret,
      deliverNotificationText,
      encryptChannelSecret,
      migrateUserChannelSecrets,
      upgradeChannelSecretIfLegacy,
    } = await import('../server/utils/channelDelivery.mjs');

    // M12: CHANNEL_ENCRYPTION_KEY separation & enc:v2 AAD binding + enc:v1 -> enc:v2 auto-upgrade
    assert.ok(typeof CHANNEL_ENCRYPTION_KEY === 'string' && CHANNEL_ENCRYPTION_KEY.length >= 32, 'M12: CHANNEL_ENCRYPTION_KEY must be >= 32 chars');
    assert.notEqual(CHANNEL_ENCRYPTION_KEY, SESSION_SECRET, 'M12: CHANNEL_ENCRYPTION_KEY must be distinct from SESSION_SECRET');
    const encV2 = encryptChannelSecret('super-secret-token', `${SEC_SUB}:telegramBotToken`);
    assert.ok(encV2.startsWith('enc:v2:'));
    assert.equal(decryptChannelSecret(encV2, `${SEC_SUB}:telegramBotToken`), 'super-secret-token');
    assert.equal(decryptChannelSecret(encV2, `${SEC_OTHER}:telegramBotToken`), '', 'M12: wrong AAD context must fail decryption');

    // Construct a legacy enc:v1 ciphertext using SESSION_SECRET and verify decryption + auto-upgrade to enc:v2
    const legacyV1Key = crypto.createHash('sha256').update(`meridian-channel-secret:${SESSION_SECRET}`).digest();
    const iv = crypto.randomBytes(12);
    const ciph = crypto.createCipheriv('aes-256-gcm', legacyV1Key, iv, { authTagLength: 16 });
    const ct = Buffer.concat([ciph.update('legacy-v1-secret', 'utf8'), ciph.final()]);
    const legacyV1 = `enc:v1:${iv.toString('base64url')}:${ciph.getAuthTag().toString('base64url')}:${ct.toString('base64url')}`;
    assert.equal(decryptChannelSecret(legacyV1, `${SEC_SUB}:whatsappSecret`), 'legacy-v1-secret');
    const upgraded = upgradeChannelSecretIfLegacy(legacyV1, `${SEC_SUB}:whatsappSecret`);
    assert.ok(upgraded && upgraded.startsWith('enc:v2:'), 'M12: legacy enc:v1 must upgrade to enc:v2');
    assert.equal(decryptChannelSecret(upgraded, `${SEC_SUB}:whatsappSecret`), 'legacy-v1-secret');

    store.ensureUser(SEC_SUB, { email: 'm12@example.com', name: 'M12' });
    store.ensureUser(SEC_OTHER, { email: 'm14@example.com', name: 'M14 Other' });
    store.saveNotificationChannels(SEC_SUB, { webhookUrl: legacyV1, webhookHost: '127.0.0.1' });
    assert.equal(migrateUserChannelSecrets(SEC_SUB), true, 'M12: migrateUserChannelSecrets must upgrade legacy v1 row in SQLite');
    const afterMig = store.getNotificationChannels(SEC_SUB, false);
    assert.ok(afterMig.webhookUrl.startsWith('enc:v2:'));

    // L6: unified wchs:${sub} bucket enforces max 6 outbound notifications/min without skipRateCheck
    const rlChSub = `eval_wchs_${crypto.randomBytes(4).toString('hex')}`;
    store.ensureUser(rlChSub, { email: 'wchs@example.com', name: 'WCHS' });
    try {
      store.saveNotificationChannels(rlChSub, {
        webhookUrl: encryptChannelSecret('https://127.0.0.1/blocked-local-hook', `${rlChSub}:webhookUrl`),
        webhookHost: '127.0.0.1',
      });
      for (let i = 0; i < 6; i += 1) {
        const res = await deliverNotificationText(rlChSub, 'test', `msg ${i}`);
        assert.ok(res.some((r) => /rejected/i.test(r)), `Expected local webhook rejection without rate limit on call ${i + 1}, got: ${JSON.stringify(res)}`);
      }
      const seventh = await deliverNotificationText(rlChSub, 'test', 'msg 7');
      assert.ok(seventh.some((r) => /rate limit exceeded/i.test(r)), `L6: 7th manual delivery must hit unified wchs bucket, got: ${JSON.stringify(seventh)}`);
    } finally {
      store.deleteUserAccount(rlChSub);
    }

    // M14: revalueAllPortfoliosForFx with onlySub revalues ONLY that tenant and leaves other tenants untouched
    const insUsHolding = db.prepare(
      `INSERT OR REPLACE INTO holdings (
        sub, sym, market, exch, currency, token, isin, name, sector, tier,
        qty, avg, ltp, close, avg_usd, ltp_usd, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt,
        brokers_json, score_breakdown_json, fundamentals_json, tech_json
      ) VALUES (?, ?, 'US', 'NASDAQ', 'USD', 0, '', ?, 'Technology', 'A', 1, 8600, 8600, 8600, 100, 100, 8600, 8600, 0, 0, 0, 0, 100, '[]', '{}', '{}', '{}')`
    );
    insUsHolding.run(SEC_SUB, 'NVDA', 'NVIDIA');
    insUsHolding.run(SEC_OTHER, 'AAPL', 'Apple');
    db.prepare('UPDATE user_portfolios SET summary_json = ? WHERE sub IN (?, ?)').run(JSON.stringify({ usdInr: 86 }), SEC_SUB, SEC_OTHER);
    const rev = store.revalueAllPortfoliosForFx(90, { onlySub: SEC_SUB });
    assert.equal(rev.updatedUsers, 1, 'M14: onlySub FX revaluation must touch exactly 1 user');
    assert.equal(store.getPortfolio(SEC_SUB).holdings.find((h) => h.sym === 'NVDA').ltp, 9000);
    assert.equal(store.getPortfolio(SEC_OTHER).holdings.find((h) => h.sym === 'AAPL').ltp, 8600, 'M14: other tenant US holdings must remain untouched');

    // L2: POST /api/brokers/disconnect rejects unknown broker IDs with 400 and inserts zero rows into user_brokers
    const badDisc = await invokeRoute(handleBrokerRoutes, 'POST', '/api/brokers/disconnect', { broker: 'fake_broker_999' }, { sub: SEC_SUB });
    assert.equal(badDisc.status, 400, 'L2: unknown broker id must be rejected with 400');
    const rowCnt = db.prepare("SELECT count(*) AS n FROM user_brokers WHERE sub = ? AND broker_id = 'fake_broker_999'").get(SEC_SUB).n;
    assert.equal(rowCnt, 0, 'L2: rejected broker id must never be inserted into user_brokers');
  });

  it('Pass 1 regressions: US paper trade entry_fx_rate cash invariance, legacy trailing stop in-place upgrade, full-day Trade Book repaint cleanup, and stale candle pull guard', () => {
    const p1Sub = `eval_p1_${crypto.randomBytes(4).toString('hex')}`;
    store.ensureUser(p1Sub, { email: 'p1@example.com', name: 'P1' });
    try {
      // 1. US paper trade locks entry_fx_rate so FX drift between open, close, and delete never corrupts virtual cash
      const pfId = store.createPaperPortfolio(p1Sub, { name: 'FX Invariant Lab', initialCash: 1_000_000 });
      const tradeId = store.openPaperTrade(p1Sub, {
        portfolioId: pfId, sym: 'NVDA', market: 'US', side: 'BUY', qty: 10, entryPrice: 100, fxRate: 85,
      });
      assert.equal(typeof tradeId, 'string');
      const afterOpen = store.listPaperPortfolios(p1Sub).find((p) => p.id === pfId);
      assert.equal(afterOpen.cash, 1_000_000 - 10 * 100 * 85);

      // Close when live FX has jumped to 95 at same USD exitPrice=100 -> cash MUST return to exact 1,000,000
      const closedOk = store.closePaperTrade(p1Sub, tradeId, 100, 95);
      assert.equal(closedOk, true);
      const afterClose = store.listPaperPortfolios(p1Sub).find((p) => p.id === pfId);
      assert.equal(afterClose.cash, 1_000_000, 'Flat USD round-trip must return exact opening INR cash despite FX drift');

      // Open another trade at fx=85, close at $110 (+$100 * 85 = +₹8,500), then delete at fx=98 -> returns exact 1,000,000
      const tradeId2 = store.openPaperTrade(p1Sub, {
        portfolioId: pfId, sym: 'MSFT', market: 'US', side: 'BUY', qty: 10, entryPrice: 100, fxRate: 85,
      });
      assert.equal(store.closePaperTrade(p1Sub, tradeId2, 110, 98), true);
      assert.equal(store.listPaperPortfolios(p1Sub).find((p) => p.id === pfId).cash, 1_008_500);
      assert.equal(store.deletePaperTrade(p1Sub, tradeId2, 99), true);
      assert.equal(store.listPaperPortfolios(p1Sub).find((p) => p.id === pfId).cash, 1_000_000, 'Deleting closed US trade must reverse exact booked INR delta');

      // 2. Legacy untagged trailing stop (market='') upgrades in-place instead of duplicating when edited with market='IN'
      const nowIso = new Date().toISOString();
      db.prepare(
        `INSERT INTO trailing_stops (id, sub, sym, market, mode, param, peak_price, peak_date, active, note, updated_at, created_at)
         VALUES ('ts_legacy_p1', ?, 'INFY', '', 'pct', 8, 1800, '2026-12-20', 1, 'old', ?, ?)`
      ).run(p1Sub, nowIso, nowIso);
      const upgradedId = store.upsertTrailingStop(p1Sub, { sym: 'INFY', market: 'IN', mode: 'pct', param: 12, peakPrice: 1850 });
      assert.equal(upgradedId, 'ts_legacy_p1', 'Legacy untagged trailing stop must upgrade in place');
      const tsRows = db.prepare('SELECT id, market, param FROM trailing_stops WHERE sub = ? AND sym = ?').all(p1Sub, 'INFY');
      assert.equal(tsRows.length, 1, 'Upgrading legacy trailing stop must not leave a duplicate row');
      assert.equal(tsRows[0].market, 'IN');
      assert.equal(tsRows[0].param, 12);

      // 3. Full-day Trade Book scope reconciliation deletes vanished forming-bar signal after bar boundary rolls forward
      const dayNow = new Date('2026-12-24T06:00:00Z'); // 11:30 IST Dec 24
      store.syncIntradayTradeBookForUser(p1Sub, [
        { tradeDate: '2026-12-24', symbol: 'SBIN', strategyId: 'vwap_ema', strategyName: 'VWAP + EMA', signal: 'BUY', candleTs: 1798085100, candleTimeIst: '09:35', price: 800 },
        { tradeDate: '2026-12-24', symbol: 'SBIN', strategyId: 'vwap_ema', strategyName: 'VWAP + EMA', signal: 'SELL', candleTs: 1798086900, candleTimeIst: '10:05', price: 795 },
      ], { nowDate: dayNow });
      // Next pull at 10:10: the 10:05 SELL repainted away and only the 09:35 BUY remains
      const fullScope = new Map([['SBIN:vwap_ema:2026-12-24', { tradeDate: '2026-12-24', symbol: 'SBIN', strategyId: 'vwap_ema', minFormingTs: 0 }]]);
      store.syncIntradayTradeBookForUser(p1Sub, [
        { tradeDate: '2026-12-24', symbol: 'SBIN', strategyId: 'vwap_ema', strategyName: 'VWAP + EMA', signal: 'BUY', candleTs: 1798085100, candleTimeIst: '09:35', price: 800 },
      ], { nowDate: dayNow, formingCutoffs: fullScope });
      const afterBoundary = store.listIntradayTradeBook(p1Sub, { nowDate: dayNow, symbol: 'SBIN' }).items;
      assert.equal(afterBoundary.length, 1, 'Vanished signal across 5m bar boundary must be pruned');
      assert.equal(afterBoundary[0].signal, 'BUY');

      // 4. Stale/empty candle pull must never clobber newer stored LTP in intraday_candles
      const sym5m = 'EVALSTALE5M';
      try {
        store.upsertIntradayCandlesBatch([{
          sym: sym5m, name: 'Stale Guard', sector: 'IT', ltp: 155,
          candles: [{ ts: 1798086900, o: 150, h: 156, l: 149, c: 155, v: 500 }],
        }], { stampPullMeta: false });
        // Older pull (earlier timestamp & stale LTP 140) must NOT clobber LTP 155
        store.upsertIntradayCandlesBatch([{
          sym: sym5m, name: 'Stale Guard', sector: 'IT', ltp: 140,
          candles: [{ ts: 1798086600, o: 139, h: 141, l: 138, c: 140, v: 400 }],
        }], { stampPullMeta: false });
        assert.equal(store.getIntradayCandleRow(sym5m).ltp, 155, 'Stale candle pull must not overwrite newer LTP');
      } finally {
        db.prepare('DELETE FROM intraday_candles WHERE sym = ?').run(sym5m);
      }

      // 5. Pass 2 regression: backup export + restore preserves paper_trades.entry_fx_rate
      const pfBkId = store.createPaperPortfolio(p1Sub, { name: 'Backup FX Lab', initialCash: 500_000 });
      store.openPaperTrade(p1Sub, {
        portfolioId: pfBkId, sym: 'AAPL', market: 'US', side: 'BUY', qty: 5, entryPrice: 200, fxRate: 84.5,
      });
      const bkPayload = store.exportUserBackupData(p1Sub);
      const bkSub = `eval_p2_bk_${crypto.randomBytes(4).toString('hex')}`;
      store.ensureUser(bkSub, { email: 'p2bk@example.com', name: 'P2BK' });
      try {
        store.restoreUserBackupData(bkSub, bkPayload);
        const restoredTrades = store.listPaperTrades(bkSub);
        const aaplRestored = restoredTrades.find((t) => t.sym === 'AAPL' && t.market === 'US');
        assert.ok(aaplRestored, 'Restored backup must include US paper trade');
        assert.equal(aaplRestored.entryFxRate, 84.5, 'Backup restore must preserve paper_trades.entry_fx_rate');
      } finally {
        store.deleteUserAccount(bkSub);
      }

      // 6. Pass 3 regression: adjustLotsForCorporateAction & tradebook dedup normalize <SYM>.US vs bare <SYM> for US
      store.createTaxLot(p1Sub, { sym: 'TITAN.US', market: 'US', buyDate: '2025-06-01', qty: 4, buyPrice: 100 });
      const adjRes = store.adjustLotsForCorporateAction(p1Sub, {
        sym: 'TITAN', market: 'US', actionType: 'split', ratioNew: 3, ratioOld: 1, effectiveDate: '2026-01-15',
      });
      assert.equal(adjRes.adjustedCount, 1, 'US corporate action adjustment must match TITAN.US lot when submitted as bare TITAN');
      const adjLot = store.listTaxLots(p1Sub).find((l) => l.sym === 'TITAN.US' && l.market === 'US');
      assert.equal(adjLot.qty, 12);
      assert.equal(adjLot.buyPrice, 33.3333);
    } finally {
      store.deleteUserAccount(p1Sub);
    }
  });

  it('Phase 2 regressions: parseJsonSafe fast-path & \\u005f_proto__ guard, listIntradayTradeBook SQL parity, isIndexStock, .US checklist normalization, and Telegram save preserving WhatsApp', async () => {
    const { computeTradeBookStats, isTradeTargetMet } = await import('../src/utils/intradayConstants.js');

    // 1. db/connection.mjs parseJsonSafe fast-path & prototype-pollution protection (literal and \u-escaped)
    assert.deepEqual(parseJsonSafe('{"a":1,"b":[2,3]}', {}), { a: 1, b: [2, 3] });
    assert.deepEqual(parseJsonSafe('[1,2,3]', []), [1, 2, 3]);
    assert.deepEqual(parseJsonSafe('{broken', { ok: false }), { ok: false });
    assert.deepEqual(parseJsonSafe('[1,2]', { ok: false }), { ok: false });
    const strippedLit = parseJsonSafe('{"__proto__":{"pollutedP2":1},"constructor":{"x":1},"prototype":{"y":1},"ok":42}', {});
    assert.deepEqual(strippedLit, { ok: 42 });
    assert.equal(Object.hasOwn(strippedLit, 'constructor'), false);
    assert.equal(({}).pollutedP2, undefined);
    const strippedEsc = parseJsonSafe('{"\\u005f_proto__":{"pollutedEscP2":1},"safe":99}', {});
    assert.deepEqual(strippedEsc, { safe: 99 });
    assert.equal(Object.getPrototypeOf(strippedEsc), Object.prototype);
    assert.equal(({}).pollutedEscP2, undefined);

    const p2Sub = `eval_p2_${crypto.randomBytes(4).toString('hex')}`;
    const idxInSym = `EVALIDXIN${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const idxUsSym = `EVALIDXUS${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    store.ensureUser(p2Sub, { email: `${p2Sub}@example.com`, name: 'Phase 2 Eval' });
    try {
      // 2. db/intraday.mjs listIntradayTradeBook SQL filter parity for TARGET / TRAIL / CLOSED / REVERSED / OPEN / STOP
      const nowDate = new Date('2026-12-25T06:00:00Z'); // 11:30 IST
      const baseTs = 1798170300; // 2026-12-25 09:15 IST
      store.syncIntradayTradeBookForUser(p2Sub, [
        { tradeDate: '2026-12-25', symbol: 'SBIN', strategyId: 'vwap_ema', signal: 'BUY', candleTs: baseTs, candleTimeIst: '09:30', price: 100, target: 105, status: 'OPEN', exitPrice: 110, pnlPct: 10.0 },
        { tradeDate: '2026-12-25', symbol: 'TCS', strategyId: 'vwap_ema', signal: 'BUY', candleTs: baseTs + 300, candleTimeIst: '09:35', price: 100, target: 105, status: 'STOP', exitPrice: 110, pnlPct: -1.0 },
        { tradeDate: '2026-12-25', symbol: 'INFY', strategyId: 'vwap_ema', signal: 'BUY', candleTs: baseTs + 600, candleTimeIst: '09:40', price: 100, target: 105, status: 'TARGET', exitPrice: 105, pnlPct: 5.0 },
        { tradeDate: '2026-12-25', symbol: 'ITC', strategyId: 'vwap_ema', signal: 'BUY', candleTs: baseTs + 900, candleTimeIst: '09:45', price: 100, target: 105, status: 'TRAIL', exitPrice: 106, pnlPct: 6.0 },
        { tradeDate: '2026-12-25', symbol: 'HDFCBANK', strategyId: 'vwap_ema', signal: 'BUY', candleTs: baseTs + 1200, candleTimeIst: '09:50', price: 100, target: 105, status: 'TRAIL', exitPrice: 103, pnlPct: 3.0 },
        { tradeDate: '2026-12-25', symbol: 'RELIANCE', strategyId: 'vwap_ema', signal: 'SELL', candleTs: baseTs + 1500, candleTimeIst: '09:55', price: 100, target: 95, status: 'CLOSED', exitPrice: 94, pnlPct: 6.0 },
        { tradeDate: '2026-12-25', symbol: 'LT', strategyId: 'vwap_ema', signal: 'SELL', candleTs: baseTs + 1800, candleTimeIst: '10:00', price: 100, target: 95, status: 'CLOSED', exitPrice: 97, pnlPct: 3.0 },
        { tradeDate: '2026-12-25', symbol: 'ICICIBANK', strategyId: 'vwap_ema', signal: 'BUY', candleTs: baseTs + 2100, candleTimeIst: '10:05', price: 100, target: 105, status: 'REVERSED', exitPrice: 108, pnlPct: 8.0 },
        { tradeDate: '2026-12-25', symbol: 'WIPRO', strategyId: 'vwap_ema', signal: 'SELL', candleTs: baseTs + 2400, candleTimeIst: '10:10', price: 100, target: 95, status: 'REVERSED', exitPrice: 98, pnlPct: 2.0 },
      ], { nowDate, skipPurge: true });

      const allTb = store.listIntradayTradeBook(p2Sub, { nowDate, skipPurge: true });
      assert.equal(allTb.items.length, 9);
      const stats = computeTradeBookStats(allTb.items);

      const qTarget = store.listIntradayTradeBook(p2Sub, { nowDate, skipPurge: true, status: 'TARGET' }).items;
      const qTrail = store.listIntradayTradeBook(p2Sub, { nowDate, skipPurge: true, status: 'TRAIL' }).items;
      const qClosed = store.listIntradayTradeBook(p2Sub, { nowDate, skipPurge: true, status: 'CLOSED' }).items;
      const qReversed = store.listIntradayTradeBook(p2Sub, { nowDate, skipPurge: true, status: 'REVERSED' }).items;
      const qOpen = store.listIntradayTradeBook(p2Sub, { nowDate, skipPurge: true, status: 'OPEN' }).items;
      const qStop = store.listIntradayTradeBook(p2Sub, { nowDate, skipPurge: true, status: 'STOP' }).items;

      assert.equal(qTarget.length, 4);
      assert.equal(qTarget.length, stats.targetLegs);
      assert.ok(qTarget.every((r) => isTradeTargetMet(r)), 'TARGET filter must return only target-met rows');
      assert.deepEqual(qTarget.map((r) => r.symbol).sort(), ['ICICIBANK', 'INFY', 'ITC', 'RELIANCE']);

      assert.equal(qTrail.length, 1);
      assert.equal(qTrail.length, stats.trailLegs);
      assert.equal(qTrail[0].symbol, 'HDFCBANK');
      assert.equal(isTradeTargetMet(qTrail[0]), false);

      assert.equal(qClosed.length, 1);
      assert.equal(qClosed.length, stats.closedLegs);
      assert.equal(qClosed[0].symbol, 'LT');
      assert.equal(isTradeTargetMet(qClosed[0]), false);

      assert.equal(qReversed.length, 1);
      assert.equal(qReversed.length, stats.reversedLegs);
      assert.equal(qReversed[0].symbol, 'WIPRO');
      assert.equal(isTradeTargetMet(qReversed[0]), false);

      assert.equal(qOpen.length, 1);
      assert.equal(qOpen[0].symbol, 'SBIN');
      assert.equal(qStop.length, 1);
      assert.equal(qStop[0].symbol, 'TCS');
      assert.equal(qTarget.length + qTrail.length + qClosed.length + qReversed.length + qOpen.length + qStop.length, 9);

      // 3. db/indices.mjs getIndexQuoteBySym & getUsIndexQuoteBySym stamp isIndexStock: true
      const nowIso = new Date().toISOString();
      db.prepare(
        `INSERT INTO index_stocks (
          sym, name, isin, exch, sector, in_nifty50, in_nifty100, in_nifty500,
          ltp, close, day_chg, day_pct, fundamentals_json, tech_json, updated_at, prices_updated_at
        ) VALUES (?, 'Eval IN Index', 'INE000EVAL01', 'NSE', 'IT', 1, 1, 1, 1500, 1480, 20, 1.35, '{}', '{}', ?, ?)`
      ).run(idxInSym, nowIso, nowIso);
      db.prepare(
        `INSERT INTO us_index_stocks (
          sym, name, exch, sector, industry, in_nasdaq100, in_sp500,
          ltp_usd, close_usd, day_chg_usd, day_pct, fundamentals_json, tech_json, updated_at, prices_updated_at
        ) VALUES (?, 'Eval US Index', 'NASDAQ', 'Technology', 'Software', 1, 1, 200, 195, 5, 2.56, '{}', '{}', ?, ?)`
      ).run(idxUsSym, nowIso, nowIso);
      const inQuote = store.getIndexQuoteBySym(idxInSym);
      const usQuote = store.getUsIndexQuoteBySym(idxUsSym, 86);
      const usQuoteDot = store.getUsIndexQuoteBySym(`${idxUsSym}.US`, 86);
      assert.equal(inQuote?.isIndexStock, true, 'getIndexQuoteBySym must stamp isIndexStock: true');
      assert.equal(usQuote?.isIndexStock, true, 'getUsIndexQuoteBySym must stamp isIndexStock: true');
      assert.equal(usQuoteDot?.isIndexStock, true, 'getUsIndexQuoteBySym(.US) must stamp isIndexStock: true');

      // 4. db/labsResearch.mjs .US suffix normalization on conviction checklists
      store.upsertConvictionChecklist(p2Sub, { sym: 'HAL', market: 'IN', thesisNote: 'India defense' });
      const usChk = store.upsertConvictionChecklist(p2Sub, { sym: 'HAL.US', market: 'US', thesisNote: 'Halliburton US' });
      assert.equal(usChk.sym, 'HAL');
      assert.equal(usChk.market, 'US');
      const byDot = store.listConvictionChecklists(p2Sub, 'HAL.US', 'US');
      const byBare = store.listConvictionChecklists(p2Sub, 'HAL', 'US');
      assert.equal(byDot.length, 1);
      assert.equal(byBare.length, 1);
      assert.equal(byDot[0].sym, 'HAL');
      assert.equal(byDot[0].thesisNote, 'Halliburton US');
      // Legacy TITAN.US row in SQLite upgrades cleanly without duplicating
      db.prepare(
        `INSERT INTO conviction_checklists (id, sub, sym, market, items_json, score, max_score, verdict, thesis_note, invalidation, updated_at)
         VALUES ('chk_leg_p2', ?, 'TITAN.US', 'US', '[]', 0, 0, 'Avoid', 'Legacy', '', ?)`
      ).run(p2Sub, nowIso);
      store.upsertConvictionChecklist(p2Sub, { sym: 'TITAN', market: 'US', thesisNote: 'Migrated US' });
      const titanRows = db.prepare("SELECT sym FROM conviction_checklists WHERE sub = ? AND market = 'US' AND sym IN ('TITAN', 'TITAN.US')").all(p2Sub);
      assert.deepEqual(titanRows.map((r) => r.sym), ['TITAN']);
      // Deleting HAL.US removes US row while preserving Indian HAL row
      assert.equal(store.deleteConvictionChecklist(p2Sub, 'HAL.US', 'US'), true);
      assert.equal(store.listConvictionChecklists(p2Sub, 'HAL', 'US').length, 0);
      assert.equal(store.listConvictionChecklists(p2Sub, 'HAL', 'IN').length, 1);

      // 5. db/wealth.mjs & PUT /api/wealth/channels: Telegram save preserves saved WhatsApp config
      const waSaved = store.saveNotificationChannels(p2Sub, {
        whatsappProvider: 'meta',
        whatsappPhone: '+919876543210',
        whatsappPhoneId: '123456789',
        whatsappSecret: 'enc:v2:test:wa:secret',
      });
      assert.equal(waSaved.whatsappConfigured, true);
      assert.equal(waSaved.whatsappProvider, 'meta');
      assert.equal(waSaved.hasWhatsappSecret, true);

      const afterTg = store.saveNotificationChannels(p2Sub, {
        telegramBotToken: 'enc:v2:test:tg:token',
        telegramChatId: '123456789',
        webhookUrl: '',
      });
      assert.equal(afterTg.hasTelegramToken, true);
      assert.equal(afterTg.telegramChatId, '123456789');
      assert.equal(afterTg.whatsappProvider, 'meta', 'Telegram save must preserve saved whatsappProvider');
      assert.equal(afterTg.whatsappPhone, '+919876543210', 'Telegram save must preserve saved whatsappPhone');
      assert.equal(afterTg.whatsappPhoneId, '123456789', 'Telegram save must preserve saved whatsappPhoneId');
      assert.equal(afterTg.hasWhatsappSecret, true, 'Telegram save must preserve saved whatsappSecret');
      assert.equal(afterTg.whatsappConfigured, true, 'Telegram save must preserve whatsappConfigured');

      // Route-level PUT /api/wealth/channels with empty whatsappProvider (without clearWhatsapp: true) also preserves WhatsApp
      const routePut = async (bodyObj) => {
        const req = Readable.from([Buffer.from(JSON.stringify(bodyObj), 'utf8')]);
        req.method = 'PUT';
        req.headers = { 'content-type': 'application/json' };
        req.socket = { remoteAddress: '127.0.0.1' };
        let statusCode = 200;
        let rawOut = '';
        const res = {
          get statusCode() { return statusCode; },
          set statusCode(v) { statusCode = v; },
          setHeader() {},
          end(s) { rawOut = String(s || ''); },
        };
        await handleWealthRoutes(req, res, new URL('http://127.0.0.1:5179/api/wealth/channels'), { sub: p2Sub });
        return { status: statusCode, json: JSON.parse(rawOut || '{}') };
      };
      const putRes = await routePut({ telegramChatId: '987654321', whatsappProvider: '' });
      assert.equal(putRes.status, 200);
      assert.equal(putRes.json.channels.telegramChatId, '987654321');
      assert.equal(putRes.json.channels.whatsappConfigured, true, 'PUT /api/wealth/channels without clearWhatsapp must never wipe WhatsApp');
      assert.equal(putRes.json.channels.whatsappProvider, 'meta');

      // Explicit clearTelegramToken clears only Telegram while keeping WhatsApp intact
      const afterClearTg = store.saveNotificationChannels(p2Sub, { clearTelegramToken: true, telegramChatId: '' });
      assert.equal(afterClearTg.hasTelegramToken, false);
      assert.equal(afterClearTg.whatsappConfigured, true);

      // Explicit clearWhatsapp clears WhatsApp cleanly
      const afterClearWa = store.saveNotificationChannels(p2Sub, { clearWhatsapp: true });
      assert.equal(afterClearWa.whatsappConfigured, false);
      assert.equal(afterClearWa.whatsappProvider, '');
    } finally {
      db.prepare('DELETE FROM index_stocks WHERE sym = ?').run(idxInSym);
      db.prepare('DELETE FROM us_index_stocks WHERE sym = ?').run(idxUsSym);
      store.deleteUserAccount(p2Sub);
    }
  });

  it('updates a single current 5m candle in place across consecutive 2-minute live pulls and sanitizes legacy 15:30/non-5m DB rows', async () => {
    const { parseYahoo5mCandles } = await import('../server/utils/intradayFetcher.mjs');
    const sym = 'EVALLIVE5M';
    const openTs = 1798083900; // 2026-12-24 09:15:00 IST
    const t1000 = openTs + 9 * 300; // 10:00:00 IST
    const t1005 = openTs + 10 * 300; // 10:05:00 IST
    const t1010 = openTs + 11 * 300; // 10:10:00 IST
    const t1525 = openTs + 74 * 300; // 15:25:00 IST
    const t1530 = openTs + 75 * 300; // 15:30:00 IST

    const makeYahooPayload = (rows, meta = {}) => JSON.stringify({
      chart: {
        result: [{
          meta: { regularMarketPreviousClose: 99, ...meta },
          timestamp: rows.map((r) => r.ts),
          indicators: {
            quote: [{
              open: rows.map((r) => r.o),
              high: rows.map((r) => r.h),
              low: rows.map((r) => r.l),
              close: rows.map((r) => r.c),
              volume: rows.map((r) => r.v),
            }],
          },
        }],
      },
    });

    try {
      // Pull #1 at 10:06:12 IST: Yahoo returns 10:00 completed + 10:05 forming + 10:06:10 interim tick + fresher meta LTP 101.4
      const p1 = parseYahoo5mCandles(sym, makeYahooPayload([
        { ts: t1000, o: 100.0, h: 100.8, l: 99.6, c: 100.5, v: 12000 },
        { ts: t1005, o: 100.5, h: 101.2, l: 100.1, c: 101.0, v: 6500 },
        { ts: t1005 + 70, o: 101.1, h: 101.1, l: 101.1, c: 101.1, v: 0 },
      ], { regularMarketPrice: 101.4, regularMarketTime: t1005 + 72 }));
      assert.ok(p1 && Array.isArray(p1.rawCandles));
      store.upsertIntradayCandlesBatch([p1], { stampPullMeta: false });
      const row1 = store.getIntradayCandleRow(sym);
      assert.equal(row1.candleCount, 2, 'Pull #1 must show only 10:00 and 10:05 (no 10:06 interim candle)');
      assert.deepEqual(row1.candles.map((b) => b.istTime), ['10:00', '10:05']);
      assert.equal(row1.candles[1].o, 100.5);
      assert.equal(row1.candles[1].h, 101.4, 'Fresher meta.regularMarketPrice must update forming 10:05 candle high');
      assert.equal(row1.candles[1].l, 100.1);
      assert.equal(row1.candles[1].c, 101.4, 'Fresher meta.regularMarketPrice must update forming 10:05 candle close');
      assert.equal(row1.candles[1].v, 6500);

      // Pull #2 at 10:08:10 IST: Yahoo returns 10:00 + ONLY an interim 10:08:10 flat tick (no 10:05 bar!)
      const p2 = parseYahoo5mCandles(sym, makeYahooPayload([
        { ts: t1000, o: 100.0, h: 100.8, l: 99.6, c: 100.5, v: 12000 },
        { ts: t1005 + 190, o: 102.3, h: 102.3, l: 102.3, c: 102.3, v: 0 },
      ], { regularMarketPrice: 102.3, regularMarketTime: t1005 + 190 }));
      store.upsertIntradayCandlesBatch([p2], { stampPullMeta: false });
      const row2 = store.getIntradayCandleRow(sym);
      assert.equal(row2.candleCount, 2, 'Pull #2 must update 10:05 in place without spawning a 10:08 candle');
      assert.deepEqual(row2.candles.map((b) => b.istTime), ['10:00', '10:05']);
      assert.equal(row2.candles[1].o, 100.5, 'Pull #2 flat interim tick must NOT clobber 10:05 open');
      assert.equal(row2.candles[1].h, 102.3, 'Pull #2 must update 10:05 high in place');
      assert.equal(row2.candles[1].l, 100.1, 'Pull #2 flat interim tick must NOT clobber 10:05 low');
      assert.equal(row2.candles[1].c, 102.3, 'Pull #2 must update 10:05 close in place');
      assert.equal(row2.candles[1].v, 6500, 'Pull #2 flat interim tick must NOT wipe 10:05 volume');

      // Pull #3 at 10:09:45 IST: Yahoo sends updated 10:05 OHLCV + fresher meta LTP 102.0
      const p3 = parseYahoo5mCandles(sym, makeYahooPayload([
        { ts: t1000, o: 100.0, h: 100.8, l: 99.6, c: 100.5, v: 12000 },
        { ts: t1005, o: 100.5, h: 102.4, l: 99.9, c: 101.8, v: 17500 },
      ], { regularMarketPrice: 102.0, regularMarketTime: t1005 + 285 }));
      store.upsertIntradayCandlesBatch([p3], { stampPullMeta: false });
      const row3 = store.getIntradayCandleRow(sym);
      assert.equal(row3.candleCount, 2, 'Pull #3 must still keep exactly 2 five-minute candles');
      assert.equal(row3.candles[1].o, 100.5);
      assert.equal(row3.candles[1].h, 102.4);
      assert.equal(row3.candles[1].l, 99.9);
      assert.equal(row3.candles[1].c, 102.0);
      assert.equal(row3.candles[1].v, 17500);

      // Pull #4 at 10:11:10 IST: 10:05 finalizes and 10:10 starts forming with 10:11:10 trailing tick
      const p4 = parseYahoo5mCandles(sym, makeYahooPayload([
        { ts: t1000, o: 100.0, h: 100.8, l: 99.6, c: 100.5, v: 12000 },
        { ts: t1005, o: 100.5, h: 102.5, l: 99.9, c: 102.1, v: 21000 },
        { ts: t1010, o: 102.1, h: 102.7, l: 102.0, c: 102.6, v: 3500 },
        { ts: t1010 + 70, o: 102.9, h: 102.9, l: 102.9, c: 102.9, v: 0 },
      ], { regularMarketPrice: 102.9, regularMarketTime: t1010 + 70 }));
      store.upsertIntradayCandlesBatch([p4], { stampPullMeta: false });
      const row4 = store.getIntradayCandleRow(sym);
      assert.equal(row4.candleCount, 3, 'Pull #4 must advance cleanly to 10:00, 10:05, 10:10 (no 10:11 bar)');
      assert.deepEqual(row4.candles.map((b) => b.istTime), ['10:00', '10:05', '10:10']);
      assert.equal(row4.candles[1].c, 102.1);
      assert.equal(row4.candles[1].v, 21000);
      assert.equal(row4.candles[2].o, 102.1);
      assert.equal(row4.candles[2].h, 102.9);
      assert.equal(row4.candles[2].c, 102.9);
      assert.equal(row4.candles[2].v, 3500);

      // Closing tick 15:30:00 folds into 15:25:00 with zero phantom 15:30 bar
      const pClose = parseYahoo5mCandles(sym, makeYahooPayload([
        { ts: t1525, o: 104.0, h: 104.5, l: 103.8, c: 104.2, v: 19000 },
        { ts: t1530, o: 104.6, h: 104.6, l: 104.6, c: 104.6, v: 0 },
      ], { regularMarketPrice: 104.6, regularMarketTime: t1530 }));
      assert.equal(pClose.candles.length, 1);
      assert.equal(pClose.candles[0].istTime, '15:25');
      assert.equal(pClose.candles[0].c, 104.6);
      assert.equal(pClose.candles[0].v, 19000);

      // Legacy DB row containing an interim 10:07 bar and a phantom 15:30 bar is rejected on read & cleaned by sanitizeStoredIntradayCandles()
      const dirtyJson = JSON.stringify([
        { ts: t1005, istDate: '2026-12-24', istTime: '10:05', o: 100, h: 101, l: 99.5, c: 100.6, v: 5000 },
        { ts: t1005 + 120, istDate: '2026-12-24', istTime: '10:07', o: 100.9, h: 100.9, l: 100.9, c: 100.9, v: 0 },
        { ts: t1525, istDate: '2026-12-24', istTime: '15:25', o: 104, h: 104.4, l: 103.8, c: 104.1, v: 12000 },
        { ts: t1530, istDate: '2026-12-24', istTime: '15:30', o: 104.5, h: 104.5, l: 104.5, c: 104.5, v: 0 },
      ]);
      db.prepare('UPDATE intraday_candles SET candles_json = ?, candle_count = 4, last_ts = ? WHERE sym = ?').run(dirtyJson, t1530, sym);
      const readClean = store.getIntradayCandleRow(sym);
      assert.equal(readClean.candleCount, 2, 'isAlreadyPrunedCandles must reject legacy non-5m and 15:30 bars on read');
      assert.deepEqual(readClean.candles.map((b) => b.istTime), ['10:05', '15:25']);
      assert.equal(readClean.candles[1].c, 104.5);

      const san = store.sanitizeStoredIntradayCandles();
      assert.ok(san.cleaned >= 1, 'sanitizeStoredIntradayCandles must rewrite legacy dirty rows');
      const persistedRow = db.prepare('SELECT candle_count, last_ts FROM intraday_candles WHERE sym = ?').get(sym);
      assert.equal(persistedRow.candle_count, 2);
      assert.equal(persistedRow.last_ts, t1525);
    } finally {
      db.prepare('DELETE FROM intraday_candles WHERE sym = ?').run(sym);
    }
  });

  it('hydrates canonical market_instruments across Portfolio & Indices and serves verified indicator health via API', async () => {
    const stats = store.getCanonicalStats();
    assert.ok(stats.total >= 1000, `Expected >=1000 canonical instruments, got ${stats.total}`);
    assert.ok(stats.asOfIn && stats.asOfUs, `Expected populated canonical asOf dates: ${JSON.stringify(stats)}`);

    const belIdx = store.getIndexQuoteBySym('BEL');
    assert.ok(belIdx && belIdx.indicatorMeta?.asOfDate, 'Index quote must hydrate canonical indicatorMeta');
    assert.ok(belIdx.fundamentals?._typed?.pe?.status === 'ok', 'Index quote must include canonical _typed schema');

    const fisvUs = store.getUsIndexQuoteBySym('FISV', 86);
    const fisvPeStatus = fisvUs?.fundamentals?._typed?.pe?.status;
    assert.ok(
      fisvUs && (fisvPeStatus === 'ok' || fisvPeStatus === 'loss') && fisvUs.fundamentals?._typed?.pb?.status === 'ok',
      `FISV must be populated via GAAP fallback (got pe=${fisvPeStatus})`
    );
    assert.ok(
      fisvUs.indicatorMeta?.qualityFlags?.includes('NASDAQ_FALLBACK') ||
      fisvUs.indicatorMeta?.fundSource === 'sec_edgar' ||
      fisvUs.indicatorMeta?.fundSource === 'nasdaq',
      `FISV must carry GAAP fallback provenance (flags=${JSON.stringify(fisvUs.indicatorMeta?.qualityFlags)}, src=${fisvUs.indicatorMeta?.fundSource})`
    );

    // Verify GET /api/market/indicators/health returns live verified audit report
    let status = 200;
    let body = '';
    const fakeReq = { method: 'GET', headers: {}, socket: { remoteAddress: '127.0.0.1' } };
    const fakeRes = {
      get statusCode() { return status; },
      set statusCode(v) { status = v; },
      setHeader() {},
      end(s) { body = String(s || ''); },
    };
    const handled = await handleMarketRoutes(
      fakeReq,
      fakeRes,
      new URL('http://127.0.0.1:5179/api/market/indicators/health'),
      { session: { sub: TEST_SUB, isAdminFlag: false }, sub: TEST_SUB }
    );
    assert.equal(handled, true);
    assert.equal(status, 200);
    const json = JSON.parse(body);
    assert.equal(json.ok, true);
    assert.equal(json.health?.status, 'verified');
    assert.equal(json.health?.anomalyCount, 0);
    assert.equal(json.health?.quarantinedCount, 0);
    assert.ok(Array.isArray(json.health?.checks) && json.health.checks.length >= 5, 'Non-admin health exposes 5 public gates (holding-scoped gates redacted)');
    assert.ok(json.health.checks.some((c) => c.id === 'chart_split_continuity' && c.passed), '7th split-continuity gate must pass');

    // Cross-view canonical parity contract across Holdings, Indices, Overview projections & full StockDrawer endpoints
    const { buildUniverseSummary } = await import('../server/utils/indexRefresher.mjs');
    const { buildIntegrityAlertMessage } = await import('../server/utils/indicatorSync.mjs');

    // 1. Normal IN archetype: BEL across Canonical, Nifty 50 list, Overview projection, and full StockDrawer endpoint
    const belCanon = store.getCanonicalInstrument('IN', 'BEL');
    const belList = store.getIndexStocks('NIFTY50').find((x) => x.sym === 'BEL');
    const belFull = store.getIndexStockBySym('BEL');
    const belOverview = buildUniverseSummary(store.getIndexStocks('NIFTY50'), new Map(), new Set(), { overviewOnly: true })
      .items.find((x) => x.sym === 'BEL');
    for (const view of [belList, belFull, belOverview]) {
      assert.ok(view, 'BEL must exist across all Nifty 50 views');
      assert.equal(view.score, belCanon.score, 'BEL score must match canonical across views');
      assert.equal(view.signal, belCanon.signal, 'BEL signal must match canonical across views');
      assert.equal(view.fundamentals?.pe, belCanon.fundamentals?.pe, 'BEL P/E must match canonical across views');
      assert.equal(view.fundamentals?._typed?.pe?.status, 'ok', 'BEL _typed must survive all views');
      assert.equal(view.indicatorMeta?.asOfDate, belCanon.asOfDate, 'BEL indicatorMeta.asOfDate must survive all views');
    }
    assert.ok(belFull.scoreBreakdown?.fundamental && belFull.scoreBreakdown?.technical, 'Full IN stock endpoint must include scoreBreakdown');

    // 2. Non-owned US Nasdaq GAAP fallback archetype: FISV across Canonical, S&P 500 Overview, and full US StockDrawer endpoint
    const fisvCanon = store.getCanonicalInstrument('US', 'FISV');
    const sp500List = store.getUsIndexStocks('SP500', 86);
    const fisvOverview = buildUniverseSummary(sp500List, new Map(), new Set(), { overviewOnly: true })
      .items.find((x) => x.sym === 'FISV');
    const fisvFull = store.getUsIndexStockBySym('FISV', 86);
    for (const view of [fisvOverview, fisvFull]) {
      assert.ok(view, 'FISV must exist across S&P 500 views');
      assert.equal(view.score, fisvCanon.score, 'FISV score must match canonical');
      assert.equal(view.fundamentals?.pe, fisvCanon.fundamentals?.pe, 'FISV P/E must match canonical');
      assert.ok(
        ['ok', 'loss'].includes(view.fundamentals?._typed?.pe?.status) &&
        view.fundamentals?._typed?.pe?.status === fisvCanon.fundamentals?._typed?.pe?.status,
        `FISV _typed.pe must match canonical GAAP status (got ${view.fundamentals?._typed?.pe?.status})`
      );
      assert.ok(
        view.indicatorMeta?.qualityFlags?.includes('NASDAQ_FALLBACK') ||
        view.indicatorMeta?.fundSource === 'sec_edgar' ||
        view.indicatorMeta?.fundSource === 'nasdaq',
        'FISV must preserve GAAP fallback provenance'
      );
    }
    assert.ok(fisvFull.scoreBreakdown?.fundamental && fisvFull.scoreBreakdown?.technical, 'Full US stock endpoint must include scoreBreakdown');

    // 3. Guarded special-situation archetypes in canonical master: KIRIINDUS (distorted * P/E), GOLDBEES (ETF), DOW (loss-maker)
    const kiriCanon = store.getCanonicalInstrument('IN', 'KIRIINDUS');
    assert.ok(kiriCanon && kiriCanon.fundamentals?._typed?.pe?.status === 'distorted' && kiriCanon.qualityFlags.includes('PE_DISTORTED'));
    const goldCanon = store.getCanonicalInstrument('IN', 'GOLDBEES');
    assert.ok(goldCanon && goldCanon.fundamentals?._typed?.pe?.status === 'etf' && goldCanon.qualityFlags.includes('ETF_BASELINE'));
    const dowCanon = store.getCanonicalInstrument('US', 'DOW');
    assert.ok(dowCanon && dowCanon.fundamentals?._typed?.pe?.status === 'loss' && dowCanon.fundamentals?.patGrowth === 'Loss');

    // 4. Integrity alert message builder returns null when healthy, and structured alert text on anomalies or quarantines
    assert.equal(buildIntegrityAlertMessage({ anomalyCount: 0, quarantinedCount: 0, checks: [] }), null);
    const anomMsg = buildIntegrityAlertMessage(
      {
        anomalyCount: 2,
        quarantinedCount: 0,
        asOfIn: '2026-12-24',
        asOfUs: '2026-12-24',
        checks: [{ id: 'chart_split_continuity', title: 'Split Continuity', passed: false, issueCount: 2, issues: ['IN:FOO split cliff'] }],
      },
      { market: 'IN', triggerSource: 'scheduled_in_eod' }
    );
    assert.ok(anomMsg && anomMsg.includes('2 critical anomalies') && anomMsg.includes('IN:FOO split cliff'));
    const qMsg = buildIntegrityAlertMessage(
      { anomalyCount: 0, quarantinedCount: 3, asOfIn: '2026-12-24', asOfUs: '2026-12-24', checks: [] },
      { market: 'US', triggerSource: 'scheduled_us_eod' }
    );
    assert.ok(qMsg && qMsg.includes('3 symbols quarantined'));
  });

  it('encrypts Zerodha Kite Connect credentials, enforces 06:00 IST session expiry, parses 5m candles, and restricts config routes to admins', async () => {
    const kite = await import('../server/utils/kiteConnect.mjs');
    const { handleBrokerRoutes } = await import('../server/routes/brokers.mjs');

    // 1. 06:00 IST daily token rollover + masking + request_token extraction
    const before6Ist = new Date('2026-12-25T00:15:00Z'); // 05:45 IST on 2026-12-25
    const after6Ist = new Date('2026-12-25T00:45:00Z'); // 06:15 IST on 2026-12-25
    assert.equal(kite.getKiteSessionDay(before6Ist), '2026-12-24');
    assert.equal(kite.getKiteSessionDay(after6Ist), '2026-12-25');
    assert.equal(kite.maskKiteKey('abcd1234efgh5678'), 'abcd••••••••678');
    assert.equal(
      kite.extractKiteRequestToken('http://localhost:5179/auth/kite/callback?status=success&request_token=AbCdEf1234567890XyZ'),
      'AbCdEf1234567890XyZ'
    );
    assert.equal(kite.extractKiteRequestToken('not valid token!'), '');

    // 2. parseKite5mCandles converts Kite ISO timestamps into strict NSE 5m buckets (<= 3 IST days)
    const parsed5m = kite.parseKite5mCandles('RELIANCE', [
      ['2026-12-24T09:15:00+0530', 1400, 1410, 1398, 1408, 120000],
      ['2026-12-24T09:20:00+0530', 1408, 1415, 1405, 1412, 95000],
    ], { name: 'Reliance Industries', prevCloseHint: 1395 });
    assert.ok(parsed5m && parsed5m.candles.length === 2);
    assert.equal(parsed5m.candles[0].istTime, '09:15');
    assert.equal(parsed5m.candles[1].istTime, '09:20');
    assert.equal(parsed5m.ltp, 1412);
    assert.equal(parsed5m.prevClose, 1395);

    // 3. Token map lookup covers all 50 Nifty 50 symbols
    const tokMap = store.getInstrumentTokenMap('NSE');
    assert.ok(tokMap.get('RELIANCE') > 0 && tokMap.get('TCS') > 0 && tokMap.get('BEL') > 0);

    // 4. Encrypted credential persistence + admin-only route enforcement (preserving live meta row cleanly)
    const prevMeta = store.getKiteConnectMeta();
    try {
      const saved = kite.saveKiteCredentials({ apiKey: 'testkey12345678', apiSecret: 'superSecretTestValue999' });
      assert.equal(saved.ok, true);
      const rawRow = store.getKiteConnectMeta();
      assert.ok(String(rawRow.apiSecretEnc || '').startsWith('enc:v2:'), 'Kite API secret must be AES-256-GCM encrypted at rest');
      assert.ok(!JSON.stringify(rawRow).includes('superSecretTestValue999'), 'Raw Kite API secret must never appear in SQLite');

      const { ADMIN_EMAILS } = await import('../server/config.mjs');
      const adminEmail = [...ADMIN_EMAILS][0] || '';
      const invokeBroker = async (method, rawPath, bodyObj, asAdmin = false) => {
        const chunks = bodyObj !== undefined ? [Buffer.from(JSON.stringify(bodyObj), 'utf8')] : [];
        const req = Readable.from(chunks);
        req.method = method;
        req.headers = { 'content-type': 'application/json', host: 'localhost:5179' };
        req.socket = { remoteAddress: '127.0.0.1' };
        let statusCode = 200;
        let out = '';
        const res = {
          get statusCode() { return statusCode; },
          set statusCode(v) { statusCode = v; },
          setHeader() {},
          end(s) { out = String(s || ''); },
        };
        const sessionObj = asAdmin && adminEmail
          ? { sub: TEST_SUB, profile: { email: adminEmail } }
          : { sub: TEST_SUB, profile: { email: 'nonadmin@example.com' } };
        await handleBrokerRoutes(req, res, new URL(`http://localhost:5179${rawPath}`), {
          sub: TEST_SUB,
          session: sessionObj,
        });
        return { status: statusCode, json: JSON.parse(out || '{}') };
      };

      // Non-admin must be blocked from mutating Kite Connect config and must not receive masked admin keys
      const nonAdminPost = await invokeBroker('POST', '/api/kite/config', { apiSecret: 'hacked1234567890' }, false);
      assert.equal(nonAdminPost.status, 403);
      const nonAdminGet = await invokeBroker('GET', '/api/kite/status', undefined, false);
      assert.equal(nonAdminGet.status, 200);
      assert.equal(nonAdminGet.json.kite?.apiKeyMasked, undefined);

      // Admin status returns masked key & hasSecret=true without ever exposing raw secret
      if (adminEmail) {
        const adminGet = await invokeBroker('GET', '/api/kite/status', undefined, true);
        assert.equal(adminGet.status, 200);
        assert.equal(adminGet.json.kite?.hasSecret, true);
        assert.equal(adminGet.json.kite?.apiKeyMasked, 'test••••••••678');
        assert.ok(adminGet.json.ticker && typeof adminGet.json.ticker.connected === 'boolean');
        assert.ok(!JSON.stringify(adminGet.json).includes('superSecretTestValue999'));
      }
    } finally {
      store.saveKiteConnectMeta(prevMeta);
    }

    // 5. Kite Ticker WebSocket binary frame decoder (heartbeat, 8B LTP, 44B Quote, truncated packet guard)
    const { decodeKiteBinaryPacket } = await import('../server/utils/kiteTicker.mjs');
    assert.deepEqual(decodeKiteBinaryPacket(Buffer.from([0x00])), []);
    const ltpPkt = Buffer.alloc(2 + 2 + 8);
    ltpPkt.writeUInt16BE(1, 0);
    ltpPkt.writeUInt16BE(8, 2);
    ltpPkt.writeUInt32BE(738561, 4);
    ltpPkt.writeInt32BE(122880, 8);
    const decLtp = decodeKiteBinaryPacket(ltpPkt);
    assert.equal(decLtp.length, 1);
    assert.equal(decLtp[0].token, 738561);
    assert.equal(decLtp[0].ltp, 1228.8);
    assert.equal(decLtp[0].mode, 'ltp');

    const qPkt = Buffer.alloc(2 + 2 + 44);
    qPkt.writeUInt16BE(1, 0);
    qPkt.writeUInt16BE(44, 2);
    qPkt.writeUInt32BE(98049, 4);
    qPkt.writeInt32BE(41240, 8); // ltp 412.40
    qPkt.writeInt32BE(50, 12); // lastQty
    qPkt.writeInt32BE(41500, 16); // avg
    qPkt.writeInt32BE(1500000, 20); // vol
    qPkt.writeInt32BE(42485, 32); // open
    qPkt.writeInt32BE(42650, 36); // high
    qPkt.writeInt32BE(40850, 40); // low
    qPkt.writeInt32BE(42395, 44); // close
    const decQ = decodeKiteBinaryPacket(qPkt);
    assert.equal(decQ.length, 1);
    assert.equal(decQ[0].mode, 'quote');
    assert.equal(decQ[0].ltp, 412.4);
    assert.equal(decQ[0].close, 423.95);
    assert.equal(decQ[0].volume, 1500000);
    assert.equal(decQ[0].dayChg, -11.55);
    assert.deepEqual(decodeKiteBinaryPacket(Buffer.from([0x00, 0x05, 0x00, 0x2c, 0x01])), []);

    // 6. parseKiteDailyCandles converts Kite 1D ISO candles into sorted, deduplicated positive daily OHLCV bars
    const parsedDaily = kite.parseKiteDailyCandles([
      ['2026-12-23T00:00:00+0530', 1400, 1420, 1390, 1410, 500000],
      ['2026-12-22T00:00:00+0530', 1380, 1405, 1375, 1398, 420000],
      ['2026-12-23T00:00:00+0530', 1400, 1425, 1390, 1418, 550000], // duplicate date -> latest wins
      ['2026-12-24T00:00:00+0530', 0, 100, 90, 95, 100], // invalid 0 open -> dropped
      ['bad-date', 100, 105, 95, 102, 100], // invalid date -> dropped
    ]);
    assert.equal(parsedDaily.length, 2);
    assert.equal(parsedDaily[0].date, '2026-12-22');
    assert.equal(parsedDaily[1].date, '2026-12-23');
    assert.equal(parsedDaily[1].close, 1418);
    assert.equal(parsedDaily[1].volume, 550000);

    // 7. listIndianPortfolioTargets filters strictly to Indian equities and respects maxSymbols cap
    const inTargets = store.listIndianPortfolioTargets('', 25);
    assert.ok(Array.isArray(inTargets) && inTargets.length <= 25);
    assert.ok(inTargets.every((t) => !t.sym.endsWith('.US') && (t.exch === 'NSE' || t.exch === 'BSE')));
  });

  it('Wave F edge cases: nested withWriteTx savepoints, safeFxRate bounds, FX revaluation of signed MACD/refC1M, deletePaperPortfolio, sanitizeStoredIntradayCandles, Kite parsers/binary uint32 & CDS, parsePythonJsonTail, and Kite OAuth CSRF', async () => {
    const { withWriteTx } = await import('../db/connection.mjs');
    const { safeFxRate } = await import('../db/helpers.mjs');
    const { revalueAllPortfoliosForFx } = await import('../db/portfolioFx.mjs');
    const { sanitizeStoredIntradayCandles } = await import('../db/intraday.mjs');
    const { parseKiteTimestampMs, getKiteSessionDay, shiftIsoDate } = await import('../server/utils/kiteParsers.mjs');
    const { decodeKiteBinaryPacket } = await import('../server/utils/kiteTicker.mjs');
    const { parsePythonJsonTail } = await import('../server/utils/http.mjs');
    const { handleOAuthRoutes } = await import('../server/auth.mjs');
    const { signToken } = await import('../server/security.mjs');
    const { ADMIN_EMAILS, SESSION_COOKIE } = await import('../server/config.mjs');

    // 1. safeFxRate bounds [40, 200] + invalid input guards
    assert.equal(safeFxRate(88.5, 86), 88.5);
    assert.equal(safeFxRate(10, 86), 86);
    assert.equal(safeFxRate(500, 86), 86);
    assert.equal(safeFxRate(true, 86), 86);
    assert.equal(safeFxRate('', 86), 86);

    // 2. withWriteTx nested savepoint rollback isolates inner failure while keeping outer transaction intact
    const wfSub = `eval_wf_${crypto.randomBytes(4).toString('hex')}`;
    const wfIntraSym = `EVALWF${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    store.ensureUser(wfSub, { email: `${wfSub}@example.com`, name: 'Wave F Eval' });
    try {
      withWriteTx(() => {
        db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run(`wf_outer_${wfSub}`, 'ok');
        assert.throws(() => {
          withWriteTx(() => {
            db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run(`wf_inner_${wfSub}`, 'rollback');
            throw new Error('inner_abort');
          });
        }, /inner_abort/);
      });
      assert.equal(db.prepare('SELECT value FROM meta WHERE key = ?').get(`wf_outer_${wfSub}`)?.value, 'ok');
      assert.equal(db.prepare('SELECT value FROM meta WHERE key = ?').get(`wf_inner_${wfSub}`), undefined);

      // 3. revalueAllPortfoliosForFx scales US signed macd & refC1M cleanly while leaving IN untouched
      db.prepare(
        `INSERT OR REPLACE INTO user_portfolios (sub, as_of, cash, prices_updated_at, summary_json, sectors_json)
         VALUES (?, '2026-12-25', 0, '2026-12-25T00:00:00Z', ?, '[]')`
      ).run(wfSub, JSON.stringify({ usdInr: 80 }));
      db.prepare(
        `INSERT OR REPLACE INTO holdings (sub, sym, market, exch, currency, token, isin, name, sector, tier, qty, avg, ltp, close, avg_usd, ltp_usd, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, fundamentals_json, tech_json)
         VALUES (?, 'AAPL', 'US', 'NASDAQ', 'USD', 0, '', 'Apple', 'US Tech', 'A', 2, 16000, 16000, 16000, 200, 200, 32000, 32000, 0, 0, 0, 0, 64, '{}', ?)`
      ).run(wfSub, JSON.stringify({ s50: 15200, macd: -40, macdSig: -20, refC1M: 14400 }));
      db.prepare(
        `INSERT OR REPLACE INTO holdings (sub, sym, market, exch, currency, token, isin, name, sector, tier, qty, avg, ltp, close, avg_usd, ltp_usd, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, fundamentals_json, tech_json)
         VALUES (?, 'TCS', 'IN', 'NSE', 'INR', 0, '', 'TCS', 'IT', 'A', 5, 3500, 3600, 3580, 0, 0, 17500, 18000, 500, 2.86, 100, 0.56, 36, '{}', ?)`
      ).run(wfSub, JSON.stringify({ s50: 3450, macd: -15, refC1M: 3400 }));
      const fxOut = revalueAllPortfoliosForFx(88, { onlySub: wfSub, source: 'eval_wf' });
      assert.equal(fxOut.updatedUsers, 1);
      assert.equal(fxOut.updatedHoldings, 1);
      const pAfter = store.getPortfolio(wfSub);
      const aaplAfter = pAfter.holdings.find((h) => h.sym === 'AAPL');
      const tcsAfter = pAfter.holdings.find((h) => h.sym === 'TCS');
      assert.equal(aaplAfter.ltp, 17600);
      assert.equal(aaplAfter.tech.macd, -44, 'Signed negative MACD must scale with FX ratio');
      assert.equal(aaplAfter.tech.refC1M, 15840, 'refC1M anchor must scale with FX ratio');
      assert.equal(tcsAfter.ltp, 3600, 'Indian holding must remain untouched by FX revaluation');
      assert.equal(tcsAfter.tech.macd, -15);

      // 4. deletePaperPortfolio cascades cleanly and returns false for unknown ID
      const pfId = store.createPaperPortfolio(wfSub, { name: 'Delete Me Lab', initialCash: 100000 });
      store.openPaperTrade(wfSub, { portfolioId: pfId, sym: 'TCS', market: 'IN', side: 'BUY', qty: 5, entryPrice: 3500 });
      assert.equal(store.deletePaperPortfolio(wfSub, pfId), true);
      assert.equal(store.deletePaperPortfolio(wfSub, 'nonexistent_pf_id'), false);
      assert.equal(store.listPaperTrades(wfSub, pfId).length, 0);

      // 5. sanitizeStoredIntradayCandles cleans mid-bucket, 15:30 closing-tick, and after-hours candles from SQLite
      const t0915 = Date.parse('2026-12-24T09:15:00+05:30') / 1000;
      const t0917 = Date.parse('2026-12-24T09:17:00+05:30') / 1000;
      const t1525 = Date.parse('2026-12-24T15:25:00+05:30') / 1000;
      const t1530 = Date.parse('2026-12-24T15:30:00+05:30') / 1000;
      const t1535 = Date.parse('2026-12-24T15:35:00+05:30') / 1000;
      db.prepare(
        `INSERT INTO intraday_candles (sym, name, sector, ltp, prev_close, day_chg, day_pct, candles_json, days_json, updated_at)
         VALUES (?, 'Dirty', 'IT', 100, 99, 1, 1, ?, '["2026-12-24"]', ?)`
      ).run(
        wfIntraSym,
        JSON.stringify([
          { ts: t0915, o: 100, h: 102, l: 99, c: 101, v: 500 },
          { ts: t0917, o: 101, h: 103, l: 100, c: 102, v: 100 },
          { ts: t1525, o: 102, h: 104, l: 101, c: 103, v: 800 },
          { ts: t1530, o: 103, h: 103, l: 103, c: 103.5, v: 0 },
          { ts: t1535, o: 104, h: 104, l: 104, c: 104, v: 10 },
        ]),
        new Date().toISOString()
      );
      const sanRes = sanitizeStoredIntradayCandles();
      assert.ok(sanRes.cleaned >= 1);
      const cleanedRow = store.getIntradayCandleRow(wfIntraSym);
      assert.equal(cleanedRow.candles.length, 2);
      assert.deepEqual(cleanedRow.candles.map((c) => c.istTime), ['09:15', '15:25']);
      assert.equal(cleanedRow.candles[1].c, 103.5, '15:30 closing tick must fold into 15:25 candle while 15:35 is dropped');

      // 6. kiteParsers & decodeKiteBinaryPacket (uint32 volume > 2^31 + CDS 4-dec segment)
      assert.equal(shiftIsoDate('2026-03-01', -1), '2026-02-28');
      assert.equal(getKiteSessionDay(new Date('2026-12-25T00:00:00Z')), '2026-12-24'); // 05:30 IST < 06:00 -> prev day
      assert.equal(getKiteSessionDay(new Date('2026-12-25T01:00:00Z')), '2026-12-25'); // 06:30 IST >= 06:00 -> today
      assert.equal(parseKiteTimestampMs('2026-12-24 09:15:00'), Date.parse('2026-12-24T09:15:00+05:30'));
      assert.equal(Number.isNaN(parseKiteTimestampMs('2026-02-30T09:15:00+05:30')), true);

      const bigVolPkt = Buffer.alloc(2 + 2 + 44);
      bigVolPkt.writeUInt16BE(1, 0);
      bigVolPkt.writeUInt16BE(44, 2);
      bigVolPkt.writeUInt32BE((100 << 8) | 6, 4); // segment 6 (CDS, 4 decimals / 10,000)
      bigVolPkt.writeInt32BE(851250, 8); // 85.1250
      bigVolPkt.writeUInt32BE(3_000_000_000, 12); // uint32 lastQty > 2^31
      bigVolPkt.writeInt32BE(851000, 16); // avg
      bigVolPkt.writeUInt32BE(3_500_000_000, 20); // uint32 volume > 2^31
      bigVolPkt.writeInt32BE(850000, 32); // open
      bigVolPkt.writeInt32BE(852000, 36); // high
      bigVolPkt.writeInt32BE(849000, 40); // low
      bigVolPkt.writeInt32BE(850000, 44); // close
      const decCds = decodeKiteBinaryPacket(bigVolPkt);
      assert.equal(decCds.length, 1);
      assert.equal(decCds[0].ltp, 85.125);
      assert.equal(decCds[0].lastQty, 3_000_000_000);
      assert.equal(decCds[0].volume, 3_500_000_000);

      // 7. parsePythonJsonTail extracts final JSON object even after noisy log lines
      const parsedTail = parsePythonJsonTail('WARNING: urllib3 retry\nLoading...\n{"ok":true,"count":42}\n');
      assert.deepEqual(parsedTail, { ok: true, data: { ok: true, count: 42 } });
      assert.deepEqual(parsePythonJsonTail('only plain text warnings\nno json here'), { ok: false, data: null });

      // 8. Kite OAuth callback rejects missing CSRF state even for authenticated admin session
      const adminEmail = [...ADMIN_EMAILS][0] || '';
      if (adminEmail) {
        const adminTok = signToken({ sub: wfSub, email: adminEmail, name: 'Admin', isAdmin: true }, 300);
        const req = Readable.from([]);
        req.method = 'GET';
        req.headers = { host: 'localhost:5179', cookie: `${SESSION_COOKIE}=${adminTok}` };
        req.socket = { remoteAddress: '127.0.0.1' };
        let statusCode = 200;
        const headers = {};
        const res = {
          get statusCode() { return statusCode; },
          set statusCode(v) { statusCode = v; },
          setHeader(k, v) { headers[k.toLowerCase()] = v; },
          end() {},
        };
        const handled = await handleOAuthRoutes(
          req, res,
          new URL('http://localhost:5179/auth/kite/callback?status=success&request_token=AbCdEf1234567890XyZ'),
          { origin: 'http://localhost:5179', secure: false }
        );
        assert.equal(handled, true);
        assert.equal(statusCode, 302);
        assert.ok(String(headers.location || '').includes('kite_error='), `Missing state must redirect with kite_error: ${headers.location}`);
      }

      // 9. Pass 2 regressions: safeFxRate allowUnity (fxRate=1 Paper Lab USD reads), nested withWriteTx for saveWatchlist/revalueFx/purgeIntraday,
      //    .US checklist/alert/trailingStop isolation, open-trade delete cash reconciliation, cleanSym/revokeUserSessions/upsertUserBroker/webhookHost
      const { cleanSym } = await import('../db/helpers.mjs');
      const { disconnectKiteSseClientsForUser } = await import('../server/utils/kiteTicker.mjs');
      assert.equal(safeFxRate(1, 86, { allowUnity: true }), 1);
      assert.equal(safeFxRate(true, 86, { allowUnity: true }), 86);
      assert.equal(cleanSym(true), '');
      assert.equal(cleanSym(123), '');
      assert.equal(cleanSym(['TCS']), '');
      assert.equal(disconnectKiteSseClientsForUser(wfSub), 0);

      // Native-USD fxRate=1 US index reads must NOT be scaled 86x
      const usFxSym = `EVALFX${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const nowIsoP2 = new Date().toISOString();
      try {
        db.prepare(
          `INSERT INTO us_index_stocks (sym, name, exch, sector, industry, in_nasdaq100, in_sp500, ltp_usd, close_usd, day_chg_usd, day_pct, fundamentals_json, tech_json, updated_at, prices_updated_at)
           VALUES (?, 'FX Unity Co', 'NASDAQ', 'Tech', 'Software', 1, 1, 200, 198, 2, 1.01, '{}', ?, ?, ?)`
        ).run(usFxSym, JSON.stringify({ sl: 185, s1: 190, r1: 215, rsi: 55 }), nowIsoP2, nowIsoP2);
        db.prepare(
          `INSERT INTO us_index_charts (sym, series_json, updated_at) VALUES (?, ?, ?)`
        ).run(usFxSym, JSON.stringify([['2026-12-24', 200, 195, 205, 190, 198, 202, 197]]), nowIsoP2);
        const uStock = store.getUsIndexStockBySym(usFxSym, 1);
        assert.equal(uStock.ltp, 200, 'getUsIndexStockBySym(sym, 1) must preserve native USD price (not 86x)');
        assert.equal(uStock.tech.sl, 185, 'getUsIndexStockBySym(sym, 1) must preserve native USD stop-loss');
        assert.equal(uStock.series[0][1], 200, 'getUsIndexChart(sym, 1) must preserve native USD series');
        const uList = store.getUsIndexStocks('ALL', 1);
        const uRow = uList.find((x) => x.sym === usFxSym);
        assert.equal(uRow?.ltp, 200);
        assert.equal(uRow?.tech?.r1, 215);
        // Whitespace-padded .US lookup must trim before stripping .US
        const uWs = store.getUsIndexQuoteBySym(` ${usFxSym}.US `, 1);
        assert.equal(uWs?.ltp, 200, 'getUsIndexQuoteBySym must trim whitespace before stripping .US');
        const uWsCh = store.getUsIndexChart(` ${usFxSym}.US `, 1);
        assert.equal(uWsCh.length, 1, 'getUsIndexChart must trim whitespace before stripping .US');
      } finally {
        db.prepare('DELETE FROM us_index_stocks WHERE sym = ?').run(usFxSym);
        db.prepare('DELETE FROM us_index_charts WHERE sym = ?').run(usFxSym);
      }

      // Seed a stale intraday trade book row for wfSub so nested purge actually exercises withWriteTx savepoint
      db.prepare(
        `INSERT INTO intraday_trade_book
           (id, sub, trade_date, symbol, strategy_id, strategy_name, signal, is_reversal, candle_ts, candle_time_ist, price, stop_loss, target, reason, status, created_at, updated_at)
         VALUES (?, ?, '2020-01-01', 'RELIANCE', 'vwap_ema', 'VWAP + EMA', 'BUY', 0, 1577850000, '09:30', 1000, 990, 1020, 'test', 'OPEN', '2020-01-01T04:00:00.000Z', '2020-01-01T04:00:00.000Z')`
      ).run(`itb_wf_${wfSub}`, wfSub);

      // Nested withWriteTx around saveWatchlist, revalueAllPortfoliosForFx, and purgeExpiredIntradayTradeBook
      withWriteTx(() => {
        const wlOut = store.saveWatchlist(wfSub, [{ sym: 'NVDA', market: 'US', exch: 'NSE', status: 'pending_fetch' }]);
        assert.equal(wlOut.items[0].exch, 'NASDAQ', 'US watchlist item must never persist Indian exch NSE');
        revalueAllPortfoliosForFx(87, { onlySub: wfSub, source: 'nested_tx' });
        const pRes = store.purgeExpiredIntradayTradeBook(new Date(), { sub: wfSub });
        assert.equal(pRes.purgedCount, 1, 'Nested purgeExpiredIntradayTradeBook must purge seeded stale row');
      });

      // Dual-market .US conviction checklist isolation when market omitted
      store.upsertConvictionChecklist(wfSub, { sym: 'HAL', market: 'IN', thesisNote: 'IN HAL' });
      store.upsertConvictionChecklist(wfSub, { sym: 'HAL.US', thesisNote: 'US HAL inferred' });
      const usOnlyChk = store.listConvictionChecklists(wfSub, 'HAL.US');
      assert.equal(usOnlyChk.length, 1);
      assert.equal(usOnlyChk[0].market, 'US');
      assert.equal(usOnlyChk[0].sym, 'HAL');
      assert.equal(store.deleteConvictionChecklist(wfSub, 'HAL.US'), true);
      assert.equal(store.listConvictionChecklists(wfSub, 'HAL', 'IN').length, 1, 'Deleting HAL.US must preserve IN:HAL checklist');

      // Dual-market .US dedup in createAlert & upsertTrailingStop
      const al1 = store.createAlert(wfSub, { sym: 'HAL.US', market: 'US', kind: 'price_below', threshold: 25 });
      const al2 = store.createAlert(wfSub, { sym: 'HAL', market: 'US', kind: 'price_below', threshold: 25 });
      assert.equal(al1, al2, 'HAL.US and HAL (US) alerts must deduplicate to the same row');
      store.upsertTrailingStop(wfSub, { sym: 'HAL.US', market: 'US', mode: 'pct', param: 10, peakPrice: 30 });
      store.upsertTrailingStop(wfSub, { sym: 'HAL', market: 'US', mode: 'pct', param: 12, peakPrice: 32 });
      const halTs = store.listTrailingStops(wfSub).filter((t) => t.market === 'US' && (t.sym === 'HAL' || t.sym === 'HAL.US'));
      assert.equal(halTs.length, 1, 'HAL.US and HAL (US) trailing stops must not create duplicate rows');
      assert.equal(halTs[0].sym, 'HAL');

      // Deleting OR closing an open paper trade after a zero-floor short clamp must NOT mint phantom cash
      const pfClamp = store.createPaperPortfolio(wfSub, { name: 'Clamp Guard', initialCash: 100000 });
      const tOpenA = store.openPaperTrade(wfSub, { portfolioId: pfClamp, sym: 'TCS', market: 'IN', side: 'BUY', qty: 20, entryPrice: 1000 });
      const tOpenC = store.openPaperTrade(wfSub, { portfolioId: pfClamp, sym: 'HDFCBANK', market: 'IN', side: 'BUY', qty: 10, entryPrice: 1000 });
      const tShortB = store.openPaperTrade(wfSub, { portfolioId: pfClamp, sym: 'INFY', market: 'IN', side: 'SELL', qty: 50, entryPrice: 1000 });
      assert.equal(typeof tOpenA, 'string');
      assert.equal(typeof tOpenC, 'string');
      assert.equal(typeof tShortB, 'string');
      store.closePaperTrade(wfSub, tShortB, 5000); // -200,000 loss -> cash clamps to 0
      assert.equal(store.closePaperTrade(wfSub, tOpenC, 1000), true); // 0% P&L close must keep cash at 0
      assert.equal(store.listPaperPortfolios(wfSub).find((p) => p.id === pfClamp).cash, 0, 'Closing open BUY after deep short clamp must NOT mint phantom cash');
      assert.equal(store.deletePaperTrade(wfSub, tOpenA), true);
      const pfAfterDel = store.listPaperPortfolios(wfSub).find((p) => p.id === pfClamp);
      assert.equal(pfAfterDel.cash, 0, 'Deleting open trade after deep short clamp must keep cash at 0 (no phantom cash)');

      // Triggered alert must not block creating a new armed alert with the same parameters
      store.updateAlertTrigger(wfSub, al1, '2026-12-25T10:00:00.000Z', 24.5);
      const al3 = store.createAlert(wfSub, { sym: 'HAL.US', market: 'US', kind: 'price_below', threshold: 25 });
      assert.notEqual(al3, al1, 'Triggered alert must not swallow a newly created armed alert');

      // Dual-market .US inference & stripping in openPaperTrade & createEarningsNote
      const pfUsNorm = store.createPaperPortfolio(wfSub, { name: 'US Norm', initialCash: 500000 });
      const ptUsNorm = store.openPaperTrade(wfSub, { portfolioId: pfUsNorm, sym: 'HAL.US', side: 'BUY', qty: 5, entryPrice: 30, fxRate: 86 });
      assert.equal(typeof ptUsNorm, 'string');
      const ptRow = db.prepare('SELECT sym, market, entry_fx_rate FROM paper_trades WHERE id = ?').get(ptUsNorm);
      assert.equal(ptRow.sym, 'HAL');
      assert.equal(ptRow.market, 'US');
      assert.equal(ptRow.entry_fx_rate, 86);
      const enUsId = store.createEarningsNote(wfSub, { sym: 'HAL.US', quarter: 'Q3', verdict: 'beat' });
      const enRow = db.prepare('SELECT sym, market FROM earnings_notes WHERE id = ?').get(enUsId);
      assert.equal(enRow.sym, 'HAL');
      assert.equal(enRow.market, 'US');

      // revokeUserSessions rejects boolean true, upsertUserBroker refreshes updatedAt, webhookHost & secrets preserved on whitespace
      const revTs = store.revokeUserSessions(wfSub, true);
      assert.ok(revTs > 1_700_000_000_000, `revokeUserSessions(sub, true) must use Date.now(), got ${revTs}`);
      const br1 = store.upsertUserBroker(wfSub, 'zerodha', { connected: true, status: 'ready', updatedAt: '2020-01-01T00:00:00.000Z' });
      const br2 = store.upsertUserBroker(wfSub, 'zerodha', { holdingsCount: 5 });
      assert.notEqual(br2.updatedAt, br1.updatedAt, 'Partial upsertUserBroker must refresh updatedAt');
      store.saveNotificationChannels(wfSub, { webhookUrl: 'https://hooks.example.com/abc', webhookHost: 'https://hooks.example.com', telegramBotToken: '123456:ABCDEF' });
      const whUp = store.saveNotificationChannels(wfSub, { webhookUrl: 'enc:v2:fake:cipher:tag' });
      assert.equal(whUp.webhookHost, 'https://hooks.example.com', 'Upgrading encrypted webhookUrl must preserve webhookHost');
      const wsPreserve = store.saveNotificationChannels(wfSub, { webhookUrl: '   ', telegramBotToken: '   ', whatsappSecret: '   ' });
      assert.equal(wsPreserve.webhookHost, 'https://hooks.example.com', 'Whitespace-only webhookUrl must not wipe saved webhook');
      assert.equal(wsPreserve.hasTelegramToken, true, 'Whitespace-only telegramBotToken must not wipe saved token');

      // Non-admin getKiteStatus must never leak admin userId or userName
      const { getKiteStatus } = await import('../server/utils/kiteConnect.mjs');
      const nonAdminKite = getKiteStatus({ isAdmin: false });
      assert.equal(nonAdminKite.userId, '', 'Non-admin getKiteStatus must not expose admin Zerodha userId');
      assert.equal(nonAdminKite.userName, '', 'Non-admin getKiteStatus must not expose admin Zerodha userName');

      // 10. Pass 4 regressions: isStrictIsoDate/safeDate non-string guard, backup paper cash reconciliation,
      //     openPaperTrade no orphan default sandbox on insufficient cash, FX revalue bare IN watchlist protection,
      //     updateUserProfile deep clone, .US inference in createClosedTrade/createCashflow/createTaxLot/adjustLotsForCorporateAction,
      //     POST /api/market/indicators/audit admin-only 403 & non-admin health redaction, Kite HTML 200 rejection
      const { isStrictIsoDate, safeDate } = await import('../db/helpers.mjs');
      assert.equal(isStrictIsoDate(['2026-12-25']), false);
      assert.equal(safeDate(['2026-12-25'], '2026-01-01'), '2026-01-01');

      // Rejected openPaperTrade (>10L default cash) must NOT leak an orphan default paper portfolio
      const pfOrphanSub = `eval_p4_orf_${crypto.randomBytes(3).toString('hex')}`;
      store.ensureUser(pfOrphanSub, { email: `${pfOrphanSub}@example.com`, name: 'P4 Orphan' });
      try {
        const rejOrder = store.openPaperTrade(pfOrphanSub, { sym: 'TCS', market: 'IN', side: 'BUY', qty: 500, entryPrice: 4000 });
        assert.equal(rejOrder?.status, 400, 'Oversized order must return 400 error');
        assert.match(String(rejOrder?.error || ''), /Insufficient sandbox cash/i);
        assert.equal(store.listPaperPortfolios(pfOrphanSub).length, 0, 'Rejected openPaperTrade must not leak orphan default sandbox');

        // Backup restore must reconcile paper_portfolios.cash against restored trades
        store.restoreUserBackupData(pfOrphanSub, {
          version: 1,
          paperPortfolios: [{ id: 'old_pf_1', name: 'Restored Lab', initialCash: 100000, cash: 999999 }],
          paperTrades: [
            { portfolioId: 'old_pf_1', sym: 'TCS', market: 'IN', side: 'BUY', qty: 10, entryPrice: 3000, status: 'open', entryDate: '2026-12-20' },
          ],
        });
        const restoredPfs = store.listPaperPortfolios(pfOrphanSub);
        assert.equal(restoredPfs.length, 1);
        assert.equal(restoredPfs[0].cash, 70000, 'restoreUserBackupData must reconcile paper portfolio cash to initialCash - openCost');

        // revalueAllPortfoliosForFx must NOT rescale untagged bare IN watchlist chart when user also holds <SYM>.US
        db.prepare(
          `INSERT OR REPLACE INTO user_portfolios (sub, as_of, cash, prices_updated_at, summary_json, sectors_json)
           VALUES (?, '2026-12-25', 0, '2026-12-25T00:00:00Z', ?, '[]')`
        ).run(pfOrphanSub, JSON.stringify({ usdInr: 80 }));
        db.prepare(
          `INSERT OR REPLACE INTO holdings (sub, sym, market, exch, currency, token, isin, name, sector, tier, qty, avg, ltp, close, avg_usd, ltp_usd, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, fundamentals_json, tech_json)
           VALUES (?, 'HAL.US', 'US', 'NYSE', 'USD', 0, '', 'Halliburton', 'Energy', 'B', 1, 2400, 2400, 2400, 30, 30, 2400, 2400, 0, 0, 0, 0, 100, '{}', '{}')`
        ).run(pfOrphanSub);
        store.saveWatchlist(pfOrphanSub, [{ sym: 'HAL', market: 'IN', exch: 'NSE', status: 'ready', ltp: 4200 }]);
        db.prepare(`INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES (?, 'HAL', '', ?)`).run(
          pfOrphanSub, JSON.stringify([['2026-12-24', 4200]])
        );
        revalueAllPortfoliosForFx(100, { onlySub: pfOrphanSub, source: 'p4_eval' });
        const halInCh = JSON.parse(db.prepare(`SELECT series_json FROM user_charts WHERE sub = ? AND sym = 'HAL' AND market = ''`).get(pfOrphanSub).series_json);
        assert.equal(halInCh[0][1], 4200, 'Suffixed HAL.US holding must not rescale untagged bare IN watchlist chart');

        // updateUserProfile returns deep-cloned scoringProfile weights (external mutation must not corrupt cache)
        const prof1 = store.updateUserProfile(pfOrphanSub, { settings: { scoringProfile: { preset: 'custom', weights: { valuation: 20, profitability: 20, growth: 15, balanceSheet: 5, trend: 20, momentum: 20 } } } });
        prof1.settings.scoringProfile.weights.valuation = 999;
        const prof2 = store.ensureUser(pfOrphanSub);
        assert.notEqual(prof2.settings.scoringProfile.weights.valuation, 999, 'updateUserProfile must return deep-cloned scoringProfile');

        // .US inference in createClosedTrade, createCashflow, createTaxLot & adjustLotsForCorporateAction
        const ctId = store.createClosedTrade(pfOrphanSub, { sym: 'HAL.US', qty: 2, buyPrice: 2400, sellPrice: 2600 });
        const ctRow = db.prepare('SELECT sym, market FROM closed_trades WHERE id = ?').get(ctId);
        assert.equal(ctRow.sym, 'HAL');
        assert.equal(ctRow.market, 'US');
        const cfId = store.createCashflow(pfOrphanSub, { sym: 'HAL.US', type: 'dividend', amount: 150 });
        const cfRow = db.prepare('SELECT sym, market FROM cashflows WHERE id = ?').get(cfId);
        assert.equal(cfRow.sym, 'HAL');
        assert.equal(cfRow.market, 'US');
        const tlId = store.createTaxLot(pfOrphanSub, { sym: 'TITAN.US', buyDate: '2026-01-10', qty: 4, buyPrice: 8600 });
        const tlRow = db.prepare('SELECT sym, market FROM tax_lots WHERE id = ?').get(tlId);
        assert.equal(tlRow.sym, 'TITAN.US');
        assert.equal(tlRow.market, 'US');
        const adjUs = store.adjustLotsForCorporateAction(pfOrphanSub, { sym: 'TITAN.US', actionType: 'split', ratioNew: 2, ratioOld: 1 });
        assert.equal(adjUs.adjustedCount, 1, 'adjustLotsForCorporateAction must infer market=US for .US sym');
      } finally {
        store.deleteUserAccount(pfOrphanSub);
      }

      // POST /api/market/indicators/audit must return 403 for non-admin; GET health must redact holdingsCount & private issues
      const invokeMkt = async (method, urlPath, isAdminFlag = false) => {
        const req = Readable.from(method === 'POST' ? [Buffer.from('{}')] : []);
        req.method = method;
        req.headers = { 'content-type': 'application/json', host: '127.0.0.1:5179' };
        req.socket = { remoteAddress: '127.0.0.1' };
        let statusCode = 200;
        let out = '';
        const res = {
          get statusCode() { return statusCode; },
          set statusCode(v) { statusCode = v; },
          setHeader() {},
          end(s) { out = String(s || ''); },
        };
        const { ADMIN_EMAILS: admSet } = await import('../server/config.mjs');
        const admEmail = [...admSet][0] || '';
        const session = isAdminFlag && admEmail
          ? { sub: wfSub, profile: { email: admEmail }, isAdmin: true }
          : { sub: wfSub, profile: { email: 'nonadmin@example.com' }, isAdmin: false };
        await handleMarketRoutes(req, res, new URL(`http://127.0.0.1:5179${urlPath}`), { sub: wfSub, session });
        return { status: statusCode, json: JSON.parse(out || '{}') };
      };
      const nonAdmAudit = await invokeMkt('POST', '/api/market/indicators/audit', false);
      assert.equal(nonAdmAudit.status, 403, 'POST /api/market/indicators/audit must reject non-admin with 403');
      const nonAdmHealth = await invokeMkt('GET', '/api/market/indicators/health', false);
      assert.equal(nonAdmHealth.status, 200);
      assert.equal(nonAdmHealth.json.health?.holdingsCount, null, 'Non-admin health response must redact holdingsCount');
      assert.ok((nonAdmHealth.json.health?.checks || []).every((c) => Array.isArray(c.issues) && c.issues.length === 0), 'Non-admin health must redact raw issues list');

      // 11. Pass 5 regressions: rollback epoch on getDbVersionToken, cache clone isolation,
      //     FX bare US chart candidate priority, pre-08:30 IST watermark, backup strict snapshot day,
      //     saveNotificationChannels null coercion, Kite Ticker non-admin redaction, tax-lot adjust .US inference
      const { getDbVersionToken } = await import('../db/connection.mjs');
      const { getKiteTickerStatus } = await import('../server/utils/kiteTicker.mjs');
      const { handleAnalyticsRoutes } = await import('../server/routes/analytics.mjs');

      // withWriteTx rollback advances getDbVersionToken()
      let tokInside = '';
      assert.throws(() => {
        withWriteTx(() => {
          db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(`p5_rb_${wfSub}`, '1');
          tokInside = getDbVersionToken();
          throw new Error('force_rb_p5');
        });
      }, /force_rb_p5/);
      assert.notEqual(getDbVersionToken(), tokInside, 'getDbVersionToken must advance after withWriteTx rollback');

      // Cache clone isolation across index status, intraday pull meta, canonical map, and user pricesStatus.markets
      const idxSt1 = store.getIndexStatus();
      idxSt1.total = -999;
      assert.notEqual(store.getIndexStatus().total, -999, 'getIndexStatus must return cloned object');
      const usSt1 = store.getUsIndexStatus();
      usSt1.total = -999;
      assert.notEqual(store.getUsIndexStatus().total, -999, 'getUsIndexStatus must return cloned object');
      const pm1 = store.getIntradayPullMeta();
      pm1.retainedDays.push('1999-01-01');
      assert.equal(store.getIntradayPullMeta().retainedDays.includes('1999-01-01'), false, 'getIntradayPullMeta must clone retainedDays');
      const cm1 = store.getCanonicalInstrumentMap();
      const firstK = cm1.keys().next().value;
      if (firstK) {
        cm1.get(firstK).score = -999;
        cm1.clear();
        assert.ok(store.getCanonicalInstrumentMap().size > 0 && store.getCanonicalInstrumentMap().get(firstK).score !== -999, 'getCanonicalInstrumentMap must return isolated clone');
      }

      // Non-admin Kite Ticker status redacts clientCount, ticksReceived, subscribedCount
      const nonAdmTicker = getKiteTickerStatus({ isAdmin: false });
      assert.equal(nonAdmTicker.clientCount, null);
      assert.equal(nonAdmTicker.ticksReceived, 0);
      assert.equal(nonAdmTicker.subscribedCount, 0);

      // Isolated Pass 5 user checks: bare US FX chart priority, pre-08:30 watermark, backup bad snapshot day, null channel fields, tax-lot .US route
      const p5Sub = `eval_p5_${crypto.randomBytes(3).toString('hex')}`;
      store.ensureUser(p5Sub, { email: `${p5Sub}@example.com`, name: 'P5 Eval' });
      try {
        // pricesStatus.markets deep clone
        store.setUserPricesStatus(p5Sub, { markets: ['IN', 'US'], count: 2 });
        const uClone = store.ensureUser(p5Sub);
        uClone.pricesStatus.markets.push('POISON');
        assert.deepEqual(store.ensureUser(p5Sub).pricesStatus.markets, ['IN', 'US'], 'cloneProfile must deep-clone pricesStatus.markets');

        // Bare US holding FX revaluation must prefer HAL.US over legacy untagged bare HAL
        db.prepare(
          `INSERT OR REPLACE INTO user_portfolios (sub, as_of, cash, prices_updated_at, summary_json, sectors_json)
           VALUES (?, '2026-12-25', 0, '2026-12-25T00:00:00Z', ?, '[]')`
        ).run(p5Sub, JSON.stringify({ usdInr: 80 }));
        db.prepare(
          `INSERT OR REPLACE INTO holdings (sub, sym, market, exch, currency, token, isin, name, sector, tier, qty, avg, ltp, close, avg_usd, ltp_usd, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, fundamentals_json, tech_json)
           VALUES (?, 'HAL', 'US', 'NYSE', 'USD', 0, '', 'Halliburton', 'Energy', 'B', 1, 2400, 2400, 2400, 30, 30, 2400, 2400, 0, 0, 0, 0, 100, '{}', '{}')`
        ).run(p5Sub);
        db.prepare(`INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES (?, 'HAL', '', ?)`).run(p5Sub, JSON.stringify([['2026-12-24', 4200]]));
        db.prepare(`INSERT OR REPLACE INTO user_charts (sub, sym, market, series_json) VALUES (?, 'HAL.US', 'US', ?)`).run(p5Sub, JSON.stringify([['2026-12-24', 2400]]));
        revalueAllPortfoliosForFx(100, { onlySub: p5Sub, source: 'p5_eval' });
        const bareHalCh = JSON.parse(db.prepare(`SELECT series_json FROM user_charts WHERE sub = ? AND sym = 'HAL'`).get(p5Sub).series_json);
        const tagHalCh = JSON.parse(db.prepare(`SELECT series_json FROM user_charts WHERE sub = ? AND sym = 'HAL.US'`).get(p5Sub).series_json);
        assert.equal(bareHalCh[0][1], 4200, 'Legacy bare HAL chart must stay untouched when HAL.US exists');
        assert.equal(tagHalCh[0][1], 3000, 'Tagged HAL.US chart must rescale with FX 80->100');

        // Pre-08:30 IST watermark (D) must suppress cleared D-1 signals
        const pre0830 = new Date('2026-12-25T02:00:00.000Z'); // 07:30 IST on 2026-12-25
        store.clearIntradayTradeBook(p5Sub, { recordWatermark: true, nowDate: pre0830 });
        const dMinus1Ts = Math.floor(Date.parse('2026-12-24T10:00:00+05:30') / 1000);
        store.syncIntradayTradeBookForUser(p5Sub, [{
          tradeDate: '2026-12-24', symbol: 'TCS', strategyId: 'vwap_ema', strategyName: 'VWAP + EMA',
          signal: 'BUY', candleTs: dMinus1Ts, candleTimeIst: '10:00', price: 3500, stopLoss: 3450, target: 3600, reason: 'test',
        }], { nowDate: pre0830 });
        assert.equal(store.listIntradayTradeBook(p5Sub, { nowDate: pre0830 }).items.length, 0, 'Pre-08:30 watermark on day D must suppress D-1 cleared signals');

        // Backup restore must skip invalid non-ISO snapshot day ('2026-02-31')
        const bRes = store.restoreUserBackupData(p5Sub, {
          version: 1,
          snapshots: [{ day: '2026-02-31', totalValue: 999999 }, { day: '2026-12-20', totalValue: 100000 }],
        });
        assert.equal(bRes.snapshots, 1, 'restoreUserBackupData must skip non-ISO 2026-02-31 snapshot');

        // saveNotificationChannels(sub, { email: null, telegramChatId: null }) must clear to '' (not 'null')
        store.saveNotificationChannels(p5Sub, { email: 'a@b.com', telegramChatId: '12345' });
        const chNull = store.saveNotificationChannels(p5Sub, { email: null, telegramChatId: null });
        assert.equal(chNull.email, '');
        assert.equal(chNull.telegramChatId, '');

        // POST /api/analytics/tax-lots/adjust-action with .US sym and omitted market infers US
        store.createTaxLot(p5Sub, { sym: 'TITAN.US', buyDate: '2026-01-10', qty: 4, buyPrice: 8600 });
        const reqAdj = Readable.from([Buffer.from(JSON.stringify({ sym: 'TITAN.US', actionType: 'split', ratioNew: 2, ratioOld: 1, effectiveDate: '2026-12-20' }))]);
        reqAdj.method = 'POST';
        reqAdj.headers = { 'content-type': 'application/json', host: '127.0.0.1:5179' };
        reqAdj.socket = { remoteAddress: '127.0.0.1' };
        let adjStatus = 200;
        let adjOut = '';
        const resAdj = {
          get statusCode() { return adjStatus; },
          set statusCode(v) { adjStatus = v; },
          setHeader() {},
          end(s) { adjOut = String(s || ''); },
        };
        await handleAnalyticsRoutes(reqAdj, resAdj, new URL('http://127.0.0.1:5179/api/analytics/tax-lots/adjust-action'), { sub: p5Sub });
        assert.equal(adjStatus, 200);
        assert.equal(JSON.parse(adjOut).adjustedCount, 1, 'adjust-action route must infer market=US for .US sym');

        // 13. Pass 6 regressions (Layers 1 & 2):
        // (a) getRebalanceTargets must NOT leak mutable DEFAULT_REBALANCE_TARGETS.sectors across users
        const rb1 = store.getRebalanceTargets(p5Sub);
        rb1.sectors.IT = 99;
        assert.deepEqual(store.getRebalanceTargets(`${p5Sub}_other`).sectors, {}, 'getRebalanceTargets must return fresh sectors object');

        // (b) clearIntradayTradeBook with stale prior-day row must clamp wmDate >= todayIst so today's pre-clear signals stay suppressed
        const clearDay = new Date('2026-12-25T04:00:00.000Z'); // 09:30 IST on 2026-12-25
        db.prepare(
          `INSERT INTO intraday_trade_book (id, sub, trade_date, symbol, strategy_id, strategy_name, signal, candle_ts, candle_time_ist, price, status, created_at, updated_at)
           VALUES (?, ?, '2026-12-24', 'TCS', 'vwap_ema', 'VWAP + EMA', 'BUY', ?, '10:00', 3500, 'OPEN', '2026-12-24T04:30:00Z', '2026-12-24T04:30:00Z')`
        ).run(`stale_${crypto.randomBytes(3).toString('hex')}`, p5Sub, Math.floor(Date.parse('2026-12-24T10:00:00+05:30') / 1000));
        store.clearIntradayTradeBook(p5Sub, { recordWatermark: true, nowDate: clearDay });
        const todayPreClearTs = Math.floor(Date.parse('2026-12-25T09:20:00+05:30') / 1000);
        store.syncIntradayTradeBookForUser(p5Sub, [{
          tradeDate: '2026-12-25', symbol: 'TCS', strategyId: 'vwap_ema', strategyName: 'VWAP + EMA',
          signal: 'BUY', candleTs: todayPreClearTs, candleTimeIst: '09:20', price: 3510, stopLoss: 3460, target: 3610, reason: 'pre-clear',
        }, {
          tradeDate: '2026-02-31', symbol: 'TCS', strategyId: 'vwap_ema', strategyName: 'VWAP + EMA',
          signal: 'BUY', candleTs: todayPreClearTs + 900, candleTimeIst: '09:35', price: 3510, stopLoss: 3460, target: 3610, reason: 'invalid-date',
        }], { nowDate: clearDay });
        assert.equal(store.listIntradayTradeBook(p5Sub, { nowDate: clearDay }).items.length, 0, 'Clamped wmDate must suppress today pre-clear signals and reject invalid 2026-02-31 tradeDate');

        // (c) saveIndicatorSyncMeta must ignore invalid calendar date 2026-02-31
        const prevSyncMeta = store.getIndicatorSyncMeta();
        try {
          store.saveIndicatorSyncMeta({ inLastScheduledDay: '2026-02-31' });
          assert.notEqual(store.getIndicatorSyncMeta().inLastScheduledDay, '2026-02-31', 'saveIndicatorSyncMeta must reject 2026-02-31');
        } finally {
          if (prevSyncMeta.inLastScheduledDay) store.saveIndicatorSyncMeta({ inLastScheduledDay: prevSyncMeta.inLastScheduledDay });
        }

        // (d) Explicit .US symbols submitted with default market:'IN' must be coerced to market:'US' across analytics/wealth/portfolio routes
        const { handleWealthRoutes } = await import('../server/routes/wealth.mjs');
        const { handlePortfolioRoutes } = await import('../server/routes/portfolio.mjs');
        const mockReq = (method, payload) => {
          const r = Readable.from(payload !== undefined ? [Buffer.from(JSON.stringify(payload))] : []);
          r.method = method;
          r.headers = { 'content-type': 'application/json', host: '127.0.0.1:5179' };
          r.socket = { remoteAddress: '127.0.0.1' };
          return r;
        };
        const mockRes = () => {
          let code = 200;
          let bodyStr = '';
          return {
            get statusCode() { return code; },
            set statusCode(v) { code = v; },
            setHeader() {},
            end(s) { bodyStr = String(s || ''); },
            json() { return JSON.parse(bodyStr || '{}'); },
          };
        };
        const resLot6 = mockRes();
        await handleAnalyticsRoutes(mockReq('POST', { sym: 'NVDA.US', market: 'IN', buyDate: '2026-02-01', qty: 3, buyPrice: 12000 }), resLot6, new URL('http://127.0.0.1:5179/api/analytics/tax-lots'), { sub: p5Sub });
        assert.equal(resLot6.statusCode, 200);
        const nvdaLot = store.listTaxLots(p5Sub).find((l) => l.sym === 'NVDA.US');
        assert.equal(nvdaLot?.market, 'US', 'POST /api/analytics/tax-lots must coerce .US sym + market:IN to market:US');

        const resAdj6 = mockRes();
        await handleAnalyticsRoutes(mockReq('POST', { sym: 'TITAN.US', market: 'IN', actionType: 'split', ratioNew: 2, ratioOld: 1, effectiveDate: '2026-12-21' }), resAdj6, new URL('http://127.0.0.1:5179/api/analytics/tax-lots/adjust-action'), { sub: p5Sub });
        assert.equal(resAdj6.statusCode, 200);
        assert.equal(resAdj6.json().adjustedCount, 1, 'adjust-action with sym:TITAN.US + market:IN must adjust US lots');

        const resTrd6 = mockRes();
        await handleWealthRoutes(mockReq('POST', { sym: 'HAL.US', market: 'IN', qty: 2, buyPrice: 2400, sellPrice: 2600, buyDate: '2026-01-10', sellDate: '2026-06-10' }), resTrd6, new URL('http://127.0.0.1:5179/api/wealth/trades'), { sub: p5Sub });
        assert.equal(resTrd6.statusCode, 200);
        const halTrd = store.listClosedTrades(p5Sub).find((t) => t.sym === 'HAL');
        assert.equal(halTrd?.market, 'US', 'POST /api/wealth/trades must coerce HAL.US + market:IN to market:US');

        // (e) createAutoAlerts deduplicates legacy NVDA.US alert against bare US NVDA holding
        db.prepare(
          `INSERT OR REPLACE INTO holdings (sub, sym, market, exch, currency, token, isin, name, sector, tier, qty, avg, ltp, close, avg_usd, ltp_usd, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, fundamentals_json, tech_json)
           VALUES (?, 'NVDA', 'US', 'NASDAQ', 'USD', 0, '', 'NVIDIA', 'Tech', 'A', 5, 10000, 12000, 11800, 116, 140, 50000, 60000, 10000, 20, 1000, 1.7, 50, '{}', ?)`
        ).run(p5Sub, JSON.stringify({ sl: 10500 }));
        db.prepare(
          `INSERT INTO user_alerts (id, sub, sym, market, kind, threshold, note, active, created_at)
           VALUES (?, ?, 'NVDA.US', 'US', 'sl_hit', 10000, 'legacy', 1, '2026-12-20T00:00:00Z')`
        ).run(`leg_${crypto.randomBytes(3).toString('hex')}`, p5Sub);
        const resAuto6 = mockRes();
        await handleAnalyticsRoutes(mockReq('POST', {}), resAuto6, new URL('http://127.0.0.1:5179/api/analytics/alerts/auto'), { sub: p5Sub });
        assert.equal(resAuto6.statusCode, 200);
        assert.equal(resAuto6.json().created, 0, 'POST /api/analytics/alerts/auto must deduplicate legacy NVDA.US alert against bare NVDA US holding');

        // (f) GET /api/chart?sym=HAL.US (without market param) must route to US chart (3000), not Indian HAL chart (4200)
        const resCh6 = mockRes();
        await handlePortfolioRoutes(mockReq('GET'), resCh6, new URL('http://127.0.0.1:5179/api/chart?sym=HAL.US'), { sub: p5Sub });
        assert.equal(resCh6.statusCode, 200);
        assert.equal(resCh6.json()?.[0]?.[1], 3000, 'GET /api/chart?sym=HAL.US without market param must return US chart, not Indian index chart');

        // 14. Pass 7 regressions (Layers 1 & 2):
        // (a) isStrictIsoDate rejects leading/trailing whitespace so padded dates cannot bypass intraday watermark
        const { isStrictIsoDate: strictIsoP7 } = await import('../db/helpers.mjs');
        assert.equal(strictIsoP7('2026-12-25'), true);
        assert.equal(strictIsoP7('2026-12-25 '), false, 'isStrictIsoDate must reject trailing whitespace');
        assert.equal(strictIsoP7(' 2026-12-25'), false, 'isStrictIsoDate must reject leading whitespace');

        // (b) Layer 1 unconditional .US/.IN coercion (including backup restore paper trade FX accounting)
        const p7PfId = store.createPaperPortfolio(p5Sub, { name: 'P7 FX Sandbox', initialCash: 500000 });
        const p7Ord = store.openPaperTrade(p5Sub, { portfolioId: p7PfId, sym: 'HAL.US', market: 'IN', side: 'BUY', qty: 10, entryPrice: 30, fxRate: 86 });
        assert.equal(typeof p7Ord, 'string');
        const p7Trade = store.listPaperTrades(p5Sub, p7PfId).find((t) => t.id === p7Ord);
        assert.equal(p7Trade?.market, 'US', 'openPaperTrade must coerce HAL.US + market:IN to market:US');
        assert.equal(p7Trade?.sym, 'HAL');
        assert.equal(p7Trade?.entryFxRate, 86, 'openPaperTrade must preserve US entryFxRate=86 for HAL.US');

        // (c) Tradebook CSV parser detects .US/.IN/.NS/.BO suffixes without exchange column
        const { detectMarket: detMktP7, normalizeSymbol: normSymP7 } = await import('../server/utils/tradebookCsvParser.mjs');
        assert.equal(detMktP7('', 'IN', 'HAL.US'), 'US');
        assert.equal(detMktP7('', 'US', 'TCS.NS'), 'IN');
        assert.equal(detMktP7('', 'US', 'HAL.IN'), 'IN');
        assert.equal(normSymP7('HAL.IN', 'IN'), 'HAL');

        // (d) Explicit .IN suffix coerces market:IN and strips .IN across routes (alerts, trades, checklists)
        const resAlIn7 = mockRes();
        await handleAnalyticsRoutes(mockReq('POST', { sym: 'HAL.IN', market: 'US', kind: 'price_below', threshold: 3900 }), resAlIn7, new URL('http://127.0.0.1:5179/api/analytics/alerts'), { sub: p5Sub });
        assert.equal(resAlIn7.statusCode, 200);
        const halInAlert = store.listAlerts(p5Sub).find((a) => a.sym === 'HAL' && a.market === 'IN');
        assert.ok(halInAlert, 'POST /api/analytics/alerts with HAL.IN + market:US must persist bare HAL with market:IN');

        // (e) Legacy { sym: 'HAL.US', market: 'IN' } alert deduplicates against US holding in createAutoAlerts
        db.prepare(
          `INSERT INTO user_alerts (id, sub, sym, market, kind, threshold, note, active, created_at)
           VALUES (?, ?, 'HAL.US', 'IN', 'sl_hit', 2000, 'legacy-wrong-mkt', 1, '2026-12-20T00:00:00Z')`
        ).run(`leg7_${crypto.randomBytes(3).toString('hex')}`, p5Sub);
        db.prepare(`UPDATE holdings SET cur = 30000, tech_json = ? WHERE sub = ? AND sym = 'HAL' AND market = 'US'`).run(JSON.stringify({ sl: 2100 }), p5Sub);
        const resAuto7 = mockRes();
        await handleAnalyticsRoutes(mockReq('POST', {}), resAuto7, new URL('http://127.0.0.1:5179/api/analytics/alerts/auto'), { sub: p5Sub });
        assert.equal(resAuto7.json().created, 0, 'createAutoAlerts must prioritize .US suffix over stale market:IN');

        // 15. Pass 8 regressions (Layers 1 & 2):
        // (a) saveWatchlist .IN suffix precedence & stripping + currency='INR' + chart preservation
        store.saveWatchlist(p5Sub, [
          { sym: 'HAL.IN', market: 'US', exch: 'NSE', ltp: 4200 },
          { sym: 'HAL.US', market: 'IN', exch: 'NYSE', ltp: 3000 },
        ]);
        const wlP8 = store.getWatchlist(p5Sub).items || [];
        const wlHalIn = wlP8.find((w) => w.sym === 'HAL' && w.market === 'IN');
        const wlHalUs = wlP8.find((w) => w.sym === 'HAL' && w.market === 'US');
        assert.ok(wlHalIn && wlHalIn.currency === 'INR', 'saveWatchlist must coerce HAL.IN + market:US to bare HAL IN/INR');
        assert.ok(wlHalUs && wlHalUs.currency === 'USD', 'saveWatchlist must coerce HAL.US + market:IN to bare HAL US/USD');

        // (b) getCanonicalInstrument suffix precedence (.US / .IN) & getIndexQuoteBySym .IN stripping
        const canonUs8 = store.getCanonicalInstrument('IN', 'HAL.US');
        const canonIn8 = store.getCanonicalInstrument('US', 'HAL.IN');
        if (canonUs8) assert.equal(canonUs8.market, 'US', 'getCanonicalInstrument must prioritize .US suffix over market=IN');
        if (canonIn8) assert.equal(canonIn8.market, 'IN', 'getCanonicalInstrument must prioritize .IN suffix over market=US');
        const qInBare = store.getIndexQuoteBySym('RELIANCE');
        const qInSuf = store.getIndexQuoteBySym('RELIANCE.IN');
        assert.deepEqual(qInSuf, qInBare, 'getIndexQuoteBySym must strip .IN suffix cleanly');

        // (c) Conviction checklists legacy .IN dedup & upgrade
        db.prepare(
          `INSERT OR REPLACE INTO conviction_checklists (id, sub, sym, market, items_json, score, max_score, verdict, thesis_note, invalidation, updated_at)
           VALUES (?, ?, 'HAL.IN', 'IN', '[]', 0, 0, 'Incomplete', '', '', '2026-12-20T00:00:00Z')`
        ).run(`chk8_${crypto.randomBytes(3).toString('hex')}`, p5Sub);
        store.upsertConvictionChecklist(p5Sub, { sym: 'HAL.IN', market: 'US', items: [{ label: 'Moat', checked: true, weight: 10 }] });
        const chksP8 = store.listConvictionChecklists(p5Sub, 'HAL', 'IN');
        assert.equal(chksP8.length, 1, 'upsertConvictionChecklist must upgrade legacy HAL.IN row without duplicate');
        assert.equal(chksP8[0].sym, 'HAL');
        assert.equal(chksP8[0].market, 'IN');

        // (d) upsertTrailingStop & evaluateTrailingStops legacy ('HAL.US', 'IN') upgrade & suffix market resolution
        const legTsId8 = `ts8_${crypto.randomBytes(3).toString('hex')}`;
        db.prepare(
          `INSERT INTO trailing_stops (id, sub, sym, market, mode, param, peak_price, active, created_at, updated_at)
           VALUES (?, ?, 'HAL.US', 'IN', 'pct', 10, 3200, 1, '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z')`
        ).run(legTsId8, p5Sub);
        const evalTsP8 = evaluateTrailingStops(p5Sub);
        const legEvalRow8 = evalTsP8.trailingStops.find((s) => s.id === legTsId8);
        assert.equal(legEvalRow8?.market, 'US', 'evaluateTrailingStops must resolve HAL.US stale market=IN to market=US');
        store.upsertTrailingStop(p5Sub, { sym: 'HAL.US', market: 'IN', mode: 'pct', param: 8, peakPrice: 3300, active: true });
        const tsAfterUp8 = store.listTrailingStops(p5Sub).filter((s) => s.sym === 'HAL' || s.sym === 'HAL.US');
        assert.equal(tsAfterUp8.filter((s) => s.market === 'US').length, 1, 'upsertTrailingStop must upgrade stale (HAL.US, IN) row in place');
        assert.equal(tsAfterUp8.some((s) => s.sym === 'HAL.US'), false, 'Legacy HAL.US trailing stop must be normalized to bare HAL');

        // (e) buildMarketSnapshotLookup isolates HAL.IN vs HAL.US
        const { buildMarketSnapshotLookup } = await import('../server/utils/paperMarketLookup.mjs');
        const pLookup8 = buildMarketSnapshotLookup(p5Sub, {
          holdings: [
            { sym: 'HAL', market: 'IN', exch: 'NSE', ltp: 4200, close: 4180 },
            { sym: 'HAL', market: 'US', exch: 'NYSE', ltp: 3010, ltpUsd: 35, close: 2990 },
          ],
        }, 86);
        assert.equal(pLookup8.getSnapshot('HAL.IN', 'US')?.price, 4200, 'paperMarketLookup must resolve HAL.IN to IN snapshot (4200)');
        assert.equal(pLookup8.getSnapshot('HAL.US', 'IN')?.price, 35, 'paperMarketLookup must resolve HAL.US to US USD snapshot (35)');

        // (f) restoreUserBackupData clamps pre-2000 paper trade dates (minYear: 2000)
        const p8RestSub = `p8_rest_${crypto.randomBytes(3).toString('hex')}`;
        try {
          store.ensureUser(p8RestSub, 'p8@test.local', 'P8 Restore');
          store.restoreUserBackupData(p8RestSub, {
            version: 1,
            paperPortfolios: [{ id: 'pf8', name: 'P8 Date Clamp', initialCash: 100000, cash: 90000 }],
            paperTrades: [{ portfolioId: 'pf8', sym: 'TCS', market: 'IN', qty: 1, entryPrice: 3500, entryDate: '1990-01-01', nextReviewDate: '1995-05-05', openedAt: '1985-01-01T00:00:00Z' }],
          });
          const p8Trades = store.listPaperTrades(p8RestSub);
          assert.equal(p8Trades.length, 1);
          assert.ok(p8Trades[0].entryDate >= '2000-01-01', `Restored entryDate must be >= 2000-01-01, got ${p8Trades[0].entryDate}`);
          assert.ok(p8Trades[0].openedAt >= '2000-01-01', `Restored openedAt must be >= 2000-01-01, got ${p8Trades[0].openedAt}`);
        } finally {
          store.deleteUserAccount(p8RestSub);
        }

        // 16. Pass 9 regressions (Layers 1 & 2):
        // (a) trade_journal & filing_notes dual-market isolation (IN:HAL vs US:HAL) + backup export/restore round-trip
        const jIn9 = store.createJournalEntry(p5Sub, { sym: 'HAL.NS', market: 'US', title: 'HAL India thesis', body: 'Defence orderbook' });
        const jUs9 = store.createJournalEntry(p5Sub, { sym: 'HAL.US', market: 'IN', title: 'Halliburton US thesis', body: 'Oilfield services' });
        assert.equal(typeof jIn9, 'string');
        assert.equal(typeof jUs9, 'string');
        const jInList9 = store.listJournal(p5Sub, 'HAL', 300, 'IN');
        const jUsList9 = store.listJournal(p5Sub, 'HAL', 300, 'US');
        assert.ok(jInList9.some((e) => e.id === jIn9) && !jInList9.some((e) => e.id === jUs9), 'IN journal must not leak US HAL notes');
        assert.ok(jUsList9.some((e) => e.id === jUs9) && !jUsList9.some((e) => e.id === jIn9), 'US journal must not leak IN HAL notes');
        const fIn9 = store.createFilingNote(p5Sub, { sym: 'HAL.NS', market: 'US', title: 'HAL IN Q3 Filing' });
        const fUs9 = store.createFilingNote(p5Sub, { sym: 'HAL.US', market: 'IN', title: 'Halliburton 10-K' });
        assert.equal(typeof fIn9, 'string');
        assert.equal(typeof fUs9, 'string');
        const fInList9 = store.listFilingNotes(p5Sub, 'HAL', 200, 'IN');
        const fUsList9 = store.listFilingNotes(p5Sub, 'HAL', 200, 'US');
        assert.ok(fInList9.some((f) => f.id === fIn9) && !fInList9.some((f) => f.id === fUs9), 'IN filing notes must be isolated from US HAL');
        assert.ok(fUsList9.some((f) => f.id === fUs9) && !fUsList9.some((f) => f.id === fIn9), 'US filing notes must be isolated from IN HAL');

        const p9RestSub = `p9_rest_${crypto.randomBytes(3).toString('hex')}`;
        try {
          store.ensureUser(p9RestSub, 'p9@test.local', 'P9 Restore');
          const bk9 = store.exportUserBackupData(p5Sub);
          store.restoreUserBackupData(p9RestSub, bk9);
          assert.ok(store.listJournal(p9RestSub, 'HAL', 300, 'IN').some((e) => e.title === 'HAL India thesis'));
          assert.ok(store.listJournal(p9RestSub, 'HAL', 300, 'US').some((e) => e.title === 'Halliburton US thesis'));
          assert.ok(store.listFilingNotes(p9RestSub, 'HAL', 200, 'IN').some((f) => f.title === 'HAL IN Q3 Filing'));
          assert.ok(store.listFilingNotes(p9RestSub, 'HAL', 200, 'US').some((f) => f.title === 'Halliburton 10-K'));
        } finally {
          store.deleteUserAccount(p9RestSub);
        }

        // (b) .NS/.BO suffix normalization across indices, watchlist dedup, paper trades, tax lots & corporate actions
        assert.deepEqual(store.getIndexQuoteBySym('RELIANCE.NS'), store.getIndexQuoteBySym('RELIANCE'), 'getIndexQuoteBySym must strip .NS');
        assert.deepEqual(store.getIndexQuoteBySym('RELIANCE.BO'), store.getIndexQuoteBySym('RELIANCE'), 'getIndexQuoteBySym must strip .BO');
        store.saveWatchlist(p5Sub, [
          { sym: 'TCS.NS', market: 'US', exch: 'NSE', ltp: 3600 },
          { sym: 'TCS', market: 'IN', exch: 'NSE', ltp: 3610 },
        ]);
        const wlTcs9 = (store.getWatchlist(p5Sub).items || []).filter((w) => w.sym === 'TCS' || w.sym === 'TCS.NS');
        assert.equal(wlTcs9.length, 1, 'saveWatchlist must deduplicate TCS.NS and bare TCS');
        assert.equal(wlTcs9[0].market, 'IN');

        const p9Pf = store.createPaperPortfolio(p5Sub, { name: 'P9 NS Guard', initialCash: 200000 });
        const p9Ord = store.openPaperTrade(p5Sub, { portfolioId: p9Pf, sym: 'HAL.NS', market: 'US', side: 'BUY', qty: 1, entryPrice: 4000, fxRate: 86 });
        assert.equal(typeof p9Ord, 'string');
        const p9Tr = store.listPaperTrades(p5Sub, p9Pf).find((t) => t.id === p9Ord);
        assert.equal(p9Tr?.sym, 'HAL');
        assert.equal(p9Tr?.market, 'IN', 'openPaperTrade must coerce HAL.NS + market:US to market:IN');

        const p9Lot = store.createTaxLot(p5Sub, { sym: 'TCS.NS', market: 'US', buyDate: '2025-01-10', qty: 4, buyPrice: 3400 });
        assert.equal(typeof p9Lot, 'string');
        const p9LotRow = store.listTaxLots(p5Sub).find((l) => l.id === p9Lot);
        assert.equal(p9LotRow?.sym, 'TCS');
        assert.equal(p9LotRow?.market, 'IN');
        const p9Adj = store.adjustLotsForCorporateAction(p5Sub, { sym: 'TCS.BO', market: 'US', actionType: 'split', ratioNew: 2, ratioOld: 1, effectiveDate: '2026-01-01' });
        assert.ok(p9Adj.adjustedCount >= 1, 'adjustLotsForCorporateAction must match bare TCS lots when given TCS.BO');

        // (c) upsertTrailingStop cleans duplicate legacy HAL.US shadow row alongside bare HAL
        db.prepare(
          `INSERT INTO trailing_stops (id, sub, sym, market, mode, param, peak_price, active, created_at, updated_at)
           VALUES (?, ?, 'HAL.US', 'US', 'pct', 12, 3100, 1, '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z')`
        ).run(`ts9_sh_${crypto.randomBytes(3).toString('hex')}`, p5Sub);
        store.upsertTrailingStop(p5Sub, { sym: 'HAL', market: 'US', mode: 'pct', param: 9, peakPrice: 3400, active: true });
        const tsHalUs9 = store.listTrailingStops(p5Sub).filter((s) => (s.sym === 'HAL' || s.sym === 'HAL.US') && s.market === 'US');
        assert.equal(tsHalUs9.length, 1, 'upsertTrailingStop must remove duplicate suffixed HAL.US shadow row');
        assert.equal(tsHalUs9[0].sym, 'HAL');

        // (d) server/config.mjs (.trim(), suffix precedence, optNum guards), shiftIsoDate NaN/string guard, computeTrailingStopLevel -0 guard
        const { isUsExchange: cfgIsUsExch, isUsHolding: cfgIsUsHold, computeMarketSplit: cfgSplit } = await import('../server/config.mjs');
        const { shiftIsoDate: shiftIso9 } = await import('../server/utils/kiteParsers.mjs');
        assert.equal(cfgIsUsExch(' NASDAQ '), true);
        assert.equal(cfgIsUsHold({ sym: 'HAL.US', market: 'IN', exch: 'NSE' }), true);
        assert.equal(cfgIsUsHold({ sym: 'HAL.NS', market: 'US', exch: 'NASDAQ' }), false);
        const split9 = cfgSplit([{ sym: 'TCS', market: 'IN', cur: true }, { sym: 'INFY', market: 'IN', cur: 5000 }]);
        assert.equal(split9.inCur, 5000, 'computeMarketSplit must ignore boolean cur: true');
        assert.equal(shiftIso9('2026-04-15', NaN), '');
        assert.equal(shiftIso9('2026-04-15', '1'), '2026-04-16');
        const tsZero9 = computeTrailingStopLevel({ mode: 'pct', param: 10, peakPrice: 100, active: true }, 90, null);
        assert.ok(!Object.is(tsZero9.distPct, -0), 'computeTrailingStopLevel distPct must not be -0');

        // 17. Pass 10 regressions (Layers 1 & 2):
        // (a) trailing_stops startup migration handles colliding legacy suffixed + mixed-case + untagged rows atomically without UNIQUE crash
        const { DatabaseSync } = await import('node:sqlite');
        const { initSchema } = await import('../db/schema.mjs');
        const memDb = new DatabaseSync(':memory:');
        try {
          initSchema(memDb);
          memDb.prepare("INSERT INTO users (sub, provider, email, name) VALUES ('u_mig', 'google', 'm@t.local', 'Mig')").run();
          memDb.prepare(
            `INSERT INTO trailing_stops (id, sub, sym, market, mode, param, peak_price, active, updated_at, created_at) VALUES
             ('ts_a', 'u_mig', 'HAL.IN', '', 'pct', 10, 4100, 1, '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z'),
             ('ts_b', 'u_mig', 'HAL.NS', '', 'pct', 8, 4200, 1, '2026-12-22T00:00:00Z', '2026-12-21T00:00:00Z'),
             ('ts_c', 'u_mig', 'hal.us', '', 'pct', 12, 3000, 1, '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z'),
             ('ts_d', 'u_mig', 'HAL.US', 'US', 'pct', 9, 3100, 1, '2026-12-23T00:00:00Z', '2026-12-21T00:00:00Z'),
             ('ts_e', 'u_mig', 'TCS', '', 'pct', 10, 3500, 1, '2026-12-19T00:00:00Z', '2026-12-19T00:00:00Z'),
             ('ts_f', 'u_mig', 'TCS', 'IN', 'pct', 7, 3600, 1, '2026-12-22T00:00:00Z', '2026-12-20T00:00:00Z')`
          ).run();
          initSchema(memDb);
          const migRows = memDb.prepare("SELECT id, sym, market FROM trailing_stops WHERE sub = 'u_mig' ORDER BY market, sym").all();
          assert.equal(migRows.length, 3, `Expected 3 deduplicated trailing_stops, got ${JSON.stringify(migRows)}`);
          assert.ok(migRows.every((r) => r.sym === r.sym.toUpperCase() && (r.market === 'IN' || r.market === 'US') && !/\.(?:US|IN|NS|BO)$/.test(r.sym)));
          assert.ok(migRows.some((r) => r.sym === 'HAL' && r.market === 'IN' && r.id === 'ts_b'));
          assert.ok(migRows.some((r) => r.sym === 'HAL' && r.market === 'US' && r.id === 'ts_d'));
          assert.ok(migRows.some((r) => r.sym === 'TCS' && r.market === 'IN' && r.id === 'ts_f'));
        } finally {
          memDb.close();
        }

        // (b) Encrypted backup export/restore preserves all 7 Wealth tables (including paused SIP active=false)
        const wSub10 = `p10_w_${crypto.randomBytes(3).toString('hex')}`;
        const wRest10 = `p10_wr_${crypto.randomBytes(3).toString('hex')}`;
        try {
          store.ensureUser(wSub10, 'w10@t.local', 'W10');
          store.ensureUser(wRest10, 'wr10@t.local', 'WR10');
          store.createClosedTrade(wSub10, { sym: 'INFY', market: 'IN', buyDate: '2025-01-10', sellDate: '2025-09-10', qty: 5, buyPrice: 1500, sellPrice: 1700 });
          store.createCashflow(wSub10, { flowDate: '2025-01-10', amount: 25000, kind: 'deposit', market: 'IN', note: 'Jan SIP' });
          store.createGoal(wSub10, { name: 'Retirement', targetAmount: 50000000, currentAmount: 5000000, monthlySip: 50000, targetYear: 2040 });
          const sip10Id = store.createSip(wSub10, { name: 'Nifty 50 Direct', amount: 15000, dayOfMonth: 5, active: false });
          assert.equal(typeof sip10Id, 'string');
          store.createFamilyMember(wSub10, { name: 'Spouse', relation: 'Spouse', equityInr: 400000, otherInr: 200000 });
          store.createNewsItem(wSub10, { sym: 'TCS', title: 'TCS Q3 deal wins', sentiment: 'bullish' });
          store.createInsiderDeal(wSub10, { sym: 'RELIANCE', dealType: 'promoter_buy', actor: 'Promoter', valueInr: 1000000 });
          const bk10 = store.exportUserBackupData(wSub10);
          const rc10 = store.restoreUserBackupData(wRest10, bk10);
          assert.equal(rc10.closedTrades, 1);
          assert.equal(rc10.cashflows, 1);
          assert.equal(rc10.goals, 1);
          assert.equal(rc10.sips, 1);
          assert.equal(rc10.familyMembers, 1);
          assert.equal(rc10.newsItems, 1);
          assert.equal(rc10.insiderDeals, 1);
          assert.equal(store.listSips(wRest10)[0]?.active, false, 'Paused SIP active=false must round-trip across backup restore');
        } finally {
          store.deleteUserAccount(wSub10);
          store.deleteUserAccount(wRest10);
        }

        // (c) Legacy mis-marketed ('HAL.US', 'IN') tax lot & paper trade normalization + corporate-action adjustment
        const legLot10 = `tl10_${crypto.randomBytes(3).toString('hex')}`;
        db.prepare(
          `INSERT INTO tax_lots (id, sub, sym, market, buy_date, qty, buy_price, created_at)
           VALUES (?, ?, 'HAL.US', 'IN', '2025-01-10', 10, 40, '2026-12-20T00:00:00Z')`
        ).run(legLot10, p5Sub);
        assert.equal(store.listTaxLots(p5Sub).find((l) => l.id === legLot10)?.market, 'US', 'listTaxLots must derive market=US from HAL.US suffix');
        const adj10 = store.adjustLotsForCorporateAction(p5Sub, { sym: 'HAL.US', market: 'US', actionType: 'split', ratioNew: 2, ratioOld: 1, effectiveDate: '2026-06-01' });
        assert.ok(adj10.adjustedCount >= 1);
        assert.equal(store.listTaxLots(p5Sub).find((l) => l.id === legLot10)?.qty, 20, 'adjustLotsForCorporateAction must adjust legacy (HAL.US, IN) lot');

        const pf10 = store.createPaperPortfolio(p5Sub, { name: 'P10 Legacy US FX', initialCash: 100000 });
        const pt10 = `pt10_${crypto.randomBytes(3).toString('hex')}`;
        db.prepare(
          `INSERT INTO paper_trades (id, portfolio_id, sub, sym, market, side, qty, entry_price, entry_fx_rate, entry_date, status, opened_at)
           VALUES (?, ?, ?, 'HAL.US', 'IN', 'BUY', 10, 30, 86, '2026-12-01', 'open', '2026-12-01T00:00:00Z')`
        ).run(pt10, pf10, p5Sub);
        store.reconcilePaperPortfolioCash(p5Sub, pf10, 86);
        assert.equal(store.listPaperPortfolios(p5Sub).find((p) => p.id === pf10)?.cash, 100000 - 10 * 30 * 86, 'reconcilePaperPortfolioCash must use US FX on legacy (HAL.US, IN) paper trade');
        assert.equal(store.listPaperTrades(p5Sub, pf10).find((t) => t.id === pt10)?.market, 'US');

        // (d) Whitespace scanner query params must not coerce to 0 in niftyAnalytics.mjs
        const n50P10 = store.getIndexStocks('NIFTY50');
        if (n50P10.length > 0) {
          const wsScan = scanNiftyPatternsAndBreakouts({ index: 'NIFTY50', maxPe: ' ', minRoe: '   ', minScore: 0 });
          assert.ok(wsScan.matchedCount > 0, `Whitespace maxPe/minRoe must not coerce to 0 and empty scanner (matchedCount=${wsScan.matchedCount})`);
        }

        // (e) reconcileUserChartsForSub drops 3rd zombie untagged bare chart when HAL.US held + IN:HAL watchlisted + both tagged charts exist
        const zSub10 = `p10_z_${crypto.randomBytes(3).toString('hex')}`;
        try {
          store.ensureUser(zSub10, 'z10@t.local', 'Z10');
          db.prepare(
            `INSERT INTO holdings (sub, sym, market, exch, currency, token, isin, name, sector, tier, qty, avg, ltp, close, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, fundamentals_json, tech_json)
             VALUES (?, 'HAL.US', 'US', 'NYSE', 'USD', 0, '', 'Halliburton', 'Energy', 'B', 1, 2500, 2600, 2550, 2500, 2600, 100, 4, 50, 2, 100, '{}', '{}')`
          ).run(zSub10);
          db.prepare(
            `INSERT INTO watchlist_items (sub, sym, market, exch, position, status, added_at, updated_at, data_json)
             VALUES (?, 'HAL', 'IN', 'NSE', 0, 'ready', '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z', '{}')`
          ).run(zSub10);
          db.prepare("INSERT INTO user_charts (sub, sym, market, series_json) VALUES (?, 'HAL', '', '[[\"2026-12-20\",100]]')").run(zSub10);
          db.prepare("INSERT INTO user_charts (sub, sym, market, series_json) VALUES (?, 'HAL.IN', 'IN', '[[\"2026-12-20\",4200]]')").run(zSub10);
          db.prepare("INSERT INTO user_charts (sub, sym, market, series_json) VALUES (?, 'HAL.US', 'US', '[[\"2026-12-20\",2600]]')").run(zSub10);
          store.reconcileUserChartsForSub(zSub10);
          const remZ = db.prepare('SELECT sym, market FROM user_charts WHERE sub = ? ORDER BY sym').all(zSub10);
          assert.deepEqual(remZ.map((r) => r.sym), ['HAL.IN', 'HAL.US'], `Zombie bare HAL row must be deleted, got ${JSON.stringify(remZ)}`);
        } finally {
          store.deleteUserAccount(zSub10);
        }

        // Pass 11 regressions:
        // (a) getClientIp under TRUST_PROXY=1 right-truncates >1024-byte X-Forwarded-For so proxy-appended rightmost IP is preserved
        const { getClientIp } = await import('../server/security.mjs');
        const prevTp11 = process.env.TRUST_PROXY;
        const prevTpIps11 = process.env.TRUSTED_PROXY_IPS;
        try {
          process.env.TRUST_PROXY = '1';
          process.env.TRUSTED_PROXY_IPS = '127.0.0.1';
          const longXff = `1.2.3.4, ${'198.51.100.7, '.repeat(110)}203.0.113.42, 127.0.0.1`;
          assert.ok(longXff.length > 1024);
          const gotIp11 = getClientIp({ socket: { remoteAddress: '127.0.0.1' }, headers: { 'x-forwarded-for': longXff } });
          assert.equal(gotIp11, '203.0.113.42', `Long XFF must preserve rightmost untrusted hop 203.0.113.42, got ${gotIp11}`);
        } finally {
          if (prevTp11 === undefined) delete process.env.TRUST_PROXY; else process.env.TRUST_PROXY = prevTp11;
          if (prevTpIps11 === undefined) delete process.env.TRUSTED_PROXY_IPS; else process.env.TRUSTED_PROXY_IPS = prevTpIps11;
        }

        // (b) createCashflow & listCashflows normalize dual-market sym/market (.US suffix + lowercase market)
        const cfSub11 = `p11_cf_${crypto.randomBytes(3).toString('hex')}`;
        try {
          store.ensureUser(cfSub11, 'cf11@t.local', 'CF11');
          store.createCashflow(cfSub11, { flowDate: '2026-12-20', amount: 15, kind: 'dividend', sym: 'HAL.US', market: 'IN', note: 'US div' });
          store.createCashflow(cfSub11, { flowDate: '2026-12-21', amount: 500, kind: 'deposit', sym: '', market: 'us', note: 'USD deposit' });
          db.prepare(
            `INSERT INTO cashflows (id, sub, flow_date, amount, kind, sym, market, note, created_at)
             VALUES ('cf_leg_11', ?, '2026-12-22', 20, 'dividend', 'AAPL.US', 'IN', 'legacy', '2026-12-22T00:00:00Z')`
          ).run(cfSub11);
          const cfs11 = store.listCashflows(cfSub11);
          const halCf = cfs11.find((c) => c.note === 'US div');
          const depCf = cfs11.find((c) => c.note === 'USD deposit');
          const legCf = cfs11.find((c) => c.id === 'cf_leg_11');
          assert.equal(halCf?.sym, 'HAL');
          assert.equal(halCf?.market, 'US');
          assert.equal(depCf?.market, 'US');
          assert.equal(legCf?.sym, 'AAPL');
          assert.equal(legCf?.market, 'US');
        } finally {
          store.deleteUserAccount(cfSub11);
        }

        // Pass 12 regressions:
        // (a) saveWatchlist preserves >80 canonical tech keys (incl. techSource:'kite', lastDate) AND fundamentals._typed
        const wlSub12 = `p12_wl_${crypto.randomBytes(3).toString('hex')}`;
        try {
          store.ensureUser(wlSub12, 'wl12@t.local', 'WL12');
          const bigTech12 = {};
          for (let i = 0; i < 88; i += 1) bigTech12[`k${i}`] = i;
          bigTech12.techSub = { trend: 12, momentum: 10 };
          bigTech12.techSource = 'kite';
          bigTech12.lastDate = '2026-12-24';
          const fund12 = {
            pe: '22.5x',
            roe: '19.0%',
            _typed: {
              pe: { val: 22.5, status: 'ok' },
              roe: { val: 19.0, status: 'ok' },
              fundSource: 'screener',
              techSource: 'kite',
              flags: ['LOSS_MAKER'],
            },
          };
          store.saveWatchlist(wlSub12, [{ sym: 'BALAMINES', market: 'IN', exch: 'NSE', status: 'ready', ltp: 1800, fundamentals: fund12, tech: bigTech12 }]);
          const savedWl12 = store.getWatchlist(wlSub12).items[0];
          assert.equal(savedWl12?.tech?.techSource, 'kite', 'saveWatchlist must NOT truncate trailing techSource key');
          assert.equal(savedWl12?.tech?.lastDate, '2026-12-24', 'saveWatchlist must NOT truncate trailing lastDate key');
          assert.deepEqual(savedWl12?.fundamentals?._typed?.pe, { val: 22.5, status: 'ok' }, 'saveWatchlist must preserve fundamentals._typed');
          assert.equal(savedWl12?.fundamentals?._typed?.fundSource, 'screener');

          // (b) PUT /api/watchlist rejects missing/non-array items with 400 without wiping saved watchlist
          const { handleWatchlistRoutes: hWl12 } = await import('../server/routes/watchlist.mjs');
          const inv12 = async (handler, method, rawUrl, bodyObj) => {
            const req = Readable.from(bodyObj === undefined ? [] : [Buffer.from(JSON.stringify(bodyObj))]);
            req.method = method;
            req.headers = { 'content-type': 'application/json' };
            const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(s) { this.body = s; } };
            await handler(req, res, new URL(`http://127.0.0.1:5179${rawUrl}`), { sub: wlSub12, session: { sub: wlSub12, profile: { email: 'wl12@t.local' }, isAdminFlag: true, pwv: '' } });
            return { status: res.statusCode, json: JSON.parse(res.body || '{}') };
          };
          const badWlPut = await inv12(hWl12, 'PUT', '/api/watchlist', {});
          assert.equal(badWlPut.status, 400, 'PUT /api/watchlist without items array must return 400');
          assert.equal(store.getWatchlist(wlSub12).items.length, 1, 'Failed PUT /api/watchlist must NOT wipe existing watchlist items');

          // (c) PUT /api/wealth/channels rejects non-string telegramChatId with 400 without wiping saved ID
          store.saveNotificationChannels(wlSub12, { telegramChatId: '987654321' });
          const badChPut = await inv12(handleWealthRoutes, 'PUT', '/api/wealth/channels', { telegramChatId: 123456789 });
          assert.equal(badChPut.status, 400, 'PUT /api/wealth/channels with numeric telegramChatId must return 400');
          assert.equal(store.getNotificationChannels(wlSub12, true).telegramChatId, '987654321', 'Invalid telegramChatId must NOT wipe saved value');

          // (d) Route validators accept trimmed lowercase market (' us ') on cashflows & tax lots
          const cfUs12 = await inv12(handleWealthRoutes, 'POST', '/api/wealth/cashflows', { flowDate: '2026-12-20', amount: 100, kind: 'dividend', sym: 'HAL', market: ' us ' });
          assert.equal(cfUs12.status, 200);
          assert.equal(store.listCashflows(wlSub12).find((c) => c.sym === 'HAL')?.market, 'US', 'Lowercase spaced market " us " must normalize to US');

          // (e) upsertTrailingStop infers US for US-only index stock, prevents duplicate ('HAL',''), and does not hijack IN untagged stop
          db.prepare("INSERT INTO trailing_stops (id, sub, sym, market, mode, param, peak_price, active, updated_at, created_at) VALUES ('ts12_untagged', ?, 'HAL', '', 'pct', 10, 4000, 1, '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z')").run(wlSub12);
          store.upsertTrailingStop(wlSub12, { sym: 'HAL', market: 'US', mode: 'pct', param: 12, peakPrice: 35 });
          const halTs12 = db.prepare("SELECT id, sym, market FROM trailing_stops WHERE sub = ? AND sym = 'HAL' ORDER BY market").all(wlSub12);
          assert.equal(halTs12.length, 2, `Upserting US HAL must NOT overwrite untagged Indian HAL row: ${JSON.stringify(halTs12)}`);
          store.upsertTrailingStop(wlSub12, { sym: 'HAL', market: '', mode: 'pct', param: 9, peakPrice: 4100 });
          const halTsAfter12 = db.prepare("SELECT id, sym, market FROM trailing_stops WHERE sub = ? AND sym = 'HAL' ORDER BY market").all(wlSub12);
          assert.deepEqual(halTsAfter12.map((r) => r.market), ['IN', 'US'], `Untagged HAL must upgrade in-place to IN without leaving '' duplicate: ${JSON.stringify(halTsAfter12)}`);
          if (db.prepare("SELECT 1 FROM us_index_stocks WHERE sym = 'AAPL'").get()) {
            store.upsertTrailingStop(wlSub12, { sym: 'AAPL', market: '', mode: 'pct', param: 10, peakPrice: 250 });
            const aaplTs12 = db.prepare("SELECT market FROM trailing_stops WHERE sub = ? AND sym = 'AAPL'").get(wlSub12);
            assert.equal(aaplTs12?.market, 'US', 'Untagged AAPL must infer US from us_index_stocks');
          }

          // Pass 13 Layer 1 & Layer 2 regressions
          const { scaleTechPrices: scaleTp13 } = await import('../db/helpers.mjs');
          const { hydrateWithCanonical: hyd13 } = await import('../db/canonical.mjs');
          const { handlePortfolioRoutes } = await import('../server/routes/portfolio.mjs');
          const { handleAnalyticsRoutes } = await import('../server/routes/analytics.mjs');
          const { handleLabsRoutes } = await import('../server/routes/labs.mjs');
          // (1) scaleTechPrices unity short-circuit preserves 4-decimal anchors & sub-unit penny levels
          const tp13 = scaleTp13({ refC14: 123.4567, hh14: 0.4567, sl: 0.0042, rsi: 55 }, 1);
          assert.equal(tp13.refC14, 123.4567);
          assert.equal(tp13.sl, 0.0042);
          const tp13Scaled = scaleTp13({ refC14: 10.1234, sl: 0.005 }, 2);
          assert.equal(tp13Scaled.refC14, 20.2468);
          assert.equal(tp13Scaled.sl, 0.01);
          // (2) hydrateWithCanonical does not clobber canonical prose with N/A placeholders
          const fakeCanonMap = new Map([['IN:PROSE13', {
            tier: 'A', fundScore: 45, techScore: 25, score: 70, signal: 'Buy', signalReason: 'Solid',
            scoreBreakdown: {}, tech: { rsi: 55, refC14: 123.4567 }, qualityFlags: [],
            fundamentals: { pe: '20x', summary: 'Canonical summary prose', bull: 'Strong moat', bear: 'FX risk' },
          }]]);
          const hydOut13 = hyd13({ sym: 'PROSE13', market: 'IN', fundamentals: { summary: 'N/A', bull: '-', bear: 'none' } }, { fxRate: 86, map: fakeCanonMap });
          assert.equal(hydOut13.fundamentals.summary, 'Canonical summary prose');
          assert.equal(hydOut13.fundamentals.bull, 'Strong moat');
          assert.equal(hydOut13.fundamentals.bear, 'FX risk');
          // (3) listJournal / listFilingNotes / listConvictionChecklists reject invalid/whitespace sym and honor .US suffix precedence
          store.createJournalEntry(wlSub12, { sym: 'HAL', market: 'IN', entryType: 'thesis', title: 'IN HAL', body: 'India' });
          db.prepare("INSERT INTO trade_journal (id, sub, sym, market, entry_type, title, body, conviction, created_at) VALUES ('jn13_mis', ?, 'HAL.US', 'IN', 'thesis', 'Mis US', 'US', 'high', '2026-12-20T00:00:00Z')").run(wlSub12);
          assert.equal(store.listJournal(wlSub12, 'BAD!', 50, 'US').length, 0, 'Invalid sym must return [] instead of leaking opposite-market rows');
          assert.equal(store.listJournal(wlSub12, '   ', 50, 'US').every((r) => r.market === 'US'), true);
          assert.equal(store.listJournal(wlSub12, '', 50, 'US').some((r) => r.id === 'jn13_mis'), true, 'Legacy HAL.US with market=IN must appear under US filter');
          assert.equal(store.listJournal(wlSub12, '', 50, 'IN').some((r) => r.id === 'jn13_mis'), false, 'Legacy HAL.US with market=IN must NOT appear under IN filter');
          store.createFilingNote(wlSub12, { sym: 'HAL', market: 'IN', title: 'Q2', summary: 'Ok' });
          assert.equal(store.listFilingNotes(wlSub12, 'BAD!', 50, 'US').length, 0);
          store.upsertConvictionChecklist(wlSub12, { sym: 'HAL', market: 'IN', items: [{ id: 'moat', label: 'Moat', checked: true }] });
          assert.equal(store.listConvictionChecklists(wlSub12, 'BAD!', 'US').length, 0);
          // (4) Backend routes reject empty / wrong-type payloads with 400 without wiping saved state
          store.saveState(wlSub12, { customSLs: { TCS: 3500 }, notes: { TCS: 'Keep' }, ipoStubs: ['ABC'], queue: [] });
          assert.equal((await inv12(handlePortfolioRoutes, 'PUT', '/api/state', {})).status, 400);
          assert.equal((await inv12(handlePortfolioRoutes, 'PUT', '/api/state', { customSLs: 'bad' })).status, 400);
          assert.equal((await inv12(handlePortfolioRoutes, 'PUT', '/api/state', { notes: { TCS: 'Updated' } })).status, 200);
          assert.equal(store.getState(wlSub12).customSLs.TCS, 3500, 'Partial valid PUT /api/state must preserve omitted customSLs');
          store.saveRebalanceTargets(wlSub12, { inPct: 70, maxStockWt: 12, maxSectorWt: 28, sectors: { IT: 20 } });
          assert.equal((await inv12(handleAnalyticsRoutes, 'PUT', '/api/analytics/targets', {})).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'PUT', '/api/analytics/targets', { inPct: 'bad' })).status, 400);
          assert.equal(store.getRebalanceTargets(wlSub12).inPct, 70);
          store.saveUserSchedule(wlSub12, { enabled: true, autoSnapshotTime: '15:40', weeklyReviewDay: 2 });
          assert.equal((await inv12(handleLabsRoutes, 'PUT', '/api/wealth/scheduler', {})).status, 400);
          assert.equal((await inv12(handleLabsRoutes, 'PUT', '/api/wealth/scheduler', { autoSnapshotTime: '99:99' })).status, 400);
          assert.equal((await inv12(handleLabsRoutes, 'PUT', '/api/wealth/scheduler', { weeklyReviewDay: 9 })).status, 400);
          assert.equal(store.getUserSchedule(wlSub12).config.enabled, true);
          assert.equal((await inv12(handleLabsRoutes, 'PUT', '/api/labs/checklists', { sym: 'HAL', market: 'IN' })).status, 400);
          assert.equal((await inv12(handleLabsRoutes, 'PUT', '/api/labs/checklists', { sym: 'HAL', market: 'EU', items: [] })).status, 400);
          assert.equal((await inv12(handleWealthRoutes, 'PUT', '/api/wealth/channels', { telegramChatId: null })).status, 400);
          assert.equal((await inv12(handleWealthRoutes, 'PUT', '/api/wealth/channels', { whatsappPhone: 919876543210 })).status, 400);
          // (5) saveKiteCredentials rejects non-string / empty apiKey & apiSecret without wiping saved key
          const { saveKiteCredentials: saveKite13, clearKiteSession: clearKite14 } = await import('../server/utils/kiteConnect.mjs');
          const prevKite13 = store.getKiteConnectMeta();
          try {
            assert.equal(saveKite13({ apiKey: null }).ok, false);
            assert.equal(saveKite13({ apiKey: '' }).ok, false);
            assert.equal(saveKite13({ apiSecret: 123456789012 }).ok, false);
            assert.equal(saveKite13({ clearSecret: 'false' }).ok, false);
            assert.equal(clearKite14({ clearCredentials: 'false' }).ok, false);
          } finally {
            store.saveKiteConnectMeta(prevKite13);
          }

          // Pass 14 Layer 1 & Layer 2 regressions
          const { parseMarketSymbol: pms14 } = await import('../db/helpers.mjs');
          const { handleAccountRoutes } = await import('../server/routes/account.mjs');
          const { handleIntradayRoutes } = await import('../server/routes/intraday.mjs');
          assert.equal(pms14('HAL.US.US').sym, '', 'Stacked .US.US suffix must be rejected');
          assert.equal(pms14('HAL.US.IN', 'IN').sym, '', 'Stacked .US.IN suffix must be rejected');
          db.prepare("INSERT INTO trade_journal (id, sub, sym, market, entry_type, title, body, conviction, created_at) VALUES ('jn14_blank', ?, 'HAL', '', 'thesis', 'Untagged', 'Legacy', 'med', '2026-12-20T00:00:00Z')").run(wlSub12);
          assert.equal(store.listJournal(wlSub12, 'HAL', 50, 'US').some((r) => r.id === 'jn14_blank'), false, 'Untagged HAL journal row must not leak into US HAL lookup');
          if (db.prepare("SELECT 1 FROM us_index_stocks WHERE sym = 'AAPL'").get()) {
            const jnAaplId = store.createJournalEntry(wlSub12, { sym: 'AAPL', entryType: 'thesis', title: 'Apple', body: 'US' });
            assert.equal(db.prepare('SELECT market FROM trade_journal WHERE id = ?').get(jnAaplId)?.market, 'US', 'Omitted market on AAPL journal entry must infer US');
          }
          // Invalid sym/market query params return empty instead of unfiltered rows
          const jnBad14 = await inv12(handleAnalyticsRoutes, 'GET', '/api/analytics/journal?sym=BAD!');
          assert.deepEqual(jnBad14.json?.entries, []);
          const flBad14 = await inv12(handleLabsRoutes, 'GET', '/api/labs/filings?sym=BAD!');
          assert.deepEqual(flBad14.json?.filings, []);
          const chkBad14 = await inv12(handleLabsRoutes, 'GET', '/api/labs/checklists?sym=BAD!');
          assert.deepEqual(chkBad14.json?.checklists, []);
          const tbBad14 = await inv12(handleIntradayRoutes, 'GET', '/api/market/intraday/tradebook?sym=BAD!');
          assert.deepEqual(tbBad14.json?.items, []);
          // Strict payload validation on saved-views, profile, toggles, and channel clear flags
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/saved-views', { name: 'NoCfg' })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/saved-views', { name: 'BadCfg', config: [] })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/saved-views', { name: 'BadKind', kind: 'bogus', config: {} })).status, 400);
          assert.equal((await inv12(handleAccountRoutes, 'PUT', '/api/profile', {})).status, 400);
          assert.equal((await inv12(handleAccountRoutes, 'PUT', '/api/profile', { name: '   ' })).status, 400);
          assert.equal((await inv12(handleAccountRoutes, 'PUT', '/api/profile', { settings: { privacyMode: null } })).status, 400);
          assert.equal((await inv12(handleAccountRoutes, 'PUT', '/api/profile', { settings: { priceIntervalMin: 'bad' } })).status, 400);
          assert.equal((await inv12(handleAccountRoutes, 'PUT', '/api/profile', { settings: { hiddenIndicators: 'bad' } })).status, 400);
          assert.equal((await inv12(handleAccountRoutes, 'PUT', '/api/profile', { settings: { scoringProfile: 'bad' } })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/alerts/toggle', { id: 'al_1' })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/alerts/toggle', { id: 'al_1', active: 'false' })).status, 400);
          assert.equal((await inv12(handleWealthRoutes, 'POST', '/api/wealth/sips/toggle', { id: 'sip_1', active: 'false' })).status, 400);
          assert.equal((await inv12(handleWealthRoutes, 'PUT', '/api/wealth/channels', { clearWhatsapp: 'false' })).status, 400);
          assert.equal((await inv12(handleAccountRoutes, 'POST', '/api/data/purge', { clearWatchlist: 'false' })).status, 400);

          // Pass 15 Layer 1 & Layer 2 regressions
          const { cleanSym: cleanSym15 } = await import('../db/helpers.mjs');
          const { sanitizeSym: sanSym15 } = await import('../server/security.mjs');
          const { handleIndicesRoutes: hIdx15 } = await import('../server/routes/indices.mjs');
          const { handlePortfolioRoutes: hPort15 } = await import('../server/routes/portfolio.mjs');
          const { handleGlobalCuesRoutes: hGc15 } = await import('../server/routes/globalCues.mjs');
          assert.equal(cleanSym15('HAL.US.US'), '');
          assert.equal(cleanSym15('HAL.US.IN'), '');
          assert.equal(sanSym15('HAL.US.IN'), '');
          assert.equal(sanSym15(12345), '');
          assert.equal(cleanSym15('BRK.B.US'), 'BRK.B.US');
          assert.deepEqual(store.listJournal(wlSub12, 'HAL', 50, 'EU'), []);
          assert.deepEqual(store.listFilingNotes(wlSub12, '', 50, 'BOGUS'), []);
          assert.deepEqual(store.listConvictionChecklists(wlSub12, 'HAL', 'EU'), []);
          assert.deepEqual(store.listIntradayTradeBook(wlSub12, { strategyId: 'bogus_strat' }).items, []);
          assert.deepEqual(store.listIntradayTradeBook(wlSub12, { signal: 'HOLD' }).items, []);
          assert.deepEqual(store.listIntradayTradeBook(wlSub12, { status: 'INVALID' }).items, []);
          // Stacked-suffix HAL.US.IN must be rejected by routes (never flipped to US:HAL)
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/trailing-stops', { sym: 'HAL.US.IN', mode: 'pct', param: 10 })).status, 400);
          // PUT /api/watchlist rejects malformed elements instead of wiping existing watchlist
          store.saveWatchlist(wlSub12, [{ sym: 'TCS', market: 'IN', exch: 'NSE', status: 'pending_fetch' }]);
          assert.equal((await inv12(hWl12, 'PUT', '/api/watchlist', { items: ['TCS'] })).status, 400);
          assert.equal((await inv12(hWl12, 'PUT', '/api/watchlist', { items: [null] })).status, 400);
          assert.equal((await inv12(hWl12, 'PUT', '/api/watchlist', { items: [{ sym: 'HAL.US.US' }] })).status, 400);
          assert.equal(store.getWatchlist(wlSub12).items.length, 1, 'Malformed PUT /api/watchlist elements must NOT wipe saved watchlist');
          // Invalid channel must return 400 (never broadcast to all)
          assert.equal((await inv12(handleWealthRoutes, 'POST', '/api/wealth/channels/send', { channel: 'slack' })).status, 400);
          // Invalid filter params return empty / 400 instead of unfiltered rows
          const svOk15 = await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/saved-views', { kind: 'watchlist', name: 'WL15', config: {} });
          assert.equal(svOk15.status, 200);
          assert.deepEqual((await inv12(handleAnalyticsRoutes, 'GET', '/api/analytics/saved-views?kind=bogus')).json?.views, []);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/saved-views', { id: svOk15.json.id, kind: 'screen', name: 'WL15', config: {} })).status, 400);
          assert.deepEqual((await inv12(hPort15, 'GET', '/api/chart?sym=TCS&market=BOGUS')).json, []);
          assert.equal((await inv12(hIdx15, 'POST', '/api/indices/screener', { rules: {} })).status, 400);
          // Strict boolean flags & optNum validation (reject "false", [], "   ")
          assert.equal((await inv12(handleIntradayRoutes, 'POST', '/api/market/intraday/refresh', { syncAllStrategies: 'false' })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/trailing-stops', { sym: 'TCS', mode: 'pct', param: 10, active: 'false' })).status, 400);
          assert.equal((await inv12(handleWealthRoutes, 'POST', '/api/wealth/sips', { name: 'SIP15', amount: 1000, active: 'false' })).status, 400);
          assert.equal((await inv12(handleWealthRoutes, 'POST', '/api/wealth/import-tradebook', { csvText: 'a,b', dryRun: 'false' })).status, 400);
          assert.equal((await inv12(hIdx15, 'POST', '/api/indices/screener', { rules: [], notify: 'false' })).status, 400);
          assert.equal((await inv12(hGc15, 'POST', '/api/market/global-cues/refresh', { force: 'false' })).status, 400);
          assert.equal((await inv12(handleAccountRoutes, 'PUT', '/api/profile', { settings: { priceIntervalMin: [] } })).status, 400);
          assert.equal((await inv12(handleAccountRoutes, 'PUT', '/api/profile', { settings: { priceIntervalMin: '   ' } })).status, 400);
          assert.equal((await inv12(handleLabsRoutes, 'PUT', '/api/wealth/scheduler', { weeklyReviewDay: [] })).status, 400);
          // Non-admin indicator health hides holding-scoped checks and LOSS_MAKER-only guarded symbols
          const prevHealthRow15 = db.prepare("SELECT value FROM meta WHERE key = 'indicator_health_json'").get();
          try {
            const sampleIn15 = (store.getIndexStocks('NIFTY50') || [])[0]?.sym || 'TCS';
            db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('indicator_health_json', ?)").run(JSON.stringify({
              status: 'verified',
              anomalyCount: 0,
              holdingsCount: 99,
              checks: [
                { id: 'canonical_coverage', passed: true, checked: 1000, issueCount: 0, issues: [] },
                { id: 'cross_view_parity', passed: true, checked: 42, issueCount: 0, issues: ['secret'] },
                { id: 'ohlcv_parity', passed: true, checked: 12, issueCount: 0, issues: ['secret'] },
              ],
              guardedSymbols: [
                { market: 'IN', sym: sampleIn15, flags: ['LOSS_MAKER'] },
                { market: 'IN', sym: sampleIn15, flags: ['PE_DISTORTED'] },
              ],
            }));
            const nonAdm15 = await invokeMkt('GET', '/api/market/indicators/health', false);
            assert.equal(nonAdm15.json.health.checks.some((c) => c.id === 'cross_view_parity' || c.id === 'ohlcv_parity'), false);
            assert.equal(nonAdm15.json.health.guardedSymbols.length, 1);
            assert.deepEqual(nonAdm15.json.health.guardedSymbols[0].flags, ['PE_DISTORTED']);
          } finally {
            if (prevHealthRow15) db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('indicator_health_json', ?)").run(prevHealthRow15.value);
            else db.prepare("DELETE FROM meta WHERE key = 'indicator_health_json'").run();
          }

          // Pass 16 Layer 1 & Layer 2 regressions
          const { getIndicatorSyncStatus: getIndSt16 } = await import('../server/utils/indicatorSync.mjs');
          const { handleAssistantRoutes: hAsst16 } = await import('../server/routes/assistant.mjs');
          // Non-string list filters return empty instead of unfiltered rows
          assert.deepEqual(store.listJournal(wlSub12, 123, 50, 'IN'), []);
          assert.deepEqual(store.listJournal(wlSub12, 'HAL', 50, 123), []);
          assert.deepEqual(store.listFilingNotes(wlSub12, 123, 50, 'IN'), []);
          assert.deepEqual(store.listConvictionChecklists(wlSub12, 'HAL', 123), []);
          assert.deepEqual(store.listIntradayTradeBook(wlSub12, { status: 123 }).items, []);
          assert.deepEqual(store.listIntradayTradeBook(wlSub12, { strategyId: ['alpha_consensus'] }).items, []);
          // deleteConvictionChecklist rejects invalid market even on suffixed .US symbol; adjustLotsForCorporateAction rejects EU
          store.upsertConvictionChecklist(wlSub12, { sym: 'HAL.US', market: 'US', items: [{ id: 'c1', label: 'Moat', checked: true }] });
          assert.equal(store.deleteConvictionChecklist(wlSub12, 'HAL.US', 'EU'), false, 'Invalid market EU must not delete HAL.US checklist');
          assert.equal(store.listConvictionChecklists(wlSub12, 'HAL', 'US').length, 1);
          assert.equal(store.deleteConvictionChecklist(wlSub12, 'HAL.US', '   '), true, 'Whitespace-only market acts as omitted');
          assert.equal(store.adjustLotsForCorporateAction(wlSub12, { sym: 'HAL', market: 'EU', actionType: 'split', ratioNew: 2, ratioOld: 1 }).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/tax-lots/adjust-action', { sym: 'HAL', market: 'EU', effectiveDate: '2026-12-01', ratioNew: 2, ratioOld: 1 })).status, 400);
          // Revaluing US holding with 5-decimal ltpUsd / missing ltpUsd is strictly idempotent on repeated call at same FX
          const fxSub16 = `p16_fx_${Date.now()}`;
          store.ensureUser(fxSub16, { email: 'fx16@t.local', name: 'FX16' });
          try {
            db.prepare("INSERT OR REPLACE INTO user_portfolios (sub, as_of, cash, summary_json, sectors_json, prices_updated_at) VALUES (?, '2026-12-26', 0, ?, '[]', '2026-12-26T00:00:00Z')").run(fxSub16, JSON.stringify({ usdInr: 86 }));
            db.prepare("INSERT INTO holdings (sub, sym, exch, market, qty, avg, ltp, close, ltp_usd, avg_usd, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, score, fund_score, tech_score, signal, fundamentals_json, tech_json, score_breakdown_json) VALUES (?, 'PENNY', 'NASDAQ', 'US', 100, 1.44, 1.44, 1.44, NULL, NULL, 144, 144, 0, 0, 0, 0, 100, 50, 30, 20, 'Hold', '{}', ?, '{}')").run(fxSub16, JSON.stringify({ bars: 200, s50: 1.4 }));
            store.revalueAllPortfoliosForFx(87.5, { onlySub: fxSub16, source: 'test' });
            const r1 = db.prepare("SELECT ltp, ltp_usd, tech_json FROM holdings WHERE sub = ? AND sym = 'PENNY'").get(fxSub16);
            store.revalueAllPortfoliosForFx(87.5, { onlySub: fxSub16, source: 'test' });
            const r2 = db.prepare("SELECT ltp, ltp_usd, tech_json FROM holdings WHERE sub = ? AND sym = 'PENNY'").get(fxSub16);
            assert.equal(r2.ltp, r1.ltp, 'Repeated revalueAllPortfoliosForFx at same FX must be idempotent for ltp');
            assert.equal(r2.tech_json, r1.tech_json, 'Repeated revalueAllPortfoliosForFx at same FX must be idempotent for tech_json');
          } finally {
            store.deleteUserAccount(fxSub16);
          }
          // Layer 2 Pass 16 validation guards
          assert.equal((await inv12(hWl12, 'PUT', '/api/watchlist', { items: [{ sym: 'TCS', note: 'x'.repeat(35000) }] })).status, 400, 'Oversized >32KB watchlist item must return 400');
          assert.equal((await inv12(handleWealthRoutes, 'POST', '/api/wealth/channels/send', { mode: 'weekly' })).status, 400);
          assert.equal((await inv12(handleWealthRoutes, 'POST', '/api/wealth/news', { sym: 'TCS', title: 'Hi', highImpact: 'false' })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/alerts', { sym: 'TCS', kind: 'price_up', threshold: 100 })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/trailing-stops', { sym: 'TCS', mode: 'ATR', param: 2 })).status, 400);
          assert.equal((await inv12(hIdx15, 'GET', '/api/indices?index=BOGUS')).status, 400);
          assert.equal((await inv12(hIdx15, 'GET', '/api/indices/us?index=BOGUS')).status, 400);
          assert.equal((await inv12(hIdx15, 'GET', '/api/indices/scanner?index=BOGUS')).status, 400);
          assert.equal((await inv12(hIdx15, 'GET', '/api/indices/scanner?minScore=abc')).status, 400);
          assert.equal((await inv12(hIdx15, 'POST', '/api/indices/backtest', { aboveSma200: 'false' })).status, 400);
          assert.equal((await inv12(hIdx15, 'POST', '/api/indices/screener', { expression: 123 })).status, 400);
          assert.equal((await inv12(hIdx15, 'POST', '/api/indices/screener', { rules: [{ field: 'bogus', op: '>', value: 1 }], notify: true })).status, 400);
          assert.equal((await inv12(hAsst16, 'POST', '/api/assistant/ask', { question: 'hi', privacyMode: 'false' })).status, 400);
          // Non-admin indicator health recomputes anomalyCount/status from visible checks and nulls mixed-table checked counts
          const prevHealthRow16 = db.prepare("SELECT value FROM meta WHERE key = 'indicator_health_json'").get();
          try {
            db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('indicator_health_json', ?)").run(JSON.stringify({
              status: 'anomalies',
              anomalyCount: 3,
              holdingsCount: 42,
              checks: [
                { id: 'canonical_coverage', passed: true, checked: 1000, issueCount: 0, detail: '1000 canonical', issues: [] },
                { id: 'accounting_invariants', passed: true, checked: 2042, issueCount: 0, detail: '2042 table rows verified', issues: [] },
                { id: 'ohlcv_parity', passed: false, checked: 12, issueCount: 3, detail: '12 holding charts', issues: ['secret'] },
              ],
              guardedSymbols: [],
            }));
            const nonAdm16 = await invokeMkt('GET', '/api/market/indicators/health', false);
            assert.equal(nonAdm16.json.health.anomalyCount, 0, 'Non-admin anomalyCount must exclude redacted holding-scoped check anomalies');
            assert.equal(nonAdm16.json.health.status, 'verified', 'Non-admin status must be verified when all visible checks pass');
            const acctChk16 = nonAdm16.json.health.checks.find((c) => c.id === 'accounting_invariants');
            assert.equal(acctChk16.checked, null, 'Non-admin accounting_invariants.checked must be null');
            assert.equal(acctChk16.detail.includes('2042'), false, 'Non-admin accounting_invariants.detail must not embed global holding-inclusive row count');
          } finally {
            if (prevHealthRow16) db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('indicator_health_json', ?)").run(prevHealthRow16.value);
            else db.prepare("DELETE FROM meta WHERE key = 'indicator_health_json'").run();
          }
          // getIndicatorSyncStatus redacts admin fields when isAdmin=false
          const stNonAdm16 = getIndSt16(new Date(), wlSub12, { isAdmin: false });
          assert.equal(stNonAdm16.lastManualRun, null);
          if (stNonAdm16.inLastRun) {
            assert.equal(stNonAdm16.inLastRun.holdingsUpdated, null);
            assert.equal(stNonAdm16.inLastRun.durationMs, null);
          }

          // Pass 17 Layer 1 & Layer 2 regressions
          const { listIndianPortfolioTargets: listInTgt17 } = await import('../db/instrumentsAndPurge.mjs');
          assert.deepEqual(listInTgt17(123), []);
          assert.deepEqual(store.listSavedViews(wlSub12, 0), []);
          assert.deepEqual(store.listSavedViews(wlSub12, {}), []);
          assert.deepEqual(store.listPaperTrades(wlSub12, 0), []);
          assert.deepEqual(store.listPaperTrades(wlSub12, {}), []);
          // Down-day close must not drift monotonically across repeated revalueAllPortfoliosForFx at same FX
          const fxSub17 = `p17_fx_${Date.now()}`;
          store.ensureUser(fxSub17, { email: 'fx17@t.local', name: 'FX17' });
          try {
            const r17 = 86.1234;
            db.prepare("INSERT OR REPLACE INTO user_portfolios (sub, as_of, cash, summary_json, sectors_json, prices_updated_at) VALUES (?, '2026-12-26', 0, ?, '[]', '2026-12-26T00:00:00Z')").run(fxSub17, JSON.stringify({ usdInr: r17 }));
            db.prepare("INSERT INTO holdings (sub, sym, exch, market, qty, avg, ltp, close, ltp_usd, avg_usd, inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, score, fund_score, tech_score, signal, fundamentals_json, tech_json, score_breakdown_json) VALUES (?, 'DRIFT', 'NASDAQ', 'US', 10, 1200, 1148.02, 1170.99, 13.33, 13.9, 12000, 11480.2, -519.8, -4.33, -229.7, -1.96, 100, 50, 30, 20, 'Hold', '{}', '{}', '{}')").run(fxSub17);
            for (let i = 0; i < 10; i++) store.revalueAllPortfoliosForFx(r17, { onlySub: fxSub17, source: 'test' });
            const dRow17 = db.prepare("SELECT ltp, close FROM holdings WHERE sub = ? AND sym = 'DRIFT'").get(fxSub17);
            assert.equal(dRow17.close, 1170.99, `Down-day close must not drift on repeated same-FX revalue (got ${dRow17.close})`);
          } finally {
            store.deleteUserAccount(fxSub17);
          }
          // Tax-lots market validation, backtest validation, refresh mode validation, cashflows/deals/paper enums, health flagCounts/quarantinedCount
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/tax-lots', { sym: 'AAPL', qty: 1, buyPrice: 100, market: 'EU' })).status, 400);
          assert.equal((await inv12(hIdx15, 'POST', '/api/indices/backtest', { index: 'BOGUS' })).status, 400);
          assert.equal((await inv12(hIdx15, 'POST', '/api/indices/backtest', { minScore: 'abc' })).status, 400);
          assert.equal((await inv12(hIdx15, 'POST', '/api/indices/backtest', { rankBy: 'bogus' })).status, 400);
          assert.equal((await inv12(handleIntradayRoutes, 'POST', '/api/market/intraday/refresh', { mode: 'AUTO' })).status, 400);
          assert.equal((await inv12(hIdx15, 'POST', '/api/indices/refresh', { mode: 'FULL' })).status, 400);
          assert.equal((await inv12(handleWealthRoutes, 'POST', '/api/wealth/cashflows', { amount: 100, kind: 'withdraw' })).status, 400);
          assert.equal((await inv12(handleWealthRoutes, 'POST', '/api/wealth/deals', { sym: 'TCS', dealType: 'PLEDGE' })).status, 400);
          assert.equal((await inv12(handleLabsRoutes, 'POST', '/api/labs/paper/order', { sym: 'TCS', side: 'SHORT', qty: 1 })).status, 400);
          const prevHealthRow17 = db.prepare("SELECT value FROM meta WHERE key = 'indicator_health_json'").get();
          try {
            db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('indicator_health_json', ?)").run(JSON.stringify({
              status: 'verified', anomalyCount: 0, quarantinedCount: 4, holdingsCount: 10,
              flagCounts: { EXTREME_SESSION_MOVE: 7, QUARANTINED_NA_WIPEOUT: 4 },
              checks: [], guardedSymbols: [{ market: 'IN', sym: 'OFFIDX17', flags: ['QUARANTINED_NA_WIPEOUT'] }],
            }));
            const nonAdm17 = await invokeMkt('GET', '/api/market/indicators/health', false);
            assert.equal(nonAdm17.json.health.quarantinedCount, 0);
            assert.deepEqual(nonAdm17.json.health.flagCounts, {});
          } finally {
            if (prevHealthRow17) db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('indicator_health_json', ?)").run(prevHealthRow17.value);
            else db.prepare("DELETE FROM meta WHERE key = 'indicator_health_json'").run();
          }

          // Pass 18 Layer 1 & Layer 2 regressions
          assert.equal(store.openPaperTrade(wlSub12, { portfolioId: 123, sym: 'TCS', side: 'BUY', qty: 1, entryPrice: 100 }).status, 400, 'openPaperTrade must reject non-string portfolioId');
          assert.equal((await inv12(hAsst16, 'POST', '/api/assistant/ask', { question: '   ' })).status, 400, '/api/assistant/ask must reject empty/whitespace question');
          assert.equal((await inv12(hAsst16, 'POST', '/api/assistant/ask', { question: 42 })).status, 400, '/api/assistant/ask must reject non-string question');
          const { handleAccountRoutes: hAcc18 } = await import('../server/routes/account.mjs');
          const { handleBrokerRoutes: hBrk18 } = await import('../server/routes/brokers.mjs');
          const { handleWatchlistRoutes: hWl18 } = await import('../server/routes/watchlist.mjs');
          assert.equal((await inv12(hAcc18, 'POST', '/api/data/purge', { brokers: 'zerodha' })).status, 400, '/api/data/purge must reject non-array brokers');
          assert.equal((await inv12(hIdx15, 'POST', '/api/indices/screener', { universe: ['ALL'] })).status, 400, 'screener must reject non-string universe');
          assert.equal((await inv12(hIdx15, 'POST', '/api/indices/screener', { rules: [{ field: 'bogus', op: '>', value: 1 }] })).status, 400, 'screener must reject invalid structured rule even when notify=false');
          assert.equal((await inv12(hIdx15, 'POST', '/api/indices/screener', { rules: [], sortBy: 'bogus' })).status, 400, 'screener must reject invalid sortBy');
          assert.equal((await inv12(hIdx15, 'POST', '/api/indices/screener', { rules: [], sortDir: 'sideways' })).status, 400, 'screener must reject invalid sortDir');
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/saved-views', { kind: 'custom_screen', name: 'BadUni18', config: { universe: 'MARS' } })).status, 400, 'saved-views custom_screen must reject unknown config.universe');
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/alerts', { sym: 'TCS', kind: 'price_above', threshold: 100, market: 'EU' })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/earnings', { sym: 'TCS', verdict: 'GREAT' })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/assets', { name: 'MF18', planType: 'Regular' })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/journal', { sym: 'TCS', conviction: 'extreme' })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/trailing-stops', { sym: 'TCS', mode: 'pct', param: 5, market: 'EU' })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/tax-lots/adjust-action', { sym: 'TCS', actionType: 'demerger', effectiveDate: '2026-12-01', costRetentionPct: 'abc' })).status, 400);
          assert.equal((await inv12(handleWealthRoutes, 'POST', '/api/wealth/sips', { name: 'S18', amount: 1000, frequency: 'daily' })).status, 400);
          assert.equal((await inv12(handleWealthRoutes, 'POST', '/api/wealth/news', { sym: 'TCS', title: 'Hi', sentiment: 'hype' })).status, 400);
          assert.equal((await inv12(handleWealthRoutes, 'POST', '/api/wealth/import-tradebook', { csvText: 'a,b\n1,2', defaultMarket: 'EU' })).status, 400);
          assert.equal((await inv12(handleLabsRoutes, 'POST', '/api/labs/paper', { name: 'P18', strategy: 'yolo' })).status, 400);
          assert.equal((await inv12(handleLabsRoutes, 'POST', '/api/labs/paper/order', { sym: 'TCS', qty: 1, market: 'EU' })).status, 400);
          assert.equal((await inv12(handleLabsRoutes, 'POST', '/api/labs/paper/order', { sym: 'TCS', qty: 1, reviewCadence: 'yearly' })).status, 400);
          assert.equal((await inv12(handleLabsRoutes, 'POST', '/api/labs/paper/order', { sym: 'TCS', qty: 1, signalAtEntry: 'Hype' })).status, 400);
          assert.equal((await inv12(handleLabsRoutes, 'POST', '/api/labs/filings', { sym: 'TCS', guidanceStatus: 'CUT' })).status, 400);
          assert.equal((await inv12(handleLabsRoutes, 'POST', '/api/labs/filings', { sym: 'TCS', market: 'EU' })).status, 400);
          assert.equal((await inv12(hWl18, 'PUT', '/api/watchlist', { items: [{ sym: 'TCS', market: 'EU' }] })).status, 400);
          assert.equal((await inv12(hBrk18, 'POST', '/api/brokers/import-csv', { broker: 'zeroda', csvText: 'a,b' })).status, 400);
          assert.equal((await inv12(hBrk18, 'POST', '/api/brokers/import-csv', { broker: 'zerodha', cash: -50, csvText: 'a,b' })).status, 400);

          // Pass 19 Layer 1 & Layer 2 regressions
          assert.deepEqual(store.revalueAllPortfoliosForFx(90, { onlySub: 0 }), { updatedUsers: 0, updatedHoldings: 0, updatedWatchlist: 0 });
          assert.deepEqual(store.revalueAllPortfoliosForFx(90, { onlySub: {} }), { updatedUsers: 0, updatedHoldings: 0, updatedWatchlist: 0 });
          assert.equal(store.purgeExpiredIntradayTradeBook(new Date(), { sub: 0 }).purgedCount, 0);
          assert.equal(store.purgeExpiredIntradayTradeBook(new Date(), { sub: {} }).purgedCount, 0);
          assert.equal(store.saveView(wlSub12, { id: ['sv_abc'], name: 'X', config: {} }).status, 400);
          assert.equal(store.deleteUserAccount(['not-a-str']), false);
          assert.equal(store.deleteUserAccount({}), false);
          assert.equal(store.openPaperTrade(wlSub12, { sym: 'TCS', qty: 1, entryPrice: 100, entryDate: [] }).status, 400);
          assert.equal(store.openPaperTrade(wlSub12, { sym: 'TCS', qty: 1, entryPrice: 100, entryDate: ['2026-12-01'] }).status, 400);
          // Legacy suffixed .US paper trade with entry_fx_rate=1 must not return entryFxRate: 1 and must overwrite on close
          const legPf19 = store.createPaperPortfolio(wlSub12, { name: 'LegFX19', initialCash: 100000 });
          db.prepare("INSERT INTO paper_trades (id, sub, portfolio_id, sym, market, side, qty, entry_price, entry_fx_rate, entry_date, status, opened_at) VALUES ('pt_leg19', ?, ?, 'HAL.US', 'IN', 'BUY', 10, 30, 1, '2026-12-01', 'open', '2026-12-01T00:00:00Z')").run(wlSub12, legPf19);
          const legRow19 = store.listPaperTrades(wlSub12, legPf19).find((t) => t.id === 'pt_leg19');
          assert.equal(legRow19.market, 'US');
          assert.equal(legRow19.entryFxRate, null, 'Legacy .US paper trade with entry_fx_rate=1 must normalize to null');
          assert.equal(store.closePaperTrade(wlSub12, 'pt_leg19', 40, 86, '2026-12-05'), true);
          assert.equal(db.prepare("SELECT entry_fx_rate FROM paper_trades WHERE id = 'pt_leg19'").get().entry_fx_rate, 86, 'closePaperTrade must lock valid settlement FX');
          // Screener operator/value type validation, snapshot date/index validation, custom_screen alertEnabled boolean
          assert.equal((await inv12(hIdx15, 'POST', '/api/indices/screener', { rules: [{ field: 'sector', op: 'contains', value: '' }] })).status, 400);
          assert.equal((await inv12(hIdx15, 'POST', '/api/indices/screener', { rules: [{ field: 'sector', op: '>', value: 'IT' }] })).status, 400);
          assert.equal((await inv12(hIdx15, 'POST', '/api/indices/screener', { rules: [{ field: 'roe', op: 'contains', value: 20 }] })).status, 400);
          assert.equal((await inv12(hIdx15, 'POST', '/api/indices/screener', { rules: [{ field: 'roe', op: '>', value: 'abc' }] })).status, 400);
          assert.equal((await inv12(hIdx15, 'POST', '/api/indices/screener', { expression: 'SECTOR > IT' })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/saved-views', { kind: 'custom_screen', name: 'BadAE19', config: { alertEnabled: 'false' } })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/snapshots', { day: '2099-01-01' })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/snapshots', { day: '2026-02-30' })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/snapshots', { niftyClose: -100 })).status, 400);

          // Pass 20 Layer 1 & Layer 2 regressions
          assert.deepEqual(store.revalueAllPortfoliosForFx(90, { onlySub: '' }), { updatedUsers: 0, updatedHoldings: 0, updatedWatchlist: 0 });
          assert.deepEqual(store.revalueAllPortfoliosForFx(90, { sub: '' }), { updatedUsers: 0, updatedHoldings: 0, updatedWatchlist: 0 });
          assert.equal(store.purgeExpiredIntradayTradeBook(new Date(), { sub: '' }).purgedCount, 0);
          assert.equal(store.adjustLotsForCorporateAction(wlSub12, { sym: 'TCS', actionType: 'split', ratioNew: 2, ratioOld: 1, effectiveDate: [] }).status, 400);
          const bkSub20 = `p20_bk_${Date.now()}`;
          store.ensureUser(bkSub20, { email: 'bk20@t.local', name: 'BK20' });
          try {
            const bkRes20 = store.restoreUserBackupData(bkSub20, { version: 1, paperPortfolios: [{ id: [], name: 'ArrId', initialCash: 50000 }], paperTrades: [{ portfolioId: undefined, sym: 'TCS', market: 'IN', qty: 10, entryPrice: 100, status: 'open' }] });
            assert.equal(bkRes20.paperTrades, 0, 'Backup portfolio with array id must not attach orphan paperTrades');
          } finally {
            store.deleteUserAccount(bkSub20);
          }
          const { refreshUsdInrRate: rfx20 } = await import('../server/utils/fxRateSync.mjs');
          assert.equal((await rfx20({ onlySub: '' })).ok, false, 'refreshUsdInrRate must reject empty-string onlySub');
          const { runIndicatorSync: ris20 } = await import('../server/utils/indicatorSync.mjs');
          assert.equal((await ris20({ userSub: 0 })).ok, false, 'runIndicatorSync must reject falsy non-string userSub');
          assert.equal((await inv12(hIdx15, 'POST', '/api/indices/screener', { expression: 'PE ~ 25' })).status, 400);
          assert.equal((await inv12(hIdx15, 'POST', '/api/indices/screener', { expression: 'SECTOR ~ "   "' })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/alerts', { sym: 'TCS', kind: 'sl_hit', threshold: [] })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/tax-lots', { sym: 'TCS', qty: 1, buyPrice: 100, buyDate: '2026-02-30' })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/assets', { name: 'Bad20', invested: -10 })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/journal', { sym: 'TCS', priceAtEntry: -5 })).status, 400);
          assert.equal((await inv12(handleWealthRoutes, 'POST', '/api/wealth/cashflows', { amount: 100, flowDate: '2026-02-30' })).status, 400);
          assert.equal((await inv12(handleWealthRoutes, 'POST', '/api/wealth/cashflows', { amount: 100, sym: 'BAD$$$' })).status, 400);
          assert.equal((await inv12(handleWealthRoutes, 'POST', '/api/wealth/sips', { name: 'S20', amount: 100, sym: 'BAD$$$' })).status, 400);
          assert.equal((await inv12(handleWealthRoutes, 'POST', '/api/wealth/deals', { sym: 'TCS', qty: -1 })).status, 400);
          const nonAdm20 = await invokeMkt('GET', '/api/market/indicators/health', false);
          const pubTot20 = (store.getIndexStocks('NIFTY500') || []).length + (store.getUsIndexStocks('ALL') || []).length;
          assert.equal(nonAdm20.json.canonical.total, pubTot20, 'Non-admin canonical.total must reflect only public index count');
          if (nonAdm20.json.health) {
            assert.equal(nonAdm20.json.health.totalInstruments, pubTot20, 'Non-admin health.totalInstruments must reflect only public index count');
          }
          // Pass 21 L1/L2 regressions: null-prototype/toString:null text objects never throw TypeError or store [object Object],
          // saveView returns uniform 404 on unmatched sv_*, route bounds match DB bounds, optional ISO dates enforce 1900-2100
          // & defaulted buyDate ordering, and listNotificationChannelSubs supports SQL admin filtering without pre-filter cap
          const badObj21 = { toString: null };
          const al21 = await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/alerts', { sym: 'TCS', kind: 'price_below', threshold: 100, note: badObj21 });
          assert.equal(al21.status, 200, 'Alert with toString:null note must sanitize instead of throwing 500');
          assert.equal((store.listAlerts(wlSub12).find((a) => a.id === al21.json.id) || {}).note, '');
          const sh21 = await inv12(handleWealthRoutes, 'POST', '/api/wealth/shares', { title: badObj21 });
          assert.equal(sh21.status, 200, 'Share with toString:null title must fall back instead of throwing 500');
          const { sanitizeChecklistItems: sci21 } = await import('../src/utils/checklistSpec.js');
          assert.equal(sci21([{ id: badObj21, checked: true }]).filter((i) => i.checked).length, 0);
          const svMiss21 = store.saveView(wlSub12, { id: 'sv_does_not_exist_21', kind: 'screen', name: 'X', config: {} });
          assert.equal(svMiss21.status, 404, 'saveView must return uniform 404 on unmatched sv_* id');
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/assets', { name: 'MF21', expenseRatio: 12 })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/assets', { name: 'FD21', interestRate: 35 })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/assets', { name: 'NAV21', lastNav: 0 })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/assets', { name: 'MAT21', maturityDate: '2150-01-01' })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/tax-lots', { sym: 'TCS', qty: 1, buyPrice: 100, buyDate: '1850-01-01' })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/tax-lots', { sym: 'TCS', qty: 1, buyPrice: 100, soldDate: '2024-01-01', soldPrice: 110 })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/earnings', { sym: 'TCS', resultDate: '2026-02-30' })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/trailing-stops', { sym: 'TCS', mode: 'pct', param: 10, peakDate: 'bad-date' })).status, 400);
          assert.equal((await inv12(handleWealthRoutes, 'POST', '/api/wealth/trades', { sym: 'TCS', qty: 1, buyPrice: 100, sellPrice: 110, sellDate: '2024-01-01' })).status, 400);
          assert.equal((await inv12(handleWealthRoutes, 'POST', '/api/wealth/news', { sym: 'TCS', title: 'Hi', publishedAt: '2026-02-30' })).status, 400);
          assert.equal((await inv12(handleWealthRoutes, 'POST', '/api/wealth/goals', { name: 'G21', targetAmount: 1000, expectedCagr: 999 })).status, 400);
          assert.equal((await inv12(handleWealthRoutes, 'POST', '/api/wealth/sips', { name: 'S21', amount: 1000, dayOfMonth: 0 })).status, 400);
          assert.equal((await inv12(handleWealthRoutes, 'POST', '/api/wealth/family', { name: 'F21', equityInr: -10 })).status, 400);
          assert.equal((await inv12(handleWealthRoutes, 'POST', '/api/wealth/shares', { title: 'T21', ttlDays: 999 })).status, 400);
          assert.equal((await inv12(handleLabsRoutes, 'POST', '/api/labs/paper/order', { sym: 'TCS', side: 'BUY', qty: 1, entryPrice: 100, sl: '90x' })).status, 400);
          assert.equal((await inv12(handleLabsRoutes, 'POST', '/api/labs/paper/order', { sym: 'TCS', side: 'BUY', qty: 1, entryPrice: 100, scoreAtEntry: 999 })).status, 400);
          assert.equal((await inv12(handleLabsRoutes, 'POST', '/api/labs/filings', { sym: 'TCS', title: 'Q3', promoterPct: 'abc' })).status, 400);
          assert.deepEqual(store.listNotificationChannelSubs({ subs: [], emails: [] }), []);
          // Pass 22 L2 regressions: { toString: null } in customScreener/watchlist/extractKiteRequestToken never throws TypeError; goals/sips require >= 1
          const { runCustomScreener: rcs22 } = await import('../server/utils/customScreener.mjs');
          assert.equal(rcs22([{ sym: 'TCS', sector: 'IT', score: 70 }], [{ field: badObj21, op: '==', value: 'IT' }]).matchedCount, 1);
          assert.equal(rcs22([{ sym: 'TCS', sector: 'IT', score: 70 }], [{ field: 'sector', op: '==', value: badObj21 }]).matchedCount, 0);
          assert.equal(rcs22([{ sym: 'TCS', sector: 'IT', score: 70 }], [], { sortBy: badObj21 }).matchedCount, 1);
          const { extractKiteRequestToken: ekrt22 } = await import('../server/utils/kiteParsers.mjs');
          assert.equal(ekrt22(badObj21), '');
          const { handleWatchlistRoutes: hwl22 } = await import('../server/routes/watchlist.mjs');
          assert.equal((await inv12(hwl22, 'PUT', '/api/watchlist', { items: [{ sym: 'TCS', exch: badObj21 }] })).status, 200);
          assert.equal((await inv12(handleWealthRoutes, 'POST', '/api/wealth/goals', { name: 'G22', targetAmount: 0.5 })).status, 400);
          assert.equal((await inv12(handleWealthRoutes, 'POST', '/api/wealth/sips', { name: 'S22', amount: 0.5 })).status, 400);
          // Pass 23 L2 regressions: CAS JSON rejects object names and survives { toString: null } folio; trades/tax-lots reject dust qty < 1e-6
          const { parseCasHoldingsText: pcas23 } = await import('../server/utils/amfiSync.mjs');
          const casObj23 = pcas23(JSON.stringify([{ name: {}, folio: {}, current: 1000 }, { name: 'SBI Bluechip', folio: { toString: null }, amfi: 122639, current: 2000 }]));
          assert.equal(casObj23.error, null);
          assert.equal(casObj23.items.length, 1);
          assert.equal(casObj23.items[0].name, 'SBI Bluechip');
          assert.equal(casObj23.items[0].folio, '');
          assert.equal(casObj23.items[0].amfiCode, '122639');
          assert.equal((await inv12(handleWealthRoutes, 'POST', '/api/wealth/trades', { sym: 'AAPL', market: 'US', qty: 1e-9, buyPrice: 100, sellPrice: 110 })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/tax-lots', { sym: 'AAPL', market: 'US', qty: 1e-9, buyPrice: 100 })).status, 400);
          // Pass 24 L1+L2 regressions: CAS CSV units*nav overflow skips row; CAS JSON folio 0 preserved; FIFO skips sub-1e-6 dust; backup skips sub-1e-6 taxLots/closedTrades
          const casInf24 = pcas23('Scheme Name,Units,NAV\nFund Inf Direct,1e308,10');
          assert.equal(casInf24.items.length, 0);
          const casZeroFolio24 = pcas23(JSON.stringify({ folios: [{ folio: 0, schemes: [{ name: 'Folio Zero Fund', current: 500 }] }] }));
          assert.equal(casZeroFolio24.items.length, 1);
          assert.equal(casZeroFolio24.items[0].folio, '0');
          const { parseAndMatchTradebook: pmt24 } = await import('../server/utils/tradebookImport.mjs');
          const tbDust24 = pmt24('symbol,trade_date,trade_type,quantity,price\nAAPL,2026-01-01,BUY,1.0000004,100\nAAPL,2026-01-02,SELL,1,110\nAAPL,2026-01-03,SELL,0.00001,120');
          assert.equal(tbDust24.closedTrades.length, 1);
          assert.equal(tbDust24.closedTrades[0].qty, 1);
          assert.ok(tbDust24.closedTrades.every((ct) => ct.qty >= 1e-6));
          const tbRem24 = pmt24('symbol,trade_date,trade_type,quantity,price\nAAPL,2026-01-01,BUY,1.000002,100\nAAPL,2026-01-02,SELL,1,110');
          assert.equal(tbRem24.openLots.length, 1);
          assert.equal(tbRem24.openLots[0].qty, 0.000002);
          const { restoreUserBackupData: rub24 } = await import('../db/backup.mjs');
          const bkRes24 = rub24(wlSub12, {
            version: 1,
            taxLots: [{ sym: 'AAPL', market: 'US', qty: 1e-9, buyPrice: 100 }, { sym: 'MSFT', market: 'US', qty: 1e-6, buyPrice: 200 }],
            closedTrades: [{ sym: 'AAPL', market: 'US', qty: 4e-7, buyPrice: 100, sellPrice: 110 }, { sym: 'MSFT', market: 'US', qty: 1e-6, buyPrice: 200, sellPrice: 210 }],
          });
          assert.equal(bkRes24.taxLots, 1);
          assert.equal(bkRes24.closedTrades, 1);
          // Pass 25 L1 regressions: backup restore skips out-of-range/malformed goals, sips, trailingStops, taxLots buyPrice, alerts; reverse split preserves dust lot cost basis
          const bkRes25 = rub24(wlSub12, {
            version: 1,
            goals: [{ name: 'Tiny', targetAmount: 0.5 }, { name: 'Huge', targetAmount: 1e14 }, { name: 'Ok', targetAmount: 1000 }],
            sips: [{ name: 'TinyS', amount: 0.25 }, { name: 'HugeS', amount: 1e13 }, { name: 'OkS', amount: 500 }],
            trailingStops: [
              { sym: 'INFY', mode: 'pct', param: 0.01, peakPrice: 100 },
              { sym: 'INFY', mode: 'pct', param: 99, peakPrice: 100 },
              { sym: 'WIPRO', mode: 'atr', param: 0.01, peakPrice: 100 },
              { sym: 'TCS', mode: 'pct', param: 10, peakPrice: 3000 },
            ],
            taxLots: [
              { sym: 'TCS', qty: 2, buyPrice: -10 },
              { sym: 'TCS', qty: 2 },
              { sym: 'TCS', qty: 2, buyPrice: 0 },
            ],
            alerts: [
              { sym: 'TCS', kind: 'price_above', threshold: 0 },
              { sym: 'TCS', kind: 'rsi_below', threshold: 150 },
              { sym: 'TCS', kind: 'bad_kind', threshold: 100 },
              { sym: 'TCS', kind: 'sl_hit', threshold: -5 },
              { sym: 'TCS', kind: 'sl_hit' },
              { sym: 'TCS', kind: 'price_above', threshold: 4000 },
            ],
          });
          assert.equal(bkRes25.goals, 1);
          assert.equal(bkRes25.sips, 1);
          assert.equal(bkRes25.trailingStops, 1);
          assert.equal(bkRes25.taxLots, 1);
          assert.equal(bkRes25.alerts, 2);
          const dustLot25 = store.createTaxLot(wlSub12, { sym: 'DUST25', market: 'IN', buyDate: '2026-01-01', qty: 0.000001, buyPrice: 100 });
          store.adjustLotsForCorporateAction(wlSub12, { sym: 'DUST25', market: 'IN', actionType: 'split', ratioNew: 1, ratioOld: 100, effectiveDate: '2026-06-01' });
          const dustAfter25 = store.listTaxLots(wlSub12).find((l) => l.id === dustLot25);
          assert.equal(dustAfter25.qty, 0.000001);
          assert.equal(dustAfter25.buyPrice, 100);
          // Pass 25 L2 regressions: CAS upper bounds, overlapXray finite guards, trailing-stop/tax-lot/trade/cashflow/alert/asset caps, validateWhatsappConfig { toString: null }
          assert.equal(pcas23(JSON.stringify([{ name: 'Huge MF', current: 1e308 }])).items.length, 0);
          assert.equal(pcas23('Scheme Name,Current Value\nHuge CSV MF,1e308').items.length, 0);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/assets', { name: 'BigDer', category: 'mutual_fund', units: 1e12, lastNav: 1e9 })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/trailing-stops', { sym: 'TCS', mode: 'pct', param: 10, peakPrice: 1e308 })).status, 400);
          assert.equal((await inv12(handleAnalyticsRoutes, 'POST', '/api/analytics/tax-lots', { sym: 'TCS', market: 'IN', qty: 1e308, buyPrice: 100 })).status, 400);
          assert.equal((await inv12(handleWealthRoutes, 'POST', '/api/wealth/trades', { sym: 'TCS', market: 'IN', qty: 1e12, buyPrice: 10, sellPrice: 20 })).status, 400);
          assert.equal((await inv12(handleWealthRoutes, 'POST', '/api/wealth/cashflows', { amount: 1e14, kind: 'deposit' })).status, 400);
          const { computeStockFundOverlap: ov25 } = await import('../server/utils/overlapXray.mjs');
          const ovRes25 = ov25([], Array.from({ length: 15 }, (_, i) => ({ category: 'mutual_fund', name: `HDFC Nifty 50 Index Fund ${i}`, current: 1e308 })), 86);
          assert.ok(Number.isFinite(ovRes25.summary.totalLookthroughInr) && Number.isFinite(ovRes25.summary.fundLookthroughInr));
          assert.ok(ovRes25.topConcentrations.every((r) => Number.isFinite(r.totalWt) && Number.isFinite(r.indirectWt)));
          const { validateWhatsappConfig: vwa25 } = await import('../server/utils/whatsappDelivery.mjs');
          assert.ok(vwa25({ provider: badObj21 }).error);
          // Pass 26 L1 regressions: backup upper-bound parity, adjustLotsForCorporateAction rawQ<1e-6 & overflow, pruneExpiredIpos close_date-less IPO, tradebookImport cashflow/charges bounds
          const bkRes26 = rub24(wlSub12, {
            version: 1,
            alerts: [{ sym: 'TCS', kind: 'price_above', threshold: 1e12 }, { sym: 'TCS', kind: 'price_above', threshold: 100, lastValue: 1e308 }],
            taxLots: [{ sym: 'TCS', qty: 1e12, buyPrice: 10 }, { sym: 'TCS', qty: 1, buyPrice: 1e12 }],
            closedTrades: [{ sym: 'TCS', qty: 1e12, buyPrice: 10, sellPrice: 20 }],
            trailingStops: [{ sym: 'TCS', mode: 'bogus', param: 10, peakPrice: 100 }, { sym: 'TCS', mode: 'pct', param: 10, peakPrice: 1e12 }],
            cashflows: [{ amount: 1e14, kind: 'deposit' }],
            otherAssets: [{ name: 'Big26', units: 1e12, lastNav: 1e9 }],
            goals: [{ name: 'G26', targetAmount: 1000, currentAmount: 1e14 }],
            familyMembers: [{ name: 'F26', equityInr: 1e14 }],
            insiderDeals: [{ sym: 'TCS', valueInr: 1e15 }],
            journal: [{ sym: 'TCS', priceAtEntry: 1e12 }],
            filingNotes: [{ sym: 'TCS', title: 'FN26', cfoToPat: 1e8 }],
            snapshots: [{ day: '2026-12-20', usdInr: 0.01, invested: 100, current: 100 }],
          });
          for (const k of ['alerts', 'taxLots', 'closedTrades', 'trailingStops', 'cashflows', 'otherAssets', 'goals', 'familyMembers', 'insiderDeals', 'journal', 'filingNotes', 'snapshots']) {
            assert.equal(bkRes26[k], 0, `Pass 26 backup should skip out-of-range ${k}`);
          }
          const rndLot26 = store.createTaxLot(wlSub12, { sym: 'RND26', market: 'IN', buyDate: '2026-01-01', qty: 0.000001, buyPrice: 100 });
          store.adjustLotsForCorporateAction(wlSub12, { sym: 'RND26', market: 'IN', actionType: 'split', ratioNew: 2, ratioOld: 3, effectiveDate: '2026-06-01' });
          assert.equal(store.listTaxLots(wlSub12).find((l) => l.id === rndLot26).buyPrice, 100);
          db.prepare("INSERT OR REPLACE INTO ipos (id, name, market, status, open_date, close_date, listing_date) VALUES ('us-noclose-26', 'US Debut 26', 'US', 'upcoming', '2020-01-01', NULL, '2020-01-15')").run();
          store.pruneExpiredIpos(14, { force: true });
          assert.equal(db.prepare("SELECT 1 FROM ipos WHERE id = 'us-noclose-26'").get(), undefined);
          const tbBig26 = pmt24('symbol,trade_date,trade_type,quantity,price,charges\nTCS,2026-01-01,BUY,1000000000,100000000,100000000\nTCS,2026-01-02,SELL,1000000000,100000000,100000000');
          assert.equal(tbBig26.cashflows.length, 0);
          assert.equal(tbBig26.closedTrades[0].charges, 2e8);
          // Pass 27 L1+L2 regressions: Mode A charges<=2e8, adjustLotsForCorporateAction 1e9/1e8 cap, updateOtherAssetNav 1e9/1e13 cap, pruneExpiredIpos single flip count
          const tbModeA27 = pmt24('symbol,buy_date,sell_date,quantity,buy_price,sell_price,charges\nTCS,2026-01-01,2026-01-02,10,100,200,200000000\nTCS,2026-01-01,2026-01-02,10,100,200,200000001');
          assert.equal(tbModeA27.closedTrades.length, 1);
          const capLot27 = store.createTaxLot(wlSub12, { sym: 'CAP27', market: 'IN', buyDate: '2026-01-01', qty: 1e9, buyPrice: 10 });
          const capAdj27 = store.adjustLotsForCorporateAction(wlSub12, { sym: 'CAP27', market: 'IN', actionType: 'split', ratioNew: 2, ratioOld: 1, effectiveDate: '2026-06-01' });
          assert.equal(capAdj27.status, 400);
          assert.equal(store.listTaxLots(wlSub12).find((l) => l.id === capLot27).qty, 1e9);
          const navAsset27 = store.createOtherAsset(wlSub12, { name: 'NAV27', category: 'mutual_fund', units: 1e12, current: 100 });
          assert.equal(store.updateOtherAssetNav(wlSub12, navAsset27, { nav: 100, navDate: '2026-12-26' }), false);
          assert.equal(store.updateOtherAssetNav(wlSub12, navAsset27, { nav: 2e9, navDate: '2026-12-26' }), false);
          db.prepare("INSERT OR REPLACE INTO ipos (id, name, market, status, open_date, close_date, listing_date) VALUES ('us-flip-27', 'US Flip 27', 'US', 'upcoming', '2020-01-01', NULL, '2020-01-15')").run();
          assert.equal(store.pruneExpiredIpos(14, { force: true }).flipped, 1);

          // Security audit regressions: enforceVerifiedReady strips forged market fields, parseCookies first-wins, prompts avoid inline cash/fx, WS engine fail-closed & rollover preservation
          store.saveWatchlist(wlSub12, [{ sym: 'SECWL28', market: 'IN', exch: 'NSE', status: 'ready', ltp: 1500, signal: 'Buy', score: 75, tech: { rsi: 55 } }]);
          const forgedWl = store.saveWatchlist(wlSub12, [
            { sym: 'SECWL28', market: 'IN', exch: 'NSE', status: 'ready', ltp: 99999, signal: 'Strong Buy', score: 99, targetBuy: 1400, tech: { rsi: 10 } },
            { sym: 'NEWFORGE28', market: 'IN', exch: 'NSE', status: 'ready', ltp: 88888, signal: 'Strong Buy', score: 99 },
          ], { enforceVerifiedReady: true });
          const kept28 = forgedWl.items.find((x) => x.sym === 'SECWL28');
          const new28 = forgedWl.items.find((x) => x.sym === 'NEWFORGE28');
          assert.equal(kept28.ltp, 1500, 'enforceVerifiedReady must preserve DB ltp on ready watchlist item');
          assert.equal(kept28.targetBuy, 1400, 'enforceVerifiedReady must still allow user-editable targetBuy');
          assert.equal(new28.status, 'pending_fetch');
          assert.equal(new28.ltp, undefined, 'enforceVerifiedReady must strip forged market fields on new watchlist items');
          const { parseCookies: pc28 } = await import('../server/security.mjs');
          assert.equal(pc28({ headers: { cookie: 'kitedesk_session=first; kitedesk_session=tossed' } }).kitedesk_session, 'first', 'parseCookies must follow RFC 6265 first-cookie-wins');
          const { buildZerodhaSyncPrompt: bz28, buildIndmoneySyncPrompt: bi28 } = await import('../server/prompts.mjs');
          const zp28 = bz28('eval_u28', 'u@example.com', { allocateTemp: false });
          const ip28 = bi28('eval_u28', 'u@example.com', { allocateTemp: false });
          assert.ok(!zp28.includes('--cash <') && !ip28.includes('--usd-inr <'), 'Sync prompts must pass cash/usd_inr via --meta-file instead of inline shell flags');
          assert.throws(() => bz28('', 'u@example.com', { allocateTemp: false }), /Invalid userSub/);
          const { ingestKiteTickBatch: ikb28, resetIntradayWsEngine: rwe28 } = await import('../server/utils/intradayWsEngine.mjs');
          rwe28();
          const emptyFilt28 = ikb28([{ sym: 'PRIVSYM28', ltp: 500, ts: Date.parse('2026-12-24T10:05:00+05:30') }], { allowedNiftySyms: new Set(), persist: false });
          assert.equal(emptyFilt28.updated, 0, 'ingestKiteTickBatch must fail closed when allowedNiftySyms is an empty Set');
          rwe28();

          // Live-price Trade Book backend regressions: foldLiveQuoteInto5mResult, multi-strategy logged sync, and syncAndListIntradayTradeBook
          const {
            foldLiveQuoteInto5mResult,
            syncAndListIntradayTradeBook,
            invalidateIntradayCache,
          } = await import('../server/utils/intradayFetcher.mjs');
          const { hasDirtyIntradayWsBars, flushIntradayWsBarsIfDirty } = await import('../server/utils/intradayWsEngine.mjs');

          const fBaseTs = Math.floor(Date.parse('2026-12-28T10:05:00+05:30') / 1000);
          const fParsed = {
            sym: 'RELIANCE',
            prevClose: 1000,
            ltp: 1010,
            candles: [
              { ts: fBaseTs - 300, istDate: '2026-12-28', istTime: '10:00', o: 1002, h: 1008, l: 1000, c: 1006, v: 5000 },
              { ts: fBaseTs, istDate: '2026-12-28', istTime: '10:05', o: 1006, h: 1012, l: 1005, c: 1010, v: 6000 },
            ],
          };
          const foldedSame = foldLiveQuoteInto5mResult(fParsed, 1025, Date.parse('2026-12-28T10:08:30+05:30'));
          assert.equal(foldedSame.candles.length, 2, 'Live quote in same 5m window must update forming candle in place');
          assert.equal(foldedSame.candles[1].h, 1025);
          assert.equal(foldedSame.candles[1].c, 1025);
          assert.equal(foldedSame.ltp, 1025);
          assert.equal(foldedSame.dayPct, 2.5);
          const foldedNext = foldLiveQuoteInto5mResult(fParsed, 1030, Date.parse('2026-12-28T10:11:15+05:30'));
          assert.equal(foldedNext.candles.length, 3, 'Live quote in next 5m bucket must append single 10:10 bar');
          assert.equal(foldedNext.candles[2].istTime, '10:10');
          assert.equal(foldedNext.ltp, 1030);

          // listLoggedIntradayTradeBookStrategies returns all distinct logged strategies for user
          const tbLiveDay = '2026-12-28';
          const tbLiveNow = new Date('2026-12-28T10:15:00+05:30');
          store.syncIntradayTradeBookForUser(wlSub12, [
            {
              tradeDate: tbLiveDay, symbol: 'RELIANCE', strategyId: 'gap_fill_reversion', strategyName: 'Opening Gap-Fill Mean Reversion',
              signal: 'BUY', isReversal: false, candleTs: fBaseTs, candleTimeIst: '10:05',
              price: 1000, stopLoss: 985, target: 1030, reason: 'Gap-Fill', status: 'OPEN', exitPrice: 1005, exitTs: fBaseTs, exitTimeIst: '10:05', pnlPct: 0.5,
            },
            {
              tradeDate: tbLiveDay, symbol: 'TCS', strategyId: 'ttm_squeeze_break', strategyName: 'TTM Volatility Squeeze Breakout',
              signal: 'SELL', isReversal: false, candleTs: fBaseTs, candleTimeIst: '10:05',
              price: 4000, stopLoss: 4050, target: 3920, reason: 'Squeeze', status: 'OPEN', exitPrice: 3990, exitTs: fBaseTs, exitTimeIst: '10:05', pnlPct: 0.25,
            },
          ], { nowDate: tbLiveNow, ignoreClearedWatermark: true });
          const loggedStrats = store.listLoggedIntradayTradeBookStrategies(wlSub12, tbLiveDay);
          assert.equal(loggedStrats.includes('gap_fill_reversion'), true);
          assert.equal(loggedStrats.includes('ttm_squeeze_break'), true);

          // syncAndListIntradayTradeBook returns stats & handles invalid filter cleanly
          invalidateIntradayCache();
          const liveTbResp = syncAndListIntradayTradeBook(wlSub12, { nowDate: tbLiveNow });
          assert.ok(liveTbResp.stats && typeof liveTbResp.stats.total === 'number', 'syncAndListIntradayTradeBook must return computed stats');
          const invalidTbResp = syncAndListIntradayTradeBook(wlSub12, { symbol: 'BAD!', nowDate: tbLiveNow });
          assert.deepEqual(invalidTbResp.items, [], 'Invalid symbol filter must still return empty items');
          assert.equal(hasDirtyIntradayWsBars(), false);
          assert.equal(flushIntradayWsBarsIfDirty(0).flushed, 0);

          // End-to-end audit backend regressions: NSE+BSE dual-exchange volume isolation, rawCandles live fold, REST reconcile across WS rollover, needsPostCloseReconcile
          const { needsPostCloseReconcile } = await import('../server/utils/intradayFetcher.mjs');
          rwe28();
          const nseTok = 738561;
          const bseTok = 128083204;
          const tColl = Date.parse('2026-12-28T10:05:10+05:30');
          const collTicks = [
            { token: nseTok, sym: 'SYNTHCOLL28', exch: 'NSE', ltp: 1700, volume: 10_000_000, ts: tColl },
            { token: bseTok, sym: 'SYNTHCOLL28', exch: 'BSE', ltp: 1699, volume: 250_000, ts: tColl + 1000 },
            { token: nseTok, sym: 'SYNTHCOLL28', exch: 'NSE', ltp: 1701, volume: 10_005_000, ts: tColl + 2000 },
          ];
          const c1 = ikb28(collTicks, { allowedNiftySyms: new Set(['SYNTHCOLL28']), allowedNiftyTokens: new Set([nseTok]), nowMs: tColl + 2000, persist: false });
          assert.equal(c1.updated, 2, 'BSE tick for a Nifty 50 stock must be ignored by intraday WS engine');
          assert.equal(collTicks[1].bar, undefined, 'Rejected BSE tick must not receive an NSE bar snapshot');
          assert.equal(collTicks[2].bar?.v, 5000, 'BSE cumulative volume must not reset NSE lastCumVol or inflate NSE bar volume');
          assert.equal(collTicks[2].bar?.l, 1700, 'BSE price must not contaminate NSE bar low');
          rwe28();

          // Authoritative REST pull must still replace a completed WS bar even after WS has rolled into the next 5m bucket
          const restRollSym = 'SYNTHROLL28';
          try {
            const b1000 = Math.floor(Date.parse('2026-12-28T10:00:00+05:30') / 1000);
            const b1005 = b1000 + 300;
            store.upsertIntradayCandlesBatch([{
              sym: restRollSym,
              name: 'Synth Roll',
              sector: 'IT',
              ltp: 1010,
              prevClose: 1000,
              candles: [
                { ts: b1000, istDate: '2026-12-28', istTime: '10:00', o: 1000, h: 1005, l: 999, c: 1004, v: 999999999 },
                { ts: b1005, istDate: '2026-12-28', istTime: '10:05', o: 1004, h: 1010, l: 1003, c: 1010, v: 500 },
              ],
            }], { triggerSource: 'kite_ws_live', stampPullMeta: false });
            store.upsertIntradayCandlesBatch([{
              sym: restRollSym,
              name: 'Synth Roll',
              sector: 'IT',
              ltp: 1004,
              prevClose: 1000,
              candles: [
                { ts: b1000, istDate: '2026-12-28', istTime: '10:00', o: 1000, h: 1006, l: 998, c: 1004, v: 12345 },
              ],
            }], { triggerSource: 'scheduled_reconcile', stampPullMeta: false });
            const mergedRoll = store.getIntradayCandleRow(restRollSym);
            const healed1000 = mergedRoll?.candles?.find((c) => c.ts === b1000);
            const kept1005 = mergedRoll?.candles?.find((c) => c.ts === b1005);
            assert.equal(healed1000?.v, 12345, 'Authoritative REST pull must overwrite inflated WS volume on completed bar even when WS already rolled to 10:05');
            assert.equal(kept1005?.c, 1010, 'Newer WS forming bar must remain intact when REST reconciles an earlier completed bar');
          } finally {
            db.prepare('DELETE FROM intraday_candles WHERE sym = ?').run(restRollSym);
          }

          const foldedWithRaw = foldLiveQuoteInto5mResult(
            { ...fParsed, rawCandles: fParsed.candles.slice() },
            1026.5,
            Date.parse('2026-12-28T10:08:30+05:30')
          );
          assert.equal(foldedWithRaw.rawCandles.length, 3, 'foldLiveQuoteInto5mResult must append live tick to rawCandles');
          assert.equal(foldedWithRaw.rawCandles[2].c, 1026.5);

          assert.equal(needsPostCloseReconcile({ lastPulledAt: '2026-12-28T09:57:00.000Z' }, Date.parse('2026-12-28T15:32:00+05:30')), true, 'Should require post-close reconcile at 15:32 IST when last pull was 15:27 IST');
          assert.equal(needsPostCloseReconcile({ lastPulledAt: '2026-12-28T10:02:00.000Z' }, Date.parse('2026-12-28T15:33:00+05:30')), false, 'Should skip post-close reconcile once pulled after 15:31 IST');

          // IPO YouTube video matcher, RSS parser, and ipo_video_analyses DB persistence regressions
          const { matchVideosToIpos, parseYoutubeRssXml } = await import('../server/utils/ipoVideoScanner.mjs');
          const rssSample = `<feed><entry><yt:videoId>SlfUMqgZ4S8</yt:videoId><title>Oswal Cables IPO Review | Oswal Cables IPO latest GMP | Transline Technologies | Upcoming IPO GMP</title><published>2026-12-27T17:12:15+00:00</published></entry><entry><yt:videoId>bad</yt:videoId><title>Invalid ID</title></entry></feed>`;
          const rssParsed = parseYoutubeRssXml(rssSample);
          assert.equal(rssParsed.length, 1);
          assert.equal(rssParsed[0].videoId, 'SlfUMqgZ4S8');

          const mockIpos = [
            { id: 'test-oswal', name: 'Oswal Cables Ltd.', market: 'IN' },
            { id: 'test-transline', name: 'Transline Technologies Ltd.', market: 'IN' },
            { id: 'test-supreet', name: 'Supreet Chemicals Ltd.', market: 'IN' },
            { id: 'test-sagar', name: 'Sagar Defence Engineering Ltd.', market: 'IN' },
            { id: 'test-krishna', name: 'Krishna Buildspace Ltd.', market: 'IN' },
            { id: 'test-anjali', name: 'Anjali Labtech Ltd.', market: 'IN' },
            { id: 'test-us', name: 'Oswal US Corp', market: 'US' },
          ];
          const mockVideos = [
            { videoId: 'SlfUMqgZ4S8', title: 'Oswal Cables IPO Review | Oswal Cables IPO latest GMP | Transline Technologies | Upcoming IPO GMP' },
            { videoId: 'YHCNDam2g9A', title: '3 IPO comparison | Supreet chemicals vs sagar Defence vs Krishna Buildspace | Latest IPO GMP' },
            { videoId: 'c6YRNAzgbfM', title: 'Anjali Labtech IPO Listing Day Strategy | Upcoming IPO | IPO allotment' },
          ];
          const vidMatches = matchVideosToIpos(mockVideos, mockIpos);
          const pairSet = new Set(vidMatches.map((m) => `${m.ipo.id}:${m.video.videoId}:${m.video.videoType}`));
          assert.equal(pairSet.has('test-oswal:SlfUMqgZ4S8:review'), true, 'Primary subject Oswal Cables must match');
          assert.equal(pairSet.has('test-transline:SlfUMqgZ4S8:review'), false, 'Trailing SEO tag Transline Technologies must NOT false-match Oswal review');
          assert.equal(pairSet.has('test-us:SlfUMqgZ4S8:review'), false, 'US IPOs must never match India YouTube channel videos');
          assert.equal(pairSet.has('test-supreet:YHCNDam2g9A:comparison'), true);
          assert.equal(pairSet.has('test-sagar:YHCNDam2g9A:comparison'), true);
          assert.equal(pairSet.has('test-krishna:YHCNDam2g9A:comparison'), true);
          assert.equal(pairSet.has('test-anjali:c6YRNAzgbfM:listing_strategy'), true);

          const testIpoVidId = 'eval_ipo_vid_2026';
          try {
            const wRes = store.upsertIpoVideoAnalyses([
              { ipoId: testIpoVidId, videoId: 'bad_id', verdictCode: 'AVOID', summary: 'Should reject' },
              {
                ipoId: testIpoVidId, videoId: 'AbCdEfGhIj1', videoTitle: 'Eval IPO Review', videoType: 'review',
                publishedAt: '2026-12-27T10:00:00Z', verdictCode: 'APPLY_BOTH', verdictLabel: 'Apply Both',
                expectedListingGain: '20–30%', summary: 'Deep LLM review summary', keyPositives: ['Strong ROE'], keyRisks: ['High P/E'],
                analysisSource: 'llm_transcript',
              },
              {
                ipoId: testIpoVidId, videoId: 'AbCdEfGhIj2', videoTitle: 'Eval IPO Listing Day Strategy', videoType: 'listing_strategy',
                publishedAt: '2026-12-28T08:00:00Z', verdictCode: 'APPLY_BOTH', verdictLabel: 'Listing Plan',
                listingStrategy: 'Book 50% on listing, hold 50%', summary: 'Listing strategy summary',
                analysisSource: 'llm_transcript',
              },
            ]);
            assert.equal(wRes.written, 2, 'Only valid 11-char YouTube video IDs should persist');
            // auto_transcript must NOT downgrade an existing llm_transcript row
            store.upsertIpoVideoAnalyses([{
              ipoId: testIpoVidId, videoId: 'AbCdEfGhIj1', videoTitle: 'Eval IPO Review', videoType: 'review',
              verdictCode: 'NEUTRAL', verdictLabel: 'Preview', summary: 'Auto preview should not overwrite LLM',
              analysisSource: 'auto_transcript',
            }]);
            const rowsBack = store.listIpoVideoAnalyses(testIpoVidId);
            assert.equal(rowsBack.length, 2);
            const revRow = rowsBack.find((r) => r.videoId === 'AbCdEfGhIj1');
            assert.equal(revRow?.verdictCode, 'APPLY_BOTH', 'auto_transcript must not overwrite llm_transcript verdict');
            assert.equal(revRow?.videoUrl, 'https://www.youtube.com/watch?v=AbCdEfGhIj1');
            const summaryObj = store.buildIpoVideoSummary(rowsBack);
            assert.equal(summaryObj?.verdictCode, 'APPLY_BOTH');
            assert.equal(summaryObj?.listingStrategy, 'Book 50% on listing, hold 50%');
            assert.equal(summaryObj?.videoCount, 2);

            // #68-4 regression: pruneExpiredIpos must cascade orphan ipo_video_analyses cleanup
            const expIpoId = 'eval_expired_ipo_prune_2025';
            try {
              db.prepare(
                `INSERT OR REPLACE INTO ipos (id, name, sym, market, status, close_date, listing_date)
                 VALUES (?, 'Expired Eval IPO', 'EXPEVAL', 'IN', 'closed', '2025-01-01', '2025-01-05')`
              ).run(expIpoId);
              store.upsertIpoVideoAnalyses([{
                ipoId: expIpoId, videoId: 'ZyXwVuTsRq9', videoTitle: 'Expired IPO Review', videoType: 'review',
                verdictCode: 'AVOID', summary: 'Expired', analysisSource: 'llm_transcript',
              }]);
              assert.equal(store.listIpoVideoAnalyses(expIpoId).length, 1);
              store.pruneExpiredIpos(14, '2026-12-28');
              assert.equal(store.listIpoVideoAnalyses(expIpoId).length, 0, 'pruneExpiredIpos must delete orphaned ipo_video_analyses rows');
            } finally {
              db.prepare('DELETE FROM ipo_video_analyses WHERE ipo_id = ?').run(expIpoId);
              db.prepare('DELETE FROM ipos WHERE id = ?').run(expIpoId);
            }

            // #68-5 regression: getKiteTickerStatus defaults isAdmin=false (fail-closed)
            const { getKiteTickerStatus } = await import('../server/utils/kiteTicker.mjs');
            const defaultKtStatus = getKiteTickerStatus();
            assert.equal('lastError' in defaultKtStatus ? defaultKtStatus.lastError : null, null, 'getKiteTickerStatus() with default args must fail closed (isAdmin=false)');

            // Post-Day Intraday Analysis 08:30 IST morning clearance + manual Clear Book regression
            const { buildIntradayPostDayPayload, invalidateIntradayCache: invPda } = await import('../server/utils/intradayFetcher.mjs');
            const pdaSub = `eval_pda_clear_${Date.now()}`;
            const pdaSym = 'SYNTHPDA30';
            store.ensureUser(pdaSub, { provider: 'google', email: `${pdaSub}@example.com`, name: 'Eval PDA User' });
            try {
              const tPrev0915 = Math.floor(Date.parse('2026-12-30T09:15:00+05:30') / 1000);
              const tPrev1015 = Math.floor(Date.parse('2026-12-30T10:15:00+05:30') / 1000);
              const tPrev1520 = Math.floor(Date.parse('2026-12-30T15:20:00+05:30') / 1000);
              store.upsertIntradayCandlesBatch([{
                sym: pdaSym,
                name: 'Synth PDA Co',
                sector: 'IT',
                ltp: 1020,
                prevClose: 1000,
                candles: [
                  { ts: tPrev0915, istDate: '2026-12-30', istTime: '09:15', o: 1000, h: 1006, l: 998, c: 1004, v: 5000 },
                  { ts: tPrev1015, istDate: '2026-12-30', istTime: '10:15', o: 1004, h: 1018, l: 1002, c: 1016, v: 8000 },
                  { ts: tPrev1520, istDate: '2026-12-30', istTime: '15:20', o: 1020, h: 1022, l: 1018, c: 1020, v: 6000 },
                ],
              }], { triggerSource: 'test_pda', stampPullMeta: false });
              store.syncIntradayTradeBookForUser(pdaSub, [{
                tradeDate: '2026-12-30',
                symbol: pdaSym,
                strategyId: 'vwap_ema',
                strategyName: 'VWAP Reclaim',
                signal: 'BUY',
                candleTs: tPrev1015,
                candleTimeIst: '10:15',
                price: 1005,
                stopLoss: 995,
                target: 1020,
                exitPrice: 1020,
                exitTs: tPrev1520,
                exitTimeIst: '15:20',
                status: 'TARGET',
                pnlPct: 1.49,
                reason: 'VWAP Pullback Reclaim',
              }], { nowDate: new Date('2026-12-30T16:00:00+05:30') });
              invPda();

              // 0) During market hours / before 16:00 IST (30m post-close) on Dec 30: today's Post-Day Analysis stays locked
              const before1600 = buildIntradayPostDayPayload(pdaSub, { nowDate: new Date('2026-12-30T15:59:00+05:30') });
              assert.equal(before1600.lockedUntilPostClose, true, 'Post-Day Analysis for today must remain locked before 16:00 IST');
              assert.equal(before1600.unlockHhmmIst, '16:00');
              assert.equal(before1600.analysis.summary.totalTrades, 0);
              assert.deepEqual(before1600.strategyScoreboard, []);

              // 0b) At 16:00 IST (30m post NSE close) on Dec 30: Post-Day Analysis unlocks cleanly
              const at1600 = buildIntradayPostDayPayload(pdaSub, { nowDate: new Date('2026-12-30T16:00:00+05:30') });
              assert.equal(at1600.lockedUntilPostClose, false, 'Post-Day Analysis must unlock at 16:00 IST (30m post close)');
              assert.equal(at1600.analysis.summary.totalTrades, 1);

              // 1) Before 08:30 IST next morning (08:29 IST Dec 31): prior-day Trade Book & Post-Day Analysis stay visible
              const before0830 = buildIntradayPostDayPayload(pdaSub, { nowDate: new Date('2026-12-31T08:29:00+05:30') });
              assert.equal(before0830.analysis.tradeDate, '2026-12-30');
              assert.equal(before0830.analysis.scope, 'TRADEBOOK');
              assert.equal(before0830.analysis.summary.totalTrades, 1);
              assert.equal(before0830.morningCleared, false);

              // 2) At 08:30 IST next morning (Dec 31): Post-Day Analysis clears alongside Trade Book (no stale Dec 30 replay!)
              const at0830 = buildIntradayPostDayPayload(pdaSub, { nowDate: new Date('2026-12-31T08:30:00+05:30') });
              assert.equal(at0830.analysis.tradeDate, '2026-12-31', 'At 08:30 IST, Post-Day Analysis must roll to today and clear prior-day debrief');
              assert.equal(at0830.analysis.scope, 'TRADEBOOK');
              assert.equal(at0830.analysis.summary.totalTrades, 0);
              assert.equal(at0830.morningCleared, true);
              assert.equal(at0830.clearedForSession, true);
              assert.deepEqual(at0830.strategyScoreboard, [], 'Morning-cleared state before NSE open must have empty strategyScoreboard');
              assert.equal(at0830.analysis.tape.barCount, 0);

              // 3) Explicitly picking a historical session date still runs Strategy Replay diagnostics
              const histReplay = buildIntradayPostDayPayload(pdaSub, { date: '2026-12-30', scope: 'AUTO', nowDate: new Date('2026-12-31T08:35:00+05:30') });
              assert.equal(histReplay.analysis.tradeDate, '2026-12-30');
              assert.equal(histReplay.analysis.scope, 'STRATEGY');
              assert.equal(histReplay.morningCleared, false);
              assert.ok(histReplay.strategyScoreboard.length > 0);

              // 4) Manual Clear Book during the trading day also clears Post-Day Analysis instead of falling back to Strategy Replay
              store.clearIntradayTradeBook(pdaSub, { recordWatermark: true, nowDate: new Date('2026-12-30T16:05:00+05:30') });
              const afterClear = buildIntradayPostDayPayload(pdaSub, { nowDate: new Date('2026-12-30T16:06:00+05:30') });
              assert.equal(afterClear.analysis.tradeDate, '2026-12-30');
              assert.equal(afterClear.analysis.scope, 'TRADEBOOK');
              assert.equal(afterClear.analysis.summary.totalTrades, 0);
              assert.equal(afterClear.clearedForSession, true);
            } finally {
              db.prepare('DELETE FROM intraday_candles WHERE sym = ?').run(pdaSym);
              store.deleteUserAccount(pdaSub);
              invPda();
            }
          } finally {
            db.prepare('DELETE FROM ipo_video_analyses WHERE ipo_id = ?').run(testIpoVidId);
          }
        } finally {
          store.deleteUserAccount(wlSub12);
        }
      } finally {
        store.deleteUserAccount(p5Sub);
      }
    } finally {
      db.prepare('DELETE FROM meta WHERE key IN (?, ?)').run(`wf_outer_${wfSub}`, `wf_inner_${wfSub}`);
      db.prepare('DELETE FROM intraday_candles WHERE sym = ?').run(wfIntraSym);
      store.deleteUserAccount(wfSub);
    }
  });

  it('WebSocket edge-case guards: isolates Option Chain OC:* ticks from intradayWsEngine and computes INDmoney subscribe/unsubscribe deltas', async () => {
    const { ingestKiteTickBatch, getIntradayWsEngineStats, resetIntradayWsEngine } = await import('../server/utils/intradayWsEngine.mjs');
    const { computeIndmoneySubscriptionDiff } = await import('../server/utils/indmoneyTicker.mjs');

    // 1. OC:SPOT:NIFTY and OC:VIX ticks must NEVER enter intradayWsEngine even if included in an allowed set
    resetIntradayWsEngine();
    const resOc = ingestKiteTickBatch(
      [
        { token: 256265, sym: 'OC:SPOT:NIFTY', exch: 'NSE', ltp: 25200, close: 25300, volume: 0, ts: Date.parse('2027-01-01T09:20:30+05:30') },
        { token: 264969, sym: 'OC:VIX', exch: 'NSE', ltp: 13.4, close: 13.2, volume: 0, ts: Date.parse('2027-01-01T09:20:30+05:30') },
      ],
      {
        allowedNiftySyms: new Set(['RELIANCE', 'OC:SPOT:NIFTY', 'OC:VIX']),
        allowedNiftyTokens: new Set([738561, 256265, 264969]),
        nowMs: Date.parse('2027-01-01T09:20:30+05:30'),
        persist: false,
      }
    );
    assert.equal(resOc.updated, 0, 'OC:* synthetic Option Chain ticks must never be aggregated into intraday 5m bars');
    assert.equal(getIntradayWsEngineStats().trackedSymbols, 0);
    resetIntradayWsEngine();

    // 2. INDmoney subscription diff must unsubscribe stale NFO Option Chain strikes and only subscribe deltas
    const prev = new Map([
      ['NSE:2885', 'quote'],
      ['NIDX:40000001', 'quote'],
      ['NFO:44001', 'full'],
      ['NFO:44002', 'full'],
    ]);
    const diff = computeIndmoneySubscriptionDiff(
      prev,
      ['NSE:2885', 'NIDX:40000003'],
      ['NFO:44002', 'NFO:55001']
    );
    assert.deepEqual(diff.unsubQuote, ['NIDX:40000001'], 'Old NIFTY spot index must be unsubscribed on BANKNIFTY switch');
    assert.deepEqual(diff.unsubFull, ['NFO:44001'], 'Dropped NFO option strike must be unsubscribed upstream');
    assert.deepEqual(diff.subQuote, ['NIDX:40000003'], 'Only newly added quote instruments should be subscribed');
    assert.deepEqual(diff.subFull, ['NFO:55001'], 'Only newly added full-mode option strikes should be subscribed');
    assert.equal(diff.nextModes.size, 4);
  });

  it('INDmoney historical daily candle parser normalizes epoch sec/ms into sorted IST OHLCV bars', async () => {
    const { parseIndmoneyDailyCandles } = await import('../server/utils/indmoneyApi.mjs');
    const parsed = parseIndmoneyDailyCandles([
      { ts: 1795651200, o: 1371.1, h: 1401.7, l: 1361.8, c: 1396.2, v: 20028816 },
      { ts: 1795392000 * 1000, o: 1381, h: 1390, l: 1346.9, c: 1351, v: 15392522 },
      { ts: 1795392000, o: 0, h: 0, l: 0, c: 0, v: 0 }, // invalid zero OHLC skipped
    ]);
    assert.equal(parsed.length, 2);
    assert.ok(parsed[0].date < parsed[1].date, 'Daily candles must be sorted ascending by IST date');
    assert.equal(parsed[0].open, 1381);
    assert.equal(parsed[0].close, 1351);
    assert.equal(parsed[1].high, 1401.7);
    assert.equal(parsed[1].volume, 20028816);
  });
});
