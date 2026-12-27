import React, { useEffect, useMemo, useState } from 'react';
import { LayoutGrid } from 'lucide-react';
import { computeTreemapLayout } from '../utils/visualAnalytics';
import { fmtInr, fmtPct, fmtPrice, fmtUsd, isUsHolding, resolveUsPositionUsd, resolveUsdPrice } from '../utils/format';
import { finiteOr, safePositiveFx } from '../utils/safePrimitives';

let treemapProfileResolver = null;
let treemapProfilePromise = null;
function ensureTreemapProfileResolver() {
  if (treemapProfileResolver) return Promise.resolve(treemapProfileResolver);
  if (!treemapProfilePromise) {
    treemapProfilePromise = import('../utils/companyProfiles')
      .then((m) => {
        treemapProfileResolver = m.resolveCompanyProfile;
        return treemapProfileResolver;
      })
      .catch(() => {
        treemapProfilePromise = null;
        return null;
      });
  }
  return treemapProfilePromise;
}

function tileFillColor(val, metric) {
  if (val == null || !Number.isFinite(val)) return '#475569';
  if (metric === 'score') {
    if (val >= 75) return '#047857';
    if (val >= 60) return '#0f766e';
    if (val >= 45) return '#475569';
    if (val >= 30) return '#c2410c';
    return '#b91c1c';
  }
  const cap = metric === 'dayPct' ? 4 : metric === 'ret1Y' ? 40 : 30;
  const norm = Math.max(-1, Math.min(1, val / cap));
  if (norm >= 0) {
    const l = Math.round(31 - norm * 10);
    const s = Math.round(54 + norm * 26);
    return `hsl(154, ${s}%, ${l}%)`;
  }
  const mag = Math.abs(norm);
  const l = Math.round(41 - mag * 11);
  const s = Math.round(58 + mag * 26);
  return `hsl(2, ${s}%, ${l}%)`;
}

