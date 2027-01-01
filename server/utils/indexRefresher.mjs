import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as store from '../../db.mjs';
import { detectChartPatterns } from '../../src/utils/chartPatterns.js';
import { optNum } from '../../src/utils/safePrimitives.js';
import { ROOT } from '../config.mjs';
import { buildSafeChildEnv, checkRateLimit, isAdminSession, makeTempJsonPath, readBody, unlinkTempFiles } from '../security.mjs';
import { isPlainObject, parsePythonJsonTail, sendJson } from './http.mjs';
import {
  ensureKiteEquityInstrumentsFresh,
  fetchKiteDailyCandlesBatch,
  fetchKiteOhlcQuotes,
  isKiteSessionActive,
} from './kiteConnect.mjs';
import {
  fetchIndmoneyDailyCandlesBatch,
  fetchIndmoneyOhlcQuotes,
  fetchIndmoneyUsFullQuotes,
  isIndmoneySessionActive,
} from './indmoneyApi.mjs';

const execFileAsync = promisify(execFile);
const KITE_NIFTY_BENCHMARKS = ['NSE:NIFTY 50', 'NSE:NIFTY 100', 'NSE:NIFTY 500'];

export function createIndexRefresher({ scriptName, logTag, rateKey, globalPriceRateKey, getStatus, marketCode, label }) {
  let activePromise = null;
  let activeRefreshMode = null;

  async function run(mode = 'prices') {
    const safeMode = mode === 'full' ? 'full' : 'prices';
    while (activePromise) {
      if (safeMode === 'prices' || activeRefreshMode === 'full') return activePromise;
      await activePromise.catch(() => null);
    }
    const timeout = safeMode === 'full' ? 360_000 : 35_000;
    activeRefreshMode = safeMode;
    const p = (async () => {
      let kiteTmp = null;
      let kiteDailyTmp = null;
      let indUsTmp = null;
      const pyArgs = [path.join(ROOT, scriptName), '--mode', safeMode];
      try {
        // For India Nifty 500 refreshes (both fast prices and full EOD):
        // Priority 1: Zerodha Kite Connect official OHLC quotes + 1Y daily OHLCV
        // Priority 2: INDmoney / INDstocks API fills any symbols Kite missed (or all when Kite is inactive)
        // Priority 3: Bhavcopy / TickerTape / Yahoo fallback only when neither broker returned data
        if (marketCode === 'IN' && (isKiteSessionActive() || isIndmoneySessionActive())) {
          try {
            const kiteOn = isKiteSessionActive();
            const indOn = isIndmoneySessionActive();
            if (safeMode === 'full' && kiteOn) {
              await ensureKiteEquityInstrumentsFresh().catch(() => null);
            }
            const idxRows = store.getIndexStocks('NIFTY500') || [];
            const equitySyms = idxRows
              .map((r) => String(r?.sym || '').trim().toUpperCase())
              .filter((s) => /^[A-Z0-9][A-Z0-9._&-]{0,23}$/.test(s));
            const instruments = [
              ...KITE_NIFTY_BENCHMARKS,
              ...equitySyms.map((s) => `NSE:${s}`),
            ];
            if (instruments.length) {
              const mergedQuotes = {};
              if (kiteOn) {
                const kq = await fetchKiteOhlcQuotes(instruments).catch(() => ({ ok: false, data: {} }));
                if (kq?.ok && isPlainObject(kq.data)) Object.assign(mergedQuotes, kq.data);
              }
              if (indOn) {
                const missingInsts = instruments.filter((k) => !Object.hasOwn(mergedQuotes, k));
                if (missingInsts.length) {
                  const iq = await fetchIndmoneyOhlcQuotes(missingInsts).catch(() => ({ ok: false, data: {} }));
                  if (iq?.ok && isPlainObject(iq.data)) Object.assign(mergedQuotes, iq.data);
                }
              }
              if (Object.keys(mergedQuotes).length > 0) {
                kiteTmp = makeTempJsonPath(kiteOn ? 'meridian-kite-nifty' : 'meridian-indmoney-nifty');
                fs.writeFileSync(kiteTmp, JSON.stringify({ data: mergedQuotes }), { encoding: 'utf8', mode: 0o600 });
                pyArgs.push(`--kite-ohlc-file=${kiteTmp}`);
              }
            }
            if (safeMode === 'full' && equitySyms.length) {
              const mergedDaily = Object.create(null);
              const mergedDailySources = Object.create(null);
              if (kiteOn) {
                const batch = await fetchKiteDailyCandlesBatch(equitySyms, {
                  lookbackDays: 380,
                  maxSymbols: 550,
                  minBars: 5,
                }).catch(() => ({ fetched: 0, candlesBySym: {} }));
                if (batch?.fetched > 0) {
                  for (const [sym, bars] of Object.entries(batch.candlesBySym)) {
                    mergedDaily[sym] = bars;
                    mergedDailySources[sym] = 'kite';
                  }
                }
              }
              if (indOn) {
                const missingDailySyms = equitySyms.filter((s) => !Object.hasOwn(mergedDaily, s));
                if (missingDailySyms.length) {
                  const indBatch = await fetchIndmoneyDailyCandlesBatch(missingDailySyms, {
                    lookbackDays: 380,
                    maxSymbols: 550,
                    minBars: 5,
                  }).catch(() => ({ fetched: 0, candlesBySym: {} }));
                  if (indBatch?.fetched > 0) {
                    for (const [sym, bars] of Object.entries(indBatch.candlesBySym)) {
                      if (!Object.hasOwn(mergedDaily, sym)) {
                        mergedDaily[sym] = bars;
                        mergedDailySources[sym] = 'indmoney';
                      }
                    }
                  }
                }
              }
              if (Object.keys(mergedDaily).length > 0) {
                kiteDailyTmp = makeTempJsonPath('meridian-broker-nifty-daily');
                fs.writeFileSync(kiteDailyTmp, JSON.stringify({ ...mergedDaily, __sources__: mergedDailySources }), { encoding: 'utf8', mode: 0o600 });
                pyArgs.push(`--kite-daily-file=${kiteDailyTmp}`);
              }
            }
          } catch (err) {
            console.error(`[${logTag}:broker]`, err?.message || err);
          }
        } else if (marketCode === 'US' && isIndmoneySessionActive()) {
          // Priority 1 for US live quotes (LTP, prev_close, volume, market_cap): INDmoney Global API
          // before falling back to Nasdaq / Yahoo Finance.
          try {
            const usRows = store.getUsIndexStocks('ALL') || [];
            const usSyms = usRows
              .map((r) => String(r?.sym || '').trim().toUpperCase())
              .filter((s) => /^[A-Z0-9][A-Z0-9.-]{0,14}$/.test(s));
            if (usSyms.length) {
              const iq = await fetchIndmoneyUsFullQuotes(usSyms);
              if (iq?.ok && isPlainObject(iq.data) && Object.keys(iq.data).length > 0) {
                indUsTmp = makeTempJsonPath('meridian-indmoney-us-idx');
                fs.writeFileSync(indUsTmp, JSON.stringify(iq.data), { encoding: 'utf8', mode: 0o600 });
                pyArgs.push(`--ind-us-file=${indUsTmp}`);
              }
            }
          } catch (err) {
            console.error(`[${logTag}:indmoney-us]`, err?.message || err);
          }
        }
        const { stdout } = await execFileAsync(
          'python3',
          pyArgs,
          { timeout, maxBuffer: 4 * 1024 * 1024, env: buildSafeChildEnv() }
        );
        const tail = parsePythonJsonTail(stdout, store.safeJsonReviver);
        const parsed = tail.ok ? tail.data : null;
        if (isPlainObject(parsed) && parsed.ok === true) return parsed;
        return {
          ok: false,
          mode: safeMode,
          error: (typeof parsed?.error === 'string' && parsed.error) || `Could not parse ${label} refresh output.`,
        };
      } catch (err) {
        console.error(`[${logTag}:${safeMode}]`, err?.message || err);
        return { ok: false, mode: safeMode, error: `Could not refresh ${label} index data right now.` };
      } finally {
        unlinkTempFiles(kiteTmp, kiteDailyTmp, indUsTmp);
        if (activePromise === p) {
          activePromise = null;
          activeRefreshMode = null;
        }
      }
    })();
    activePromise = p;
    return p;
  }

  function triggerPricesAsync() {
    if (!activePromise) {
      const curStatus = getStatus();
      const lastMs = curStatus?.pricesUpdatedAt ? Date.parse(curStatus.pricesUpdatedAt) : 0;
      if (lastMs > 0 && Date.now() - lastMs < 25_000) {
        return Promise.resolve({ ok: true, skipped: true, cached: true, updatedCount: 0, updatedAt: curStatus.pricesUpdatedAt });
      }
      if (!checkRateLimit(globalPriceRateKey, 6)) {
        return Promise.resolve({ ok: false, skipped: true, updatedCount: 0 });
      }
    }
    return run('prices').catch(() => ({ ok: false }));
  }

  async function handleRefreshPost(req, res, { session, sub }) {
    const body = await readBody(req, 8 * 1024).catch(() => null);
    if (!isPlainObject(body)) {
      return sendJson(res, { ok: false, error: 'Invalid JSON body' }, 400);
    }
    if (body.mode !== undefined && body.mode !== null && body.mode !== '') {
      if (body.mode !== 'prices' && body.mode !== 'full') {
        return sendJson(res, { ok: false, error: 'mode must be prices or full' }, 400);
      }
    }
    const mode = body.mode === 'full' ? 'full' : 'prices';
    if (mode === 'full' && !isAdminSession(session)) {
      return sendJson(res, { ok: false, error: `Full ${label} rebuild requires admin access.` }, 403);
    }
    const lim = mode === 'full' ? 2 : 10;
    if (!checkRateLimit(`${rateKey}:${mode}:${sub}`, lim)) {
      return sendJson(res, { ok: false, error: `Too many ${label} refresh requests. Please wait a minute.` }, 429);
    }
    if (mode === 'full') {
      req.setTimeout?.(0);
      res.setTimeout?.(0);
    }
    if (mode === 'prices' && !activePromise) {
      const curStatus = getStatus();
      const lastMs = curStatus?.pricesUpdatedAt ? Date.parse(curStatus.pricesUpdatedAt) : 0;
      if (lastMs > 0 && Date.now() - lastMs < 25_000) {
        return sendJson(res, {
          ok: true,
          mode: 'prices',
          skipped: true,
          cached: true,
          updatedCount: 0,
          status: curStatus,
          benchmarks: store.getIndexBenchmarks(marketCode),
        });
      }
      if (!checkRateLimit(globalPriceRateKey, 6)) {
        return sendJson(res, { ok: false, error: `Global ${label} refresh rate limit reached. Please wait a moment.` }, 429);
      }
    }
    const result = await run(mode);
    return sendJson(
      res,
      { ...result, status: getStatus(), benchmarks: store.getIndexBenchmarks(marketCode) },
      result.ok ? 200 : 500
    );
  }

  return {
    run,
    triggerPricesAsync,
    handleRefreshPost,
    isRefreshing: () => Boolean(activePromise),
  };
}

