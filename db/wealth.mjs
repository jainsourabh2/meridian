import crypto from 'node:crypto';
import { db, parseJsonSafe, withWriteTx } from './connection.mjs';
import { checkRowCap, cleanSym, parseMarketSymbol, safeDate, safeNum, safeOptNum, safeStr, sanitizeHttpsUrl, stripUnsafeKeys, uid } from './helpers.mjs';

// --- Closed Trades (Realized P&L) ---
export function listClosedTrades(sub) {
  return db.prepare('SELECT * FROM closed_trades WHERE sub = ? ORDER BY sell_date DESC, created_at DESC LIMIT 2000').all(sub).map((r) => {
    const p = parseMarketSymbol(r.sym, r.market, '', { defaultMarket: 'IN' });
    return {
      id: r.id, sym: p.sym || r.sym, market: p.market || 'IN', buyDate: r.buy_date, sellDate: r.sell_date,
      qty: Number(r.qty), buyPrice: Number(r.buy_price), sellPrice: Number(r.sell_price),
      charges: Number(r.charges || 0), setup: r.setup || '', notes: r.notes || '', createdAt: r.created_at,
    };
  });
}

export function createClosedTrade(sub, t = {}) {
  const parsed = parseMarketSymbol(t?.sym, t?.market, '', { defaultMarket: 'IN' });
  if (!parsed.sym) return { error: 'Valid symbol is required', status: 400 };
  const mkt = parsed.market || 'IN';
  const cleanS = parsed.sym;
  const cap = checkRowCap('closed_trades', sub, 2000, 'closed trades');
  if (cap) return cap;
  const buyDate = safeDate(t.buyDate);
  const rawSellDate = safeDate(t.sellDate, buyDate);
  const sellDate = rawSellDate < buyDate ? buyDate : rawSellDate;
  const id = uid('ct');
  db.prepare(
    `INSERT INTO closed_trades (id, sub, sym, market, buy_date, sell_date, qty, buy_price, sell_price, charges, setup, notes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id, sub, cleanS, mkt,
    buyDate, sellDate,
    Math.max(0.000001, safeNum(t.qty, 1)), Math.max(0, safeNum(t.buyPrice)),
    Math.max(0, safeNum(t.sellPrice)), Math.max(0, safeNum(t.charges)),
    safeStr(t.setup).trim().slice(0, 60), safeStr(t.notes).trim().slice(0, 500),
    new Date().toISOString()
  );
  return id;
}

export function deleteClosedTrade(sub, id) {
  return db.prepare('DELETE FROM closed_trades WHERE id = ? AND sub = ?').run(id, sub).changes > 0;
}

// --- Cashflows (XIRR Ledger) ---
const FLOW_KINDS = new Set(['deposit', 'withdrawal', 'dividend']);
export function listCashflows(sub) {
  return db.prepare('SELECT * FROM cashflows WHERE sub = ? ORDER BY flow_date DESC, created_at DESC LIMIT 3000').all(sub).map((r) => {
    const rawMkt = typeof r.market === 'string' ? r.market.trim().toUpperCase() : '';
    const p = r.sym ? parseMarketSymbol(r.sym, rawMkt, '', { defaultMarket: 'IN' }) : { sym: '', market: rawMkt === 'US' ? 'US' : 'IN' };
    return {
      id: r.id, flowDate: r.flow_date, amount: Number(r.amount), kind: r.kind,
      market: p.market || 'IN', sym: p.sym || '', note: r.note || '', createdAt: r.created_at,
    };
  });
}

export function createCashflow(sub, c = {}) {
  const safeC = c && typeof c === 'object' ? c : {};
  const cap = checkRowCap('cashflows', sub, 3000, 'cashflows');
  if (cap) return cap;
  const id = uid('cf');
  const kind = FLOW_KINDS.has(safeC.kind) ? safeC.kind : 'deposit';
  const rawAmt = Math.abs(safeNum(safeC.amount));
  const signed = kind === 'deposit' ? -rawAmt : rawAmt; // negative = outflow from investor pocket
  const rawMkt = typeof safeC.market === 'string' ? safeC.market.trim().toUpperCase() : '';
  const parsed = parseMarketSymbol(safeC.sym, rawMkt, '', { defaultMarket: 'IN' });
  const mkt = parsed.sym ? (parsed.market || 'IN') : (rawMkt === 'US' ? 'US' : 'IN');
  const normSym = parsed.sym;
  db.prepare(
    `INSERT INTO cashflows (id, sub, flow_date, amount, kind, market, sym, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id, sub, safeDate(safeC.flowDate), signed, kind, mkt,
    normSym, safeStr(safeC.note).trim().slice(0, 200),
    new Date().toISOString()
  );
  return id;
}

export function deleteCashflow(sub, id) {
  return db.prepare('DELETE FROM cashflows WHERE id = ? AND sub = ?').run(id, sub).changes > 0;
}

// --- Financial Goals ---
export function listGoals(sub) {
  return db.prepare('SELECT * FROM financial_goals WHERE sub = ? ORDER BY target_year ASC, created_at DESC').all(sub).map((r) => ({
    id: r.id, name: r.name, targetAmount: Number(r.target_amount), currentAmount: Number(r.current_amount),
    monthlySip: Number(r.monthly_sip), targetYear: Number(r.target_year), expectedCagr: Number(r.expected_cagr),
    linkedSyms: r.linked_syms || '', createdAt: r.created_at,
  }));
}

export function createGoal(sub, g) {
  const cap = checkRowCap('financial_goals', sub, 100, 'financial goals');
  if (cap) return cap;
  const id = uid('gl');
  db.prepare(
    `INSERT INTO financial_goals (id, sub, name, target_amount, current_amount, monthly_sip, target_year, expected_cagr, linked_syms, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id, sub, safeStr(g.name).trim().slice(0, 100) || 'Goal',
    Math.max(1, safeNum(g.targetAmount)), Math.max(0, safeNum(g.currentAmount)),
    Math.max(0, safeNum(g.monthlySip)), Math.min(2100, Math.max(2025, Math.round(safeNum(g.targetYear, 2035)))),
    Math.min(40, Math.max(0, safeNum(g.expectedCagr, 12))),
    safeStr(g.linkedSyms).trim().slice(0, 200), new Date().toISOString()
  );
  return id;
}

export function deleteGoal(sub, id) {
  return db.prepare('DELETE FROM financial_goals WHERE id = ? AND sub = ?').run(id, sub).changes > 0;
}

// --- SIPs ---
const FREQS = new Set(['monthly', 'weekly', 'quarterly']);
export function listSips(sub) {
  return db.prepare('SELECT * FROM sips WHERE sub = ? ORDER BY active DESC, day_of_month ASC').all(sub).map((r) => ({
    id: r.id, name: r.name, sym: r.sym || '', category: r.category, amount: Number(r.amount),
    dayOfMonth: Number(r.day_of_month), frequency: r.frequency, active: Boolean(r.active), createdAt: r.created_at,
  }));
}

export function createSip(sub, s) {
  const cap = checkRowCap('sips', sub, 100, 'SIPs');
  if (cap) return cap;
  const id = uid('sp');
  const activeFlag = s?.active === false || s?.active === 0 ? 0 : 1;
  db.prepare(
    `INSERT INTO sips (id, sub, name, sym, category, amount, day_of_month, frequency, active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id, sub, safeStr(s.name).trim().slice(0, 100) || 'SIP', safeStr(s.sym).trim().slice(0, 24),
    safeStr(s.category).trim().slice(0, 30) || 'mutual_fund', Math.max(1, safeNum(s.amount)),
    Math.min(28, Math.max(1, Math.round(safeNum(s.dayOfMonth, 5)))),
    FREQS.has(s.frequency) ? s.frequency : 'monthly', activeFlag, new Date().toISOString()
  );
  return id;
}

export function toggleSip(sub, id, active) {
  return db.prepare('UPDATE sips SET active = ? WHERE id = ? AND sub = ?').run(active ? 1 : 0, id, sub).changes > 0;
}

export function deleteSip(sub, id) {
  return db.prepare('DELETE FROM sips WHERE id = ? AND sub = ?').run(id, sub).changes > 0;
}

// --- Family / Household ---
export function listFamilyMembers(sub) {
  return db.prepare('SELECT * FROM family_members WHERE sub = ? ORDER BY (equity_inr + other_inr) DESC').all(sub).map((r) => ({
    id: r.id, name: r.name, relation: r.relation, equityInr: Number(r.equity_inr),
    otherInr: Number(r.other_inr), ltcgUsedInr: Number(r.ltcg_used_inr), notes: r.notes || '', updatedAt: r.updated_at,
  }));
}

export function createFamilyMember(sub, m) {
  const cap = checkRowCap('family_members', sub, 30, 'family members');
  if (cap) return cap;
  const id = uid('fm');
  db.prepare(
    `INSERT INTO family_members (id, sub, name, relation, equity_inr, other_inr, ltcg_used_inr, notes, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id, sub, safeStr(m.name).trim().slice(0, 80) || 'Member', safeStr(m.relation).trim().slice(0, 40) || 'Spouse',
    Math.max(0, safeNum(m.equityInr)), Math.max(0, safeNum(m.otherInr)),
    Math.max(0, safeNum(m.ltcgUsedInr)), safeStr(m.notes).trim().slice(0, 300),
    new Date().toISOString()
  );
  return id;
}

export function deleteFamilyMember(sub, id) {
  return db.prepare('DELETE FROM family_members WHERE id = ? AND sub = ?').run(id, sub).changes > 0;
}

// --- Curated News ---
const SENTIMENTS = new Set(['bullish', 'neutral', 'bearish']);
export function listNews(sub) {
  return db.prepare('SELECT * FROM news_items WHERE sub = ? ORDER BY COALESCE(published_at, created_at) DESC LIMIT 500').all(sub).map((r) => ({
    id: r.id, sym: r.sym, title: r.title, source: r.source || '', url: sanitizeHttpsUrl(r.url || '', 400),
    sentiment: r.sentiment, highImpact: Boolean(r.high_impact), publishedAt: r.published_at || '', createdAt: r.created_at,
  }));
}

export function createNewsItem(sub, n = {}) {
  const cleanS = cleanSym(n?.sym);
  if (!cleanS) return { error: 'Valid symbol is required', status: 400 };
  const cap = checkRowCap('news_items', sub, 500, 'news items');
  if (cap) return cap;
  const id = uid('nw');
  db.prepare(
    `INSERT INTO news_items (id, sub, sym, title, source, url, sentiment, high_impact, published_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id, sub, cleanS, safeStr(n.title).trim().slice(0, 200) || 'Headline',
    safeStr(n.source).trim().slice(0, 60), sanitizeHttpsUrl(n.url, 400),
    SENTIMENTS.has(n.sentiment) ? n.sentiment : 'neutral', n.highImpact ? 1 : 0,
    safeDate(n.publishedAt), new Date().toISOString()
  );
  return id;
}

export function deleteNewsItem(sub, id) {
  return db.prepare('DELETE FROM news_items WHERE id = ? AND sub = ?').run(id, sub).changes > 0;
}

// --- Insider / Bulk / Block Deals & Pledge ---
const DEAL_TYPES = new Set(['promoter_buy', 'promoter_sell', 'bulk', 'block', 'pledge']);
export function listInsiderDeals(sub) {
  return db.prepare('SELECT * FROM insider_deals WHERE sub = ? ORDER BY COALESCE(deal_date, created_at) DESC LIMIT 500').all(sub).map((r) => ({
    id: r.id, sym: r.sym, dealType: r.deal_type, actor: r.actor || '',
    qty: r.qty != null ? Number(r.qty) : null, price: r.price != null ? Number(r.price) : null,
    valueInr: r.value_inr != null ? Number(r.value_inr) : null,
    pledgePct: r.pledge_pct != null ? Number(r.pledge_pct) : null,
    dealDate: r.deal_date || '', note: r.note || '', createdAt: r.created_at,
  }));
}

export function createInsiderDeal(sub, d = {}) {
  const cleanS = cleanSym(d?.sym);
  if (!cleanS) return { error: 'Valid symbol is required', status: 400 };
  const cap = checkRowCap('insider_deals', sub, 500, 'insider deals');
  if (cap) return cap;
  const id = uid('id');
  const rawQty = safeOptNum(d.qty);
  const rawPx = safeOptNum(d.price);
  const rawVal = safeOptNum(d.valueInr);
  const rawPledge = safeOptNum(d.pledgePct);
  db.prepare(
    `INSERT INTO insider_deals (id, sub, sym, deal_type, actor, qty, price, value_inr, pledge_pct, deal_date, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id, sub, cleanS, DEAL_TYPES.has(d.dealType) ? d.dealType : 'promoter_buy',
    safeStr(d.actor).trim().slice(0, 100),
    rawQty != null && rawQty >= 0 ? rawQty : null,
    rawPx != null && rawPx >= 0 ? rawPx : null,
    rawVal != null && rawVal >= 0 ? rawVal : null,
    rawPledge != null && rawPledge >= 0 && rawPledge <= 100 ? rawPledge : null,
    safeDate(d.dealDate),
    safeStr(d.note).trim().slice(0, 300), new Date().toISOString()
  );
  return id;
}

export function deleteInsiderDeal(sub, id) {
  return db.prepare('DELETE FROM insider_deals WHERE id = ? AND sub = ?').run(id, sub).changes > 0;
}

// --- Notification Channels ---
function extractOriginSafe(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string' || rawUrl.startsWith('enc:')) return '';
  try {
    return new URL(rawUrl).origin;
  } catch {
    return '';
  }
}

const VALID_WA_PROVIDERS = new Set(['meta', 'twilio']);

export function getNotificationChannels(sub, maskSecrets = true) {
  const r = db.prepare('SELECT config_json, updated_at FROM notification_channels WHERE sub = ?').get(sub);
  if (!r) {
    return {
      telegramBotToken: '',
      hasTelegramToken: false,
      telegramChatId: '',
      webhookUrl: '',
      hasWebhookUrl: false,
      webhookHost: '',
      whatsappProvider: '',
      whatsappPhone: '',
      whatsappPhoneId: '',
      whatsappAccountSid: '',
      whatsappFrom: '',
      whatsappSecret: '',
      hasWhatsappSecret: false,
      whatsappConfigured: false,
      email: '',
      updatedAt: null,
    };
  }
  const c = parseJsonSafe(r.config_json, {});
  const storedWh = typeof c.webhookUrl === 'string' ? c.webhookUrl : '';
  const whHost = typeof c.webhookHost === 'string' && c.webhookHost ? c.webhookHost : extractOriginSafe(storedWh);
  const rawStoredWaProv = safeStr(c.whatsappProvider);
  const waProvider = VALID_WA_PROVIDERS.has(rawStoredWaProv) ? rawStoredWaProv : '';
  const waPhone = typeof c.whatsappPhone === 'string' ? c.whatsappPhone : '';
  const waPhoneId = typeof c.whatsappPhoneId === 'string' ? c.whatsappPhoneId : '';
  const waAccountSid = typeof c.whatsappAccountSid === 'string' ? c.whatsappAccountSid : '';
  const waFrom = typeof c.whatsappFrom === 'string' ? c.whatsappFrom : '';
  const waSecret = waProvider && typeof c.whatsappSecret === 'string' ? c.whatsappSecret : '';
  const waReady = Boolean(
    waProvider && waPhone && waSecret && (
      (waProvider === 'meta' && waPhoneId) ||
      (waProvider === 'twilio' && waAccountSid && waFrom)
    )
  );
  return {
    telegramBotToken: maskSecrets ? '' : (c.telegramBotToken || ''),
    hasTelegramToken: Boolean(c.telegramBotToken),
    telegramChatId: c.telegramChatId || '',
    webhookUrl: maskSecrets ? '' : storedWh,
    hasWebhookUrl: Boolean(storedWh),
    webhookHost: storedWh ? whHost : '',
    whatsappProvider: waProvider,
    whatsappPhone: waPhone,
    whatsappPhoneId: waPhoneId,
    whatsappAccountSid: waAccountSid,
    whatsappFrom: waFrom,
    whatsappSecret: maskSecrets ? '' : waSecret,
    hasWhatsappSecret: Boolean(waSecret),
    whatsappConfigured: waReady,
    email: c.email || '',
    updatedAt: r.updated_at || null,
  };
}

export function saveNotificationChannels(sub, raw = {}) {
  return withWriteTx(() => {
    const existing = getNotificationChannels(sub, false);
    const clearWh = Boolean(raw.clearWebhookUrl);
    const clearWa = Boolean(raw.clearWhatsapp);
    const rawWh = typeof raw.webhookUrl === 'string' ? raw.webhookUrl.trim() : '';
    const rawTgTok = typeof raw.telegramBotToken === 'string' ? raw.telegramBotToken.trim() : '';
    const rawWaSec = typeof raw.whatsappSecret === 'string' ? raw.whatsappSecret.trim() : '';
    const nextWh = clearWh
      ? ''
      : (rawWh ? rawWh.slice(0, 2048) : existing.webhookUrl);
    const nextWhHost = clearWh
      ? ''
      : (rawWh
        ? (
            safeStr(raw.webhookHost)
            || (/^enc:v\d+:/i.test(rawWh) ? existing.webhookHost : extractOriginSafe(rawWh))
          ).trim().slice(0, 120)
        : existing.webhookHost);
    const rawWaProv = raw.whatsappProvider !== undefined ? safeStr(raw.whatsappProvider).trim().toLowerCase() : existing.whatsappProvider;
    const nextWaProv = clearWa ? '' : (VALID_WA_PROVIDERS.has(rawWaProv) ? rawWaProv : existing.whatsappProvider);
    const optStr = (val, prev, maxLen) => (
      val === undefined ? prev : (val === null ? '' : (typeof val === 'string' ? val.trim().slice(0, maxLen) : prev))
    );
    const next = {
      telegramBotToken: raw.clearTelegramToken ? '' : (rawTgTok ? rawTgTok.slice(0, 400) : existing.telegramBotToken),
      telegramChatId: optStr(raw.telegramChatId, existing.telegramChatId, 60),
      webhookUrl: nextWh,
      webhookHost: nextWh ? nextWhHost : '',
      whatsappProvider: nextWaProv,
      whatsappPhone: clearWa ? '' : optStr(raw.whatsappPhone, existing.whatsappPhone, 24),
      whatsappPhoneId: clearWa ? '' : optStr(raw.whatsappPhoneId, existing.whatsappPhoneId, 40),
      whatsappAccountSid: clearWa ? '' : optStr(raw.whatsappAccountSid, existing.whatsappAccountSid, 48),
      whatsappFrom: clearWa ? '' : optStr(raw.whatsappFrom, existing.whatsappFrom, 24),
      whatsappSecret: clearWa || raw.clearWhatsappSecret ? '' : (rawWaSec ? rawWaSec.slice(0, 1024) : existing.whatsappSecret),
      email: optStr(raw.email, existing.email, 120),
    };
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO notification_channels (sub, config_json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(sub) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at`
    ).run(sub, JSON.stringify(next), now);
    return getNotificationChannels(sub, true);
  });
}

export function listNotificationChannelSubs({ subs = null, emails = null } = {}) {
  const hasFilter = subs != null || emails != null;
  if (hasFilter) {
    const cleanSubs = Array.isArray(subs) ? [...new Set(subs.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim()))] : [];
    const cleanEmails = Array.isArray(emails) ? [...new Set(emails.filter((e) => typeof e === 'string' && e.trim()).map((e) => e.trim().toLowerCase()))] : [];
    if (!cleanSubs.length && !cleanEmails.length) return [];
    const clauses = [];
    const params = [];
    if (cleanSubs.length) {
      clauses.push(`nc.sub IN (${cleanSubs.map(() => '?').join(', ')})`);
      params.push(...cleanSubs);
    }
    if (cleanEmails.length) {
      clauses.push(`LOWER(TRIM(COALESCE(u.email, ''))) IN (${cleanEmails.map(() => '?').join(', ')})`);
      params.push(...cleanEmails);
    }
    return db
      .prepare(
        `SELECT nc.sub
         FROM notification_channels nc
         LEFT JOIN users u ON u.sub = nc.sub
         WHERE ${clauses.join(' OR ')}
         ORDER BY nc.updated_at DESC`
      )
      .all(...params)
      .map((r) => r.sub)
      .filter(Boolean);
  }
  return db
    .prepare('SELECT sub FROM notification_channels ORDER BY updated_at DESC')
    .all()
    .map((r) => r.sub)
    .filter(Boolean);
}