export default function PortfolioTreemap({
  items = [],
  sizeBy = 'cur', // 'cur' | 'mcap'
  defaultColorBy = 'dayPct',
  title = 'Market Treemap Heatmap',
  subtitle = 'Tile area reflects weight; color reflects performance',
  usCurrency = 'USD',
  fxRate = 86,
  onSelectStock,
}) {
  const safeFx = safePositiveFx(fxRate, 86);
  const hasPnl = sizeBy === 'cur';
  const [colorBy, setColorBy] = useState(defaultColorBy);
  const [hovered, setHovered] = useState(null);
  const [profilesReady, setProfilesReady] = useState(() => Boolean(treemapProfileResolver));

  useEffect(() => {
    if (!hovered || profilesReady) return undefined;
    let alive = true;
    ensureTreemapProfileResolver().then((fn) => {
      if (alive && fn) setProfilesReady(true);
    });
    return () => { alive = false; };
  }, [hovered, profilesReady]);

  const colorModes = useMemo(() => {
    const list = [{ id: 'dayPct', label: 'Day %' }];
    if (hasPnl) list.push({ id: 'pnlPct', label: 'Total P&L %' });
    list.push({ id: 'ret1Y', label: '1Y Return %' });
    list.push({ id: 'score', label: 'Model Score' });
    return list;
  }, [hasPnl]);

  const activeColorBy = colorModes.some((m) => m.id === colorBy) ? colorBy : 'dayPct';

  useEffect(() => {
    setHovered(null);
  }, [items, sizeBy, activeColorBy]);

  const W = 960;
  const H = 450;

  const layout = useMemo(() => {
    const mapped = (Array.isArray(items) ? items : [])
      .map((st) => {
        let weight = 0;
        if (sizeBy === 'mcap') {
          const mcIn = finiteOr(st?.mcapCr, 0);
          const mcUs = finiteOr(st?.mcapUsd, 0);
          const mc = mcIn > 0 ? mcIn : (mcUs > 0 ? (mcUs * safeFx) / 1e7 : 0);
          weight = mc > 0 ? mc : 1000;
        } else {
          const cur = finiteOr(st?.cur, 0);
          weight = cur > 0 ? cur : 0;
        }
        const metricVal = activeColorBy === 'dayPct'
          ? finiteOr(st?.dayPct, 0)
          : activeColorBy === 'pnlPct'
          ? (isUsHolding(st) && usCurrency === 'USD' ? resolveUsPositionUsd(st, safeFx).pnlPctUsd : finiteOr(st?.pnlPct, 0))
          : activeColorBy === 'ret1Y'
          ? finiteOr(st?.tech?.ret1Y, finiteOr(st?.ret1Y, null))
          : finiteOr(st?.score, 50);

        const mkt = isUsHolding(st) ? 'US' : 'IN';
        return {
          tileKey: `${mkt}-${st.sym}`,
          sym: st.sym,
          name: st.name || st.sym,
          sector: st.sector || 'Other',
          weight,
          metricVal,
          stock: st,
        };
      })
      .filter((x) => x.weight > 0)
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 120);

    return computeTreemapLayout(mapped, W, H);
  }, [items, sizeBy, activeColorBy, safeFx, usCurrency]);

  const fmtMetric = (v) => {
    if (v == null || !Number.isFinite(v)) return '-';
    if (activeColorBy === 'score') return `${Math.round(v)}/100`;
    return fmtPct(v);
  };

  if (!layout.tiles.length) {
    return (
      <div className="card empty-state" style={{ padding: 24 }}>
        No stocks available to plot in treemap heatmap.
      </div>
    );
  }

  return (
    <section className="card treemap-card">
      <div className="section-head" style={{ marginBottom: 10 }}>
        <div>
          <h3 style={{ display: 'flex', alignItems: 'center', gap: 7, margin: 0 }}>
            <LayoutGrid size={16} /> {title}
          </h3>
          <p className="muted" style={{ fontSize: 'var(--text-xs)', margin: '3px 0 0' }}>
            {subtitle} · Showing top {layout.tiles.length} stocks grouped by sector · Click any tile to inspect
          </p>
        </div>
        <div className="pill-row">
          {colorModes.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`chip ${activeColorBy === m.id ? 'active' : ''}`}
              aria-pressed={activeColorBy === m.id}
              onClick={() => setColorBy(m.id)}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {/* Live Hover Info Strip */}
      <div className="treemap-readout">
        {hovered ? (() => {
          const hoveredLtp = finiteOr(hovered.stock.ltp, 0);
          const showHoveredUsd = isUsHolding(hovered.stock) && usCurrency === 'USD';
          const hoveredUsPos = showHoveredUsd ? resolveUsPositionUsd(hovered.stock, safeFx) : null;
          return (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <strong>{hovered.sym}</strong>
              <span>{hovered.name}</span>
              <span className="muted">· {hovered.sector}</span>
              <span className="num" style={{ marginLeft: 'auto', fontWeight: 600 }}>
                {showHoveredUsd
                  ? fmtUsd(resolveUsdPrice(hovered.stock.ltpUsd, hoveredLtp, safeFx))
                  : fmtPrice(hoveredLtp)}
                {' · '}
                {activeColorBy === 'score' ? `Score ${fmtMetric(hovered.metricVal)}` : fmtMetric(hovered.metricVal)}
                {sizeBy === 'cur' && (
                  <>
                    {' · '}
                    <span className="privacy-sensitive">
                      {showHoveredUsd ? fmtUsd(hoveredUsPos.curUsd) : fmtInr(hovered.stock.cur || 0)}
                    </span>
                    {` (${finiteOr(hovered.stock.wt, 0).toFixed(1)}%)`}
                  </>
                )}
              </span>
            </div>
            <div className="muted" style={{ fontSize: 'var(--text-xs)', marginTop: 2 }}>
              {(treemapProfileResolver && treemapProfileResolver(hovered.stock)?.about) || `${hovered.name} (${hovered.sector})`}
            </div>
          </>
          );
        })() : (
          <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
            Hover any tile for company summary, price &amp; score · Click to open full Stock Drawer.
          </div>
        )}
      </div>

      <div className="treemap-svg-wrap">
        <svg viewBox={`0 0 ${W} ${H}`} className="treemap-svg" role={onSelectStock ? 'group' : 'img'} aria-label={title}>
          {layout.sectors.map((sr) => (
            <g key={sr.sector}>
              <rect
                x={sr.x + 1}
                y={sr.y + 1}
                width={Math.max(0, sr.w - 2)}
                height={Math.max(0, sr.h - 2)}
                rx="3"
                fill="var(--surface-2)"
                stroke="var(--border-strong)"
                strokeWidth="1"
              />
              {sr.headerH > 0 && (
                <text
                  x={sr.x + 6}
                  y={sr.y + 13}
                  fontSize="10"
                  fontWeight="700"
                  fill="var(--ink-secondary)"
                >
                  {sr.sector.length > Math.floor(sr.w / 6.5)
                    ? `${sr.sector.slice(0, Math.max(3, Math.floor(sr.w / 6.5) - 1))}…`
                    : sr.sector}
                </text>
              )}
            </g>
          ))}

          {layout.tiles.map((t) => {
            const bg = tileFillColor(t.metricVal, activeColorBy);
            const showSym = t.w >= 34 && t.h >= 20;
            const showVal = t.w >= 46 && t.h >= 34;
            const fontSize = t.w >= 110 && t.h >= 60 ? 13 : t.w >= 65 && t.h >= 36 ? 11 : 9.5;
            const isHov = hovered?.tileKey === t.tileKey;
            return (
              <g
                key={t.tileKey}
                className="treemap-tile"
                role={onSelectStock ? 'button' : undefined}
                tabIndex={onSelectStock ? 0 : undefined}
                aria-label={onSelectStock ? `Inspect ${t.sym} (${t.sector})` : undefined}
                onMouseEnter={() => setHovered(t)}
                onMouseLeave={() => setHovered((cur) => (cur?.tileKey === t.tileKey ? null : cur))}
                onFocus={() => setHovered(t)}
                onBlur={() => setHovered((cur) => (cur?.tileKey === t.tileKey ? null : cur))}
                onClick={() => onSelectStock?.(t.stock)}
                onKeyDown={onSelectStock ? (e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectStock(t.stock);
                  }
                } : undefined}
                style={{ cursor: onSelectStock ? 'pointer' : 'default' }}
              >
                <rect
                  x={t.x + 1}
                  y={t.y + 1}
                  width={Math.max(0, t.w - 2)}
                  height={Math.max(0, t.h - 2)}
                  rx="2"
                  fill={bg}
                  stroke={isHov ? '#ffffff' : 'rgba(0,0,0,0.22)'}
                  strokeWidth={isHov ? 2 : 0.8}
                />
                {showSym && (
                  <text
                    x={t.x + t.w / 2}
                    y={t.y + t.h / 2 + (showVal ? -3 : 3.5)}
                    textAnchor="middle"
                    fontSize={fontSize}
                    fontWeight="700"
                    fill="#ffffff"
                    style={{ pointerEvents: 'none' }}
                  >
                    {t.sym.length > Math.floor(t.w / 6.5) ? t.sym.slice(0, Math.max(2, Math.floor(t.w / 6.5))) : t.sym}
                  </text>
                )}
                {showVal && (
                  <text
                    x={t.x + t.w / 2}
                    y={t.y + t.h / 2 + 11}
                    textAnchor="middle"
                    fontSize={Math.max(8.5, fontSize - 2)}
                    fill="#ffffff"
                    style={{ pointerEvents: 'none' }}
                  >
                    {fmtMetric(t.metricVal)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </section>
  );
}