export const niftyRefresher = createIndexRefresher({
  scriptName: 'sync_nifty_indices.py',
  logTag: 'indices',
  rateKey: 'idxref',
  globalPriceRateKey: 'idxref:prices:global',
  getStatus: () => store.getIndexStatus(),
  marketCode: 'IN',
  label: 'Nifty 500',
});

export const usRefresher = createIndexRefresher({
  scriptName: 'sync_us_indices.py',
  logTag: 'us-indices',
  rateKey: 'usidxref',
  globalPriceRateKey: 'usidxref:prices:global',
  getStatus: () => store.getUsIndexStatus(),
  marketCode: 'US',
  label: 'US index',
});

export const runNiftyRefresh = niftyRefresher.run;
export const triggerNiftyPriceRefreshAsync = niftyRefresher.triggerPricesAsync;
export const runUsRefresh = usRefresher.run;
export const triggerUsPriceRefreshAsync = usRefresher.triggerPricesAsync;

export function sendStockWithPatterns(res, stock, notFoundMsg) {
  if (!stock) return sendJson(res, { ok: false, error: notFoundMsg }, 404);
  const patterns = Array.isArray(stock.series) && stock.series.length >= 30
    ? detectChartPatterns(stock.series)
    : [];
  return sendJson(res, { ok: true, stock: { ...stock, patterns } });
}

