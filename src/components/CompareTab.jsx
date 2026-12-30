import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { GitCompareArrows, Share2 } from 'lucide-react';
import ComparePickerBar from './ComparePickerBar';
import CompareChart from './CompareChart';
import RelativeStrengthChart from './RelativeStrengthChart';
import CompareMatrixTable from './CompareMatrixTable';
import IndicatorCustomizer from './IndicatorCustomizer';
import LoadErrorBanner from './LoadErrorBanner';
import { apiGet } from '../utils/api';
import { MAX_ITEMS, isUs, stockCompareKey } from '../utils/compareBasics';
import { safePositiveFx } from '../utils/safePrimitives';
import { useCompareShare } from '../hooks/useCompareShare';
import { useEscapeKey } from '../hooks/useEscapeKey';

const CompareShareModal = lazy(() => import('./CompareShareModal'));

function compareStorageKey(userSub) {
  return userSub ? `meridian_compare_syms:${userSub}` : 'meridian_compare_syms';
}

function readSavedCompareSyms(userSub) {
  try {
    // Purge legacy un-scoped localStorage key so holdings never leak across accounts.
    localStorage.removeItem('meridian_compare_syms');
  } catch {}
  try {
    const saved = JSON.parse(sessionStorage.getItem(compareStorageKey(userSub)) || '[]');
    if (Array.isArray(saved) && saved.length) {
      const valid = [...new Set(saved.filter((s) => typeof s === 'string' && s.trim()))].slice(0, MAX_ITEMS);
      if (valid.length) return valid;
    }
  } catch {}
  return null;
}

