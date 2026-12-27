import { fmtPct, fmtPrice, fmtUsd, isUsHolding as isUs, parseMetricNum } from '../../utils/format.js';
import { finiteOr, lookupPatternsEntry, safePositiveFx } from '../../utils/planningMath.js';

export const LEVEL_LABEL = {
  beginner: 'Beginner',
  intermediate: 'Intermediate',
  advanced: 'Advanced',
};

export const LIVE_EXAMPLE_TONE_STYLES = {
  bull: { color: 'var(--profit)', borderColor: 'var(--border)', background: 'var(--profit-soft)' },
  bear: { color: 'var(--loss)', borderColor: 'var(--border)', background: 'var(--loss-soft)' },
  warn: { color: 'var(--warn)', borderColor: 'var(--border)', background: 'var(--warn-soft)' },
  accent: { color: 'var(--accent)', borderColor: 'var(--border)', background: 'var(--accent-soft)' },
};

export function getLiveExamples(lessonId, holdings, patternsMap, usCurrency, fxRate) {
  const safeHoldings = Array.isArray(holdings) ? holdings.filter((h) => h && typeof h === 'object' && h.sym) : [];
  if (!safeHoldings.length) return [];
  const pMap = patternsMap && typeof patternsMap === 'object' ? patternsMap : {};
  const safeFx = safePositiveFx(fxRate, 86);
  const optN = (v) => (v == null || v === '' || typeof v === 'boolean' || typeof v === 'symbol' ? NaN : Number(v));
  const finCur = (h) => Math.max(0, finiteOr(h?.cur, 0));
  const finWt = (h) => finiteOr(h?.wt, 0);
  const exchOf = (h) => h?.exch || (isUs(h) ? 'US' : 'NSE');
  const secOf = (h) => h?.sector || exchOf(h);
  const mktOf = (h) => (isUs(h) ? 'US' : 'IN');
  const fp = (h) => {
    const ltp = optN(h?.ltp);
    if (!Number.isFinite(ltp)) return '-';
    if (isUs(h) && usCurrency === 'USD') {
      const u = optN(h?.ltpUsd);
      return fmtUsd(Number.isFinite(u) && u > 0 ? u : ltp / safeFx);
    }
    return fmtPrice(ltp);
  };
  const fpVal = (h, v) => {
    const n = optN(v);
    if (!Number.isFinite(n)) return '-';
    return isUs(h) && usCurrency === 'USD' ? fmtUsd(n / safeFx) : fmtPrice(n);
  };
  const dedupeBySym = (list) => {
    const seen = new Set();
    return list.filter((x) => {
      if (!x || !x.sym) return false;
      const k = `${x.market || 'IN'}:${x.sym}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };

  if (lessonId === 'i-patterns') {
    const picks = [];
    const seenPat = new Set();
    const withPat = safeHoldings
      .filter((h) => lookupPatternsEntry(pMap, h)?.patterns?.length)
      .sort((a, b) => finiteOr(lookupPatternsEntry(pMap, b)?.patterns?.[0]?.confidence, 0) - finiteOr(lookupPatternsEntry(pMap, a)?.patterns?.[0]?.confidence, 0));
    for (const h of withPat) {
      const ent = lookupPatternsEntry(pMap, h);
      const top = ent.patterns[0];
      if (seenPat.has(top.name)) continue;
      seenPat.add(top.name);
      picks.push({
        sym: h.sym,
        market: mktOf(h),
        label: `${top.name} (${finiteOr(top.confidence, 0)}%)`,
        sub: `${top.status || '-'} · ${top.window || '-'} · ${fp(h)}`,
        tone: top.bias === 'Bullish' ? 'bull' : top.bias === 'Bearish' ? 'bear' : 'warn',
        color: top.bias === 'Bullish' ? 'var(--profit)' : top.bias === 'Bearish' ? 'var(--loss)' : 'var(--warn)',
        spark: ent.spark,
        openChart: true,
      });
      if (picks.length >= 3) break;
    }
    return picks;
  }
  if (lessonId === 'b-ratios' || lessonId === 'i-quality' || lessonId === 'a-valuation' || lessonId === 'b-statements') {
    const scored = safeHoldings
      .map((h) => ({ h, roe: parseMetricNum(h.fundamentals?.roe), pe: parseMetricNum(h.fundamentals?.pe), roce: parseMetricNum(h.fundamentals?.roce) }))
      .filter((x) => x.roe != null && x.pe != null && x.pe > 0)
      .sort((a, b) => b.roe - a.roe);
    const lowPe = [...scored].sort((a, b) => a.pe - b.pe)[0];
    const topRoe = scored[0];
    const highPe = [...scored].sort((a, b) => b.pe - a.pe)[0];
    return dedupeBySym([
      topRoe && { sym: topRoe.h.sym, market: mktOf(topRoe.h), label: `High ROE: ${topRoe.h.fundamentals.roe}`, sub: `P/E ${topRoe.h.fundamentals.pe} · ROCE ${topRoe.h.fundamentals.roce || '-'}`, tone: 'bull', color: 'var(--profit)' },
      lowPe && { sym: lowPe.h.sym, market: mktOf(lowPe.h), label: `Low P/E: ${lowPe.h.fundamentals.pe}`, sub: `ROE ${lowPe.h.fundamentals.roe} · ${secOf(lowPe.h)}`, tone: 'accent', color: 'var(--accent)' },
      highPe && { sym: highPe.h.sym, market: mktOf(highPe.h), label: `High P/E: ${highPe.h.fundamentals.pe}`, sub: `ROE ${highPe.h.fundamentals.roe} · ${secOf(highPe.h)}`, tone: 'warn', color: 'var(--warn)' },
    ]);
  }
  if (lessonId === 'b-dividends') {
    return safeHoldings
      .map((h) => ({ h, dy: parseMetricNum(h.fundamentals?.divYield) }))
      .filter((x) => x.dy != null && x.dy > 0)
      .sort((a, b) => b.dy - a.dy)
      .slice(0, 3)
      .map(({ h, dy }) => ({
        sym: h.sym,
        market: mktOf(h),
        label: `Div Yield ${dy.toFixed(2)}%`,
        sub: `P/E ${h.fundamentals?.pe || '-'} · ${secOf(h)}`,
        tone: 'bull',
        color: 'var(--profit)',
      }));
  }
  if (lessonId === 'i-breadth' || lessonId === 'i-screening') {
    return [...safeHoldings]
      .filter((h) => Number.isFinite(optN(h.score)))
      .sort((a, b) => optN(b.score) - optN(a.score))
      .slice(0, 3)
      .map((h) => {
        const sc = optN(h.score);
        const rsi = optN(h.tech?.rsi);
        return {
          sym: h.sym,
          market: mktOf(h),
          label: `Score ${Math.round(sc)}/100 · ${h.signal || 'Hold'}`,
          sub: `RSI ${Number.isFinite(rsi) ? Math.round(rsi) : '-'} · ${h.tech?.trend || secOf(h)}`,
          tone: sc >= 65 ? 'bull' : 'accent',
          color: sc >= 65 ? 'var(--profit)' : 'var(--accent)',
          spark: lookupPatternsEntry(pMap, h)?.spark,
          openChart: true,
        };
      });
  }
  if (lessonId === 'a-forensics') {
    const withDe = safeHoldings
      .map((h) => ({ h, de: parseMetricNum(h.fundamentals?.de) }))
      .filter((x) => x.de != null);
    const highDe = [...withDe].sort((a, b) => b.de - a.de)[0];
    const clean = [...withDe].filter((x) => x.de >= 0 && x.de <= 0.3).sort((a, b) => finCur(b.h) - finCur(a.h))[0];
    const largest = [...safeHoldings].sort((a, b) => finCur(b) - finCur(a))[0];
    return dedupeBySym([
      highDe && { sym: highDe.h.sym, market: mktOf(highDe.h), label: `D/E ${highDe.h.fundamentals.de} · Check Filings`, sub: `ROE ${highDe.h.fundamentals?.roe || '-'} · ${secOf(highDe.h)}`, tone: highDe.de > 1 ? 'bear' : 'warn', color: highDe.de > 1 ? 'var(--loss)' : 'var(--warn)' },
      clean && { sym: clean.h.sym, market: mktOf(clean.h), label: `Low Debt (D/E ${clean.h.fundamentals.de})`, sub: `ROCE ${clean.h.fundamentals?.roce || '-'} · ${secOf(clean.h)}`, tone: 'bull', color: 'var(--profit)' },
      largest && { sym: largest.sym, market: mktOf(largest), label: `Core ${finWt(largest).toFixed(1)}% Weight`, sub: `Click to open Filing Vault · ${exchOf(largest)}`, tone: 'accent', color: 'var(--accent)' },
    ]);
  }
  if (lessonId === 'i-risk-metrics' || lessonId === 'b-mf-etf' || lessonId === 'i-earnings-events') {
    return [...safeHoldings]
      .sort((a, b) => finCur(b) - finCur(a))
      .slice(0, 3)
      .map((h) => ({
        sym: h.sym,
        market: mktOf(h),
        label: `${finWt(h).toFixed(1)}% weight · ${secOf(h)}`,
        sub: `LTP ${fp(h)} · P&L ${fmtPct(h.pnlPct)}`,
        tone: finiteOr(h.pnlPct, 0) >= 0 ? 'bull' : 'bear',
        color: finiteOr(h.pnlPct, 0) >= 0 ? 'var(--profit)' : 'var(--loss)',
      }));
  }
  if (lessonId === 'i-vol') {
    return safeHoldings
      .filter((h) => h.tech?.bbSqueeze)
      .slice(0, 3)
      .map((h) => ({
        sym: h.sym,
        market: mktOf(h),
        label: `BB Squeeze (${Number.isFinite(optN(h.tech.bbBw)) ? `${optN(h.tech.bbBw)}%` : '-'})`,
        sub: `ATR ${Number.isFinite(optN(h.tech.atrPct)) ? `${optN(h.tech.atrPct)}%` : '-'} · OBV ${h.tech.obvTrend || '-'}`,
        tone: 'warn',
        color: 'var(--warn)',
        spark: lookupPatternsEntry(pMap, h)?.spark,
        openChart: true,
      }));
  }
  if (lessonId === 'i-ma-mom') {
    const withRsi = safeHoldings.filter((h) => Number.isFinite(optN(h.tech?.rsi)));
    const over = [...withRsi].sort((a, b) => optN(a.tech.rsi) - optN(b.tech.rsi))[0];
    const hot = [...withRsi].sort((a, b) => optN(b.tech.rsi) - optN(a.tech.rsi))[0];
    const golden = safeHoldings.find((h) => h.tech?.cross === 'Golden');
    return dedupeBySym([
      golden && { sym: golden.sym, market: mktOf(golden), label: 'Golden Cross (50 > 200)', sub: `RSI ${Number.isFinite(optN(golden.tech?.rsi)) ? Math.round(optN(golden.tech.rsi)) : '-'} · ${golden.tech?.trend || '-'}`, tone: 'bull', color: 'var(--profit)', spark: lookupPatternsEntry(pMap, golden)?.spark, openChart: true },
      over && { sym: over.sym, market: mktOf(over), label: `Lowest RSI: ${Math.round(optN(over.tech.rsi))}`, sub: `${over.tech.trend || '-'} · ${fp(over)}`, tone: 'bear', color: 'var(--loss)', spark: lookupPatternsEntry(pMap, over)?.spark, openChart: true },
      hot && { sym: hot.sym, market: mktOf(hot), label: `Highest RSI: ${Math.round(optN(hot.tech.rsi))}`, sub: `${hot.tech.trend || '-'} · ${fp(hot)}`, tone: 'accent', color: 'var(--accent)', spark: lookupPatternsEntry(pMap, hot)?.spark, openChart: true },
    ]);
  }
  if (lessonId === 'i-sr-trend' || lessonId === 'a-fib' || lessonId === 'b-candles') {
    return safeHoldings
      .filter((h) => {
        const s1 = optN(h.tech?.s1);
        const r1 = optN(h.tech?.r1);
        const ltp = optN(h.ltp);
        return Number.isFinite(s1) && s1 > 0 && Number.isFinite(r1) && r1 > 0 && Number.isFinite(ltp) && ltp > 0;
      })
      .sort((a, b) => Math.abs((optN(a.ltp) - optN(a.tech.s1)) / optN(a.ltp)) - Math.abs((optN(b.ltp) - optN(b.tech.s1)) / optN(b.ltp)))
      .slice(0, 3)
      .map((h) => ({
        sym: h.sym,
        market: mktOf(h),
        label: `Near S1 (${fpVal(h, h.tech.s1)})`,
        sub: `LTP ${fp(h)} · R1 ${fpVal(h, h.tech.r1)}`,
        tone: 'accent',
        color: 'var(--accent)',
        spark: lookupPatternsEntry(pMap, h)?.spark,
        openChart: true,
      }));
  }
  if (lessonId === 'i-risk' || lessonId === 'a-tax' || lessonId === 'a-behavioral' || lessonId === 'a-itr-options') {
    return safeHoldings
      .filter((h) => Number.isFinite(optN(h.pnl)) && optN(h.pnl) < 0)
      .sort((a, b) => optN(a.pnl) - optN(b.pnl))
      .slice(0, 3)
      .map((h) => ({
        sym: h.sym,
        market: mktOf(h),
        label: `${fmtPct(h.pnlPct)}${h.tier ? ` · Tier ${h.tier}` : ''}`,
        sub: `${h.signal || 'Hold'} · ${secOf(h)}`,
        tone: 'bear',
        color: 'var(--loss)',
      }));
  }
  if (lessonId === 'b-portfolio' || lessonId === 'a-fx-alloc' || lessonId === 'b-xirr-sip' || lessonId === 'a-fire-mc') {
    const topIn = safeHoldings.filter((h) => !isUs(h)).sort((a, b) => finCur(b) - finCur(a))[0];
    const topUs = safeHoldings.filter(isUs).sort((a, b) => finCur(b) - finCur(a)).slice(0, 2);
    return [topIn, ...topUs].filter(Boolean).map((h) => ({
      sym: h.sym,
      market: mktOf(h),
      label: `${finWt(h).toFixed(1)}% weight · ${exchOf(h)}`,
      sub: `LTP ${fp(h)} · P&L ${fmtPct(h.pnlPct)}`,
      tone: isUs(h) ? 'accent' : 'bull',
      color: isUs(h) ? 'var(--accent)' : 'var(--profit)',
    }));
  }
  return [];
}