const baseUniverseCache = new Map();
const MAX_BASE_UNIVERSE_CACHE = 16;

function projectOverviewStock(st) {
  const f = st.fundamentals || {};
  const t = st.tech || {};
  return {
    sym: st.sym,
    name: st.name,
    exch: st.exch,
    market: st.market,
    currency: st.currency,
    sector: st.sector,
    tier: st.tier,
    ...(st.inNifty50 !== undefined ? { inNifty50: st.inNifty50, inNifty100: st.inNifty100, inNifty500: st.inNifty500 } : {}),
    ...(st.inNasdaq100 !== undefined ? { inNasdaq100: st.inNasdaq100, inSp500: st.inSp500 } : {}),
    ltp: st.ltp,
    ...(st.ltpUsd !== undefined ? { ltpUsd: st.ltpUsd } : {}),
    close: st.close,
    ...(st.closeUsd !== undefined ? { closeUsd: st.closeUsd } : {}),
    dayChg: st.dayChg,
    ...(st.dayChgUsd !== undefined ? { dayChgUsd: st.dayChgUsd } : {}),
    dayPct: st.dayPct,
    volume: st.volume,
    mcapCr: st.mcapCr,
    ...(st.mcapUsd !== undefined ? { mcapUsd: st.mcapUsd } : {}),
    fundScore: st.fundScore,
    techScore: st.techScore,
    score: st.score,
    signal: st.signal,
    signalReason: st.signalReason,
    fundamentals: {
      pe: f.pe,
      pb: f.pb,
      roe: f.roe,
      roce: f.roce,
      de: f.de,
      divYield: f.divYield,
      opm: f.opm,
      revGrowth: f.revGrowth,
      patGrowth: f.patGrowth,
      tier: f.tier,
      ...(f._typed ? { _typed: f._typed } : {}),
    },
    ...(st.indicatorMeta ? { indicatorMeta: st.indicatorMeta } : {}),
    tech: {
      rsi: t.rsi,
      trend: t.trend,
      stDir: t.stDir,
      s200: t.s200,
      hi52: t.hi52,
      lo52: t.lo52,
      fromHi: t.fromHi,
      fromLo: t.fromLo,
      cross: t.cross,
      bbSqueeze: t.bbSqueeze,
      kcSqueeze: t.kcSqueeze,
      ichimokuBias: t.ichimokuBias,
      ret1M: t.ret1M,
      ret3M: t.ret3M,
      ret1Y: t.ret1Y,
    },
  };
}