export default function CompareTab({
  holdings = [],
  watchlistItems = [],
  usCurrency = 'USD',
  fxRate = 86,
  userSub = '',
  privacyMode = false,
  compareJump = null,
  hiddenIndicators = [],
  onUpdateHiddenIndicators,
  onSelectStock,
  onOpenChart,
  onToast,
}) {
  const safeFx = safePositiveFx(fxRate, 86);
  const userEditedRef = useRef(false);
  const lastUserSubRef = useRef(userSub);
  const [selectedSyms, setSelectedSyms] = useState(() => {
    if (Array.isArray(compareJump?.syms) && compareJump.syms.length > 0) {
      userEditedRef.current = true;
      return compareJump.syms.slice(0, MAX_ITEMS);
    }
    const saved = readSavedCompareSyms(userSub);
    if (saved) {
      userEditedRef.current = true;
      return saved;
    }
    return [...holdings]
      .sort((a, b) => (b.cur || 0) - (a.cur || 0))
      .slice(0, 2)
      .map(stockCompareKey)
      .filter(Boolean);
  });
  const [range, setRange] = useState('6M');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [chartMap, setChartMap] = useState({});
  const chartMapRef = useRef({});
  chartMapRef.current = chartMap;
  const fetchingChartKeysRef = useRef(new Set());
  const [indexPool, setIndexPool] = useState([]);
  const [indexPoolLoaded, setIndexPoolLoaded] = useState(false);
  const [poolError, setPoolError] = useState('');
  const [poolRetrySeq, setPoolRetrySeq] = useState(0);
  const lastPoolRetryRef = useRef(0);
  const inPoolRef = useRef(null);
  const usPoolRef = useRef(null);
  const [fullIndexBySym, setFullIndexBySym] = useState({});
  const fetchedFullSymsRef = useRef(new Set());
  const poolFetchingRef = useRef(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    if (lastUserSubRef.current !== userSub) {
      lastUserSubRef.current = userSub;
      fetchedFullSymsRef.current.clear();
      fetchingChartKeysRef.current.clear();
      setChartMap({});
      setFullIndexBySym({});
      const saved = readSavedCompareSyms(userSub);
      if (saved) {
        userEditedRef.current = true;
        setSelectedSyms(saved);
      } else {
        userEditedRef.current = false;
        setSelectedSyms(
          [...holdings]
            .sort((a, b) => (b.cur || 0) - (a.cur || 0))
            .slice(0, 2)
            .map(stockCompareKey)
            .filter(Boolean)
        );
      }
    }
  }, [userSub, holdings]);

  useEffect(() => {
    if (Array.isArray(compareJump?.syms) && compareJump.syms.length > 0) {
      userEditedRef.current = true;
      setSelectedSyms(compareJump.syms.slice(0, MAX_ITEMS));
    }
  }, [compareJump]);

  // Defer loading the 1,018-stock search catalog until the user opens the picker or types
  // Depend on boolean `shouldLoadPool` so typing additional keystrokes never tears down the active fetch.
  const shouldLoadPool = open || Boolean(query.trim());
  useEffect(() => {
    const isRetry = poolRetrySeq !== lastPoolRetryRef.current;
    if (indexPoolLoaded || poolFetchingRef.current || (!shouldLoadPool && !isRetry)) return undefined;
    lastPoolRetryRef.current = poolRetrySeq;
    let alive = true;
    poolFetchingRef.current = true;
    setPoolError('');
    const opts = isRetry ? { fresh: true } : undefined;
    const needIn = inPoolRef.current === null;
    const needUs = usPoolRef.current === null;
    Promise.all([
      needIn ? apiGet('/api/indices?index=NIFTY500&fields=compact', opts).catch(() => ({ ok: false })) : Promise.resolve(null),
      needUs ? apiGet('/api/indices/us?index=ALL&fields=compact', opts).catch(() => ({ ok: false })) : Promise.resolve(null),
    ]).then(([inRes, usRes]) => {
      if (!alive) return;
      poolFetchingRef.current = false;
      const failed = [];
      if (needIn) {
        if (inRes?.ok && Array.isArray(inRes.items)) inPoolRef.current = inRes.items;
        else if (!inRes?.aborted) failed.push('India');
      }
      if (needUs) {
        if (usRes?.ok && Array.isArray(usRes.items)) usPoolRef.current = usRes.items;
        else if (!usRes?.aborted) failed.push('US');
      }
      setIndexPool([...(inPoolRef.current || []), ...(usPoolRef.current || [])]);
      if (inPoolRef.current !== null && usPoolRef.current !== null) {
        setIndexPoolLoaded(true);
      } else if (failed.length) {
        setPoolError(`Could not load ${failed.join(' and ')} stock catalog for search.`);
      }
    });
    return () => {
      alive = false;
      poolFetchingRef.current = false;
    };
  }, [shouldLoadPool, indexPoolLoaded, poolRetrySeq]);

  const universe = useMemo(() => {
    const map = new Map();
    for (const h of holdings) {
      const k = stockCompareKey(h);
      if (k) map.set(k, { ...h, isWatchlist: false });
    }
    for (const w of watchlistItems) {
      const k = stockCompareKey(w);
      if (w?.status === 'ready' && k && !map.has(k)) {
        map.set(k, { ...w, isWatchlist: true, qty: 0, avg: 0, inv: 0, cur: 0, pnl: 0, pnlPct: 0, wt: 0 });
      }
    }
    for (const idx of indexPool) {
      const k = stockCompareKey(idx);
      if (k && !map.has(k)) {
        const enriched = Object.hasOwn(fullIndexBySym, k) ? fullIndexBySym[k] : idx;
        map.set(k, {
          ...enriched,
          isWatchlist: true,
          isIndexStock: true,
          qty: 0,
          avg: 0,
          inv: 0,
          cur: 0,
          pnl: 0,
          pnlPct: 0,
          wt: 0,
        });
      }
    }
    for (const [k, fullSt] of Object.entries(fullIndexBySym)) {
      if (fullSt?.sym && !map.has(k)) {
        map.set(k, {
          ...fullSt,
          isWatchlist: true,
          isIndexStock: true,
          qty: 0,
          avg: 0,
          inv: 0,
          cur: 0,
          pnl: 0,
          pnlPct: 0,
          wt: 0,
        });
      }
    }
    return [...map.values()];
  }, [holdings, watchlistItems, indexPool, fullIndexBySym]);

  const { byKey, byBareSym } = useMemo(() => {
    const kMap = new Map();
    const sMap = new Map();
    for (const u of universe) {
      const k = stockCompareKey(u);
      if (k) kMap.set(k, u);
      const bare = String(u.sym || '').toUpperCase();
      if (bare && !sMap.has(bare)) sMap.set(bare, u);
    }
    return { byKey: kMap, byBareSym: sMap };
  }, [universe]);

  const normalizeCompareKey = (rawKey) => {
    const norm = String(rawKey || '').trim().toUpperCase();
    if (!norm) return '';
    if (norm.startsWith('US:')) return `US:${norm.slice(3).replace(/\.US$/i, '')}`;
    if (norm.startsWith('IN:')) return `IN:${norm.slice(3)}`;
    if (/\.US$/i.test(norm)) return `US:${norm.replace(/\.US$/i, '')}`;
    return norm;
  };

  const resolveSelectedKey = (rawKey) => {
    const norm = normalizeCompareKey(rawKey);
    if (!norm) return null;
    if (byKey.has(norm)) return byKey.get(norm);
    if (!norm.includes(':')) {
      return byBareSym.get(norm) || null;
    }
    return null;
  };

  // On-demand single-stock full fundamentals/technicals hydration for external index symbols
  useEffect(() => {
    let alive = true;
    let settled = false;
    const toFetch = selectedSyms.filter((rawKey) => {
      const norm = normalizeCompareKey(rawKey);
      if (!norm || fetchedFullSymsRef.current.has(norm)) return false;
      const cur = resolveSelectedKey(norm);
      return !cur || (cur.isIndexStock && !cur.fundamentals);
    });
    if (!toFetch.length) return undefined;
    const toFetchNorms = toFetch.map(normalizeCompareKey);
    for (const norm of toFetchNorms) fetchedFullSymsRef.current.add(norm);
    Promise.all(
      toFetch.map(async (rawKey) => {
        const norm = normalizeCompareKey(rawKey);
        const hasPrefix = norm.includes(':');
        const mktHint = hasPrefix ? norm.split(':')[0] : '';
        const bareSym = hasPrefix ? norm.slice(norm.indexOf(':') + 1) : norm;
        const hint = resolveSelectedKey(norm);
        const primaryUs = mktHint === 'US' ? true : mktHint === 'IN' ? false : (hint ? isUs(hint) : false);
        const firstUrl = primaryUs
          ? `/api/indices/us/stock?sym=${encodeURIComponent(bareSym)}`
          : `/api/indices/stock?sym=${encodeURIComponent(bareSym)}`;
        const fallbackUrl = primaryUs
          ? `/api/indices/stock?sym=${encodeURIComponent(bareSym)}`
          : `/api/indices/us/stock?sym=${encodeURIComponent(bareSym)}`;
        let res = await apiGet(firstUrl);
        if (!alive || res?.aborted) return null;
        if ((!res?.ok || !res?.stock) && !mktHint) res = await apiGet(fallbackUrl);
        return res?.ok && res?.stock ? [norm, stockCompareKey(res.stock), res.stock] : null;
      })
    ).then((triples) => {
      settled = true;
      if (!alive) return;
      const valid = triples.filter(Boolean);
      const okNorms = new Set(valid.map(([norm]) => norm));
      for (const norm of toFetchNorms) {
        if (!okNorms.has(norm)) fetchedFullSymsRef.current.delete(norm);
      }
      if (!valid.length) return;
      setFullIndexBySym((prev) => {
        const next = { ...prev };
        for (const [, canonKey, st] of valid) {
          if (canonKey) next[canonKey] = st;
        }
        return next;
      });
    });
    return () => {
      alive = false;
      if (!settled) {
        for (const norm of toFetchNorms) fetchedFullSymsRef.current.delete(norm);
      }
    };
  }, [selectedSyms, byKey, byBareSym]);

  const selected = useMemo(() => {
    const seen = new Set();
    const out = [];
    for (const rawKey of selectedSyms) {
      const st = resolveSelectedKey(rawKey);
      if (!st) continue;
      const ck = stockCompareKey(st);
      if (seen.has(ck)) continue;
      seen.add(ck);
      out.push(st);
    }
    return out;
  }, [selectedSyms, byKey, byBareSym]);

  const persistUserSubRef = useRef(userSub);
  useEffect(() => {
    if (persistUserSubRef.current !== userSub) {
      persistUserSubRef.current = userSub;
      return;
    }
    if (!userEditedRef.current) return;
    try {
      sessionStorage.setItem(compareStorageKey(userSub), JSON.stringify(selectedSyms));
    } catch {}
  }, [selectedSyms, userSub]);

  useEffect(() => {
    const onDoc = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  useEscapeKey(() => setShareOpen(false), shareOpen);

  useEffect(() => {
    let active = true;
    const missing = selected.filter((st) => {
      const k = stockCompareKey(st);
      return k && !Object.hasOwn(chartMapRef.current, k) && !fetchingChartKeysRef.current.has(k);
    });
    if (!missing.length) return undefined;
    const missingKeys = missing.map(stockCompareKey);
    for (const k of missingKeys) fetchingChartKeysRef.current.add(k);
    Promise.all(
      missing.map((st) => {
        const k = stockCompareKey(st);
        return apiGet(`/api/chart?sym=${encodeURIComponent(st.sym)}&market=${isUs(st) ? 'US' : 'IN'}`)
          .then((res) => {
            if (!res?.ok) return null;
            const ser = Array.isArray(res.data) ? res.data : Array.isArray(res.items) ? res.items : [];
            return [k, ser];
          })
          .catch(() => null);
      })
    ).then((pairs) => {
      for (const k of missingKeys) fetchingChartKeysRef.current.delete(k);
      if (!active) return;
      const valid = pairs.filter(Boolean);
      if (!valid.length) return;
      setChartMap((prev) => {
        const next = { ...prev };
        for (const [k, ser] of valid) next[k] = ser;
        return next;
      });
    });
    return () => {
      active = false;
      for (const k of missingKeys) fetchingChartKeysRef.current.delete(k);
    };
  }, [selected, userSub]);

  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    const chosen = new Set(selected.map(stockCompareKey));
    const pool = universe.filter((u) => !chosen.has(stockCompareKey(u)));
    if (!q) return pool.sort((a, b) => (b.cur || 0) - (a.cur || 0)).slice(0, 8);
    const words = q.split(/\s+/).filter(Boolean);
    return pool
      .filter((u) => {
        const hay = `${u.sym} ${u.name || ''} ${u.sector || ''} ${u.exch || ''} ${isUs(u) ? 'us' : 'in'}`.toLowerCase();
        return words.every((w) => hay.includes(w));
      })
      .sort((a, b) => {
        const aExact = a.sym.toLowerCase().startsWith(q) ? 0 : 1;
        const bExact = b.sym.toLowerCase().startsWith(q) ? 0 : 1;
        return aExact - bExact || (b.cur || 0) - (a.cur || 0);
      })
      .slice(0, 10);
  }, [query, universe, selected]);

  const addSym = (keyOrSym) => {
    const norm = normalizeCompareKey(keyOrSym);
    if (!norm) return;
    userEditedRef.current = true;
    setSelectedSyms((prev) => {
      const existingCanon = new Set(selected.map(stockCompareKey));
      if (prev.some((x) => normalizeCompareKey(x) === norm) || existingCanon.has(norm) || prev.length >= MAX_ITEMS) return prev;
      return [...prev, norm];
    });
    setQuery('');
    setOpen(false);
  };
  const removeSym = (keyOrSym) => {
    const norm = normalizeCompareKey(keyOrSym);
    const bare = norm.includes(':') ? norm.slice(norm.indexOf(':') + 1) : norm;
    userEditedRef.current = true;
    setSelectedSyms((prev) =>
      prev.filter((raw) => {
        const r = normalizeCompareKey(raw);
        if (r === norm) return false;
        if (!r.includes(':') && r === bare) {
          const resolved = resolveSelectedKey(r);
          if (!resolved || stockCompareKey(resolved) === norm) return false;
        }
        return true;
      })
    );
  };
  const applyPreset = (list) => {
    userEditedRef.current = true;
    setSelectedSyms(list.slice(0, MAX_ITEMS).map(stockCompareKey).filter(Boolean));
  };

  const share = useCompareShare({
    selected,
    chartMap,
    range,
    usCurrency,
    fxRate: safeFx,
    shareOpen,
    privacyMode,
    hiddenIndicators,
    onToast,
  });

  const topByVal = useMemo(
    () => [...holdings].sort((a, b) => (b.cur || 0) - (a.cur || 0)).slice(0, 3),
    [holdings]
  );
  const topByGain = useMemo(
    () => [...holdings].sort((a, b) => (b.pnl || 0) - (a.pnl || 0)).slice(0, 3),
    [holdings]
  );
  const topByLoss = useMemo(
    () => [...holdings].sort((a, b) => (a.pnl || 0) - (b.pnl || 0)).slice(0, 3),
    [holdings]
  );
  const usList = useMemo(
    () => holdings.filter(isUs).sort((a, b) => (b.cur || 0) - (a.cur || 0)).slice(0, 4),
    [holdings]
  );

  return (
    <section className="sheet">
      <div className="sheet-head">
        <div>
          <h2 className="sheet-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <GitCompareArrows size={18} /> Compare stocks
          </h2>
          <p className="sheet-desc">
            Select up to {MAX_ITEMS} scrips from your India &amp; US holdings, watchlist, or any Nifty 500 / Nasdaq 100 / S&amp;P 500 constituent to compare normalized returns, fundamentals, technicals, and key levels side by side.
          </p>
        </div>
        {selectedSyms.length > 0 && (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {onUpdateHiddenIndicators && (
              <>
                <IndicatorCustomizer
                  kind="fundamental"
                  hiddenIndicators={hiddenIndicators}
                  onChange={onUpdateHiddenIndicators}
                  compact
                  label="Fundamentals"
                />
                <IndicatorCustomizer
                  kind="technical"
                  hiddenIndicators={hiddenIndicators}
                  onChange={onUpdateHiddenIndicators}
                  compact
                  label="Technicals"
                />
              </>
            )}
            {selected.length > 0 && (
              <button
                type="button"
                className="btn btn-primary"
                title="Share full comparison as a PNG image, aligned monospace/Markdown table, or CSV"
                onClick={() => {
                  share.setShareHint('');
                  setShareOpen(true);
                }}
              >
                <Share2 size={14} /> Share
              </button>
            )}
            <button type="button" className="btn btn-ghost" onClick={() => { userEditedRef.current = true; setSelectedSyms([]); }}>
              Clear all
            </button>
          </div>
        )}
      </div>

      <div className="sheet-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <LoadErrorBanner error={poolError} onRetry={() => setPoolRetrySeq((n) => n + 1)} />
        <ComparePickerBar
          selected={selected}
          selectedSyms={selectedSyms}
          wrapRef={wrapRef}
          query={query}
          setQuery={setQuery}
          open={open}
          setOpen={setOpen}
          suggestions={suggestions}
          addSym={addSym}
          removeSym={removeSym}
          applyPreset={applyPreset}
          topByVal={topByVal}
          topByGain={topByGain}
          topByLoss={topByLoss}
          usList={usList}
        />

        {selected.length === 0 ? (
          <div className="empty-state" style={{ padding: 40 }}>
            Add two or more stocks above (or pick a quick preset) to compare them side by side.
          </div>
        ) : (
          <>
            <CompareChart stocks={selected} chartMap={chartMap} range={range} onRangeChange={setRange} usCurrency={usCurrency} fxRate={safeFx} />
            {selected.length >= 2 && (
              <RelativeStrengthChart stocks={selected} chartMap={chartMap} />
            )}
            <CompareMatrixTable
              selected={selected}
              usCurrency={usCurrency}
              safeFx={safeFx}
              hiddenIndicators={hiddenIndicators}
              onSelectStock={onSelectStock}
              onOpenChart={onOpenChart}
              onRemoveSym={removeSym}
            />
          </>
        )}
      </div>

      {shareOpen && selected.length > 0 && (
        <Suspense fallback={null}>
          <CompareShareModal
            selected={selected}
            range={range}
            onClose={() => setShareOpen(false)}
            {...share}
          />
        </Suspense>
      )}
    </section>
  );
}