// --- Shared Read-Only Snapshots ---
export function createSharedSnapshot(sub, { title, payload, ttlDays = 7 } = {}) {
  db.prepare('DELETE FROM shared_snapshots WHERE expires_at < ?').run(new Date().toISOString());
  const cap = checkRowCap('shared_snapshots', sub, 30, 'active share links');
  if (cap) return cap;
  let payloadJson;
  try {
    payloadJson = JSON.stringify(stripUnsafeKeys(payload && typeof payload === 'object' ? payload : {}));
  } catch {
    return { error: 'Invalid snapshot payload', status: 400 };
  }
  if (Buffer.byteLength(payloadJson, 'utf8') > 512 * 1024) {
    return { error: 'Snapshot payload exceeds size limit', status: 400 };
  }
  const token = crypto.randomBytes(24).toString('base64url');
  const rawTtl = safeNum(ttlDays, 7);
  const days = Math.min(90, Math.max(1, rawTtl >= 1 ? Math.floor(rawTtl) : 7));
  const now = new Date();
  const expiresAt = new Date(now.getTime() + days * 86400000).toISOString();
  db.prepare(
    `INSERT INTO shared_snapshots (token, sub, title, payload_json, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(token, sub, safeStr(title).trim().slice(0, 100) || 'Portfolio snapshot', payloadJson, expiresAt, now.toISOString());
  return { token, expiresAt };
}

export function listSharedSnapshots(sub) {
  const nowIso = new Date().toISOString();
  if (db.prepare('SELECT 1 FROM shared_snapshots WHERE expires_at < ? LIMIT 1').get(nowIso)) {
    db.prepare('DELETE FROM shared_snapshots WHERE expires_at < ?').run(nowIso);
  }
  return db.prepare('SELECT token, title, expires_at, created_at FROM shared_snapshots WHERE sub = ? ORDER BY created_at DESC LIMIT 30').all(sub).map((r) => ({
    token: r.token, title: r.title, expiresAt: r.expires_at, createdAt: r.created_at,
  }));
}

export function getSharedSnapshotPublic(token) {
  if (!token || typeof token !== 'string' || !/^[A-Za-z0-9_-]{24,64}$/.test(token)) return null;
  const r = db.prepare('SELECT title, payload_json, expires_at, created_at FROM shared_snapshots WHERE token = ?').get(token);
  if (!r || r.expires_at < new Date().toISOString()) return null;
  const payload = parseJsonSafe(r.payload_json, {});
  return { title: r.title, payload, expiresAt: r.expires_at, createdAt: r.created_at };
}

export function deleteSharedSnapshot(sub, token) {
  return db.prepare('DELETE FROM shared_snapshots WHERE token = ? AND sub = ?').run(token, sub).changes > 0;
}