function getOrComputeBaseUniverse(rawItems, cacheKey = '') {
  const versionedKey = cacheKey ? `${store.getDbVersionToken()}|${cacheKey}` : '';
  if (versionedKey) {
    const hit = baseUniverseCache.get(versionedKey);
    if (hit) return hit;
  }
  let advances = 0;
  let declines = 0;
  let unchanged = 0;
  let strongBuys = 0;
  let buys = 0;
  let holds = 0;
  let sells = 0;
  let oversold = 0;
  let overbought = 0;
  let aboveSma200 = 0;
  let sma200Count = 0;
  let scoreSum = 0;
  let scoreCnt = 0;
  const secCounts = new Map();

  for (let i = 0; i < rawItems.length; i += 1) {
    const st = rawItems[i];
    const dayPctNum = optNum(st.dayPct);
    if (dayPctNum != null && dayPctNum > 0.001) advances += 1;
    else if (dayPctNum != null && dayPctNum < -0.001) declines += 1;
    else unchanged += 1;

    if (st.signal === 'Strong Buy') strongBuys += 1;
    else if (st.signal === 'Buy') buys += 1;
    else if (st.signal === 'Hold') holds += 1;
    else if (st.signal === 'Sell' || st.signal === 'Strong Sell') sells += 1;

    const rsiNum = optNum(st.tech?.rsi);
    if (rsiNum != null) {
      if (rsiNum < 35) oversold += 1;
      if (rsiNum >= 70) overbought += 1;
    }
    const s200Num = optNum(st.tech?.s200);
    const priceForSma = optNum(st.ltp);
    if (s200Num != null && s200Num > 0 && priceForSma != null && priceForSma > 0) {
      sma200Count += 1;
      if (priceForSma >= s200Num) aboveSma200 += 1;
    }
    const scoreNum = optNum(st.score);
    if (scoreNum != null) {
      scoreSum += scoreNum;
      scoreCnt += 1;
    }
    const sec = st.sector || 'Other';
    secCounts.set(sec, (secCounts.get(sec) || 0) + 1);
  }

  const sectors = [...secCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([sector, count]) => ({ sector, count }));

  const base = {
    sectors,
    baseSummary: {
      total: rawItems.length,
      advances,
      declines,
      unchanged,
      strongBuys,
      buys,
      holds,
      sells,
      oversold,
      overbought,
      aboveSma200,
      aboveSma200Pct: sma200Count > 0 ? Number(((aboveSma200 / sma200Count) * 100).toFixed(1)) : 0,
      avgScore: scoreCnt > 0 ? Number((scoreSum / scoreCnt).toFixed(1)) : null,
    },
    overviewItems: null,
  };
  if (versionedKey) {
    if (baseUniverseCache.size >= MAX_BASE_UNIVERSE_CACHE) {
      baseUniverseCache.delete(baseUniverseCache.keys().next().value);
    }
    baseUniverseCache.set(versionedKey, base);
  }
  return base;
}

export function buildUniverseSummary(rawItems, holdingBySym, wlSet, { cacheKey = '', overviewOnly = false } = {}) {
  const base = getOrComputeBaseUniverse(rawItems, cacheKey);
  let sourceList = rawItems;
  if (overviewOnly) {
    if (!base.overviewItems) base.overviewItems = rawItems.map(projectOverviewStock);
    sourceList = base.overviewItems;
  }
  let ownedCount = 0;
  const items = new Array(sourceList.length);
  for (let i = 0; i < sourceList.length; i += 1) {
    const st = sourceList[i];
    const h = holdingBySym.get(st.sym);
    const inPortfolio = Boolean(h);
    const inWatchlist = wlSet.has(st.sym);
    if (inPortfolio) ownedCount += 1;
    const pnlNum = h ? optNum(h.pnlPct) : null;
    const qtyNum = h ? optNum(h.qty) : null;
    items[i] = {
      ...st,
      inPortfolio,
      inWatchlist,
      portfolioQty: qtyNum != null ? qtyNum : 0,
      portfolioPnlPct: pnlNum,
    };
  }
  return {
    items,
    sectors: base.sectors,
    summary: {
      ...base.baseSummary,
      ownedCount,
    },
  };
}
