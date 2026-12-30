// HTML5 Canvas PNG card renderer for multi-stock comparison exports.

import { isUsHolding } from './format.js';
import { optNum } from './safePrimitives.js';

function wrapCanvasText(ctx, text, maxWidth) {
  const words = String(text ?? '-').split(/\s+/).filter(Boolean);
  if (!words.length) return ['-'];
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width <= maxWidth) {
      line = test;
    } else {
      if (line) lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  return lines;
}

async function renderComparisonPngBlob(
  { stocks, chartMap, range, usCurrency, fxRate, includePosition = false, includeSummary = false, hiddenIndicators = [] },
  { buildExportSections, COLORS, RANGES }
) {
  const exportSections = buildExportSections(stocks, usCurrency, fxRate, { includePosition, includeSummary, hiddenIndicators });
  const W = 1200;
  const dpr = 2;
  const tx = 48;
  const ty = 378;
  const tw = W - 96;
  const labelW = 212;
  const colW = (tw - labelW) / Math.max(stocks.length, 1);
  const headerH = 40;
  const secH = 30;
  const baseRowH = 30;

  const mCanvas = document.createElement('canvas');
  const mCtx = mCanvas.getContext('2d');
  if (!mCtx) return { blob: null, width: W, height: 0 };
  mCtx.font = '500 11.5px Inter, -apple-system, sans-serif';

  let tableBodyH = 0;
  const layout = exportSections.map((sec) => {
    tableBodyH += secH;
    const rows = sec.rows.map((row) => {
      if (row.isProse) {
        const wrapped = row.values.map((v) => wrapCanvasText(mCtx, v, Math.max(colW - 22, 80)));
        const maxLines = Math.max(1, ...wrapped.map((ls) => ls.length));
        const h = Math.max(38, maxLines * 16 + 16);
        tableBodyH += h;
        return { ...row, h, wrapped };
      }
      tableBodyH += baseRowH;
      return { ...row, h: baseRowH, wrapped: null };
    });
    return { ...sec, rows };
  });

  const th = headerH + tableBodyH;
  const H = ty + th + 54;

  const canvas = document.createElement('canvas');
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { blob: null, width: W, height: H };
  ctx.scale(dpr, dpr);

  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#0b1120');
  bg.addColorStop(1, '#111c36');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = '#3b82f6';
  ctx.fillRect(48, 38, 12, 24);
  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 22px Inter, -apple-system, sans-serif';
  ctx.fillText('Meridian', 70, 58);

  const dateStr = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  ctx.fillStyle = '#94a3b8';
  ctx.font = '500 14px Inter, -apple-system, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(`${dateStr} · ${range} Full Comparison`, W - 48, 56);
  ctx.textAlign = 'left';

  const title = stocks.map((s) => s.sym).join('  vs  ');
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 30px Inter, -apple-system, sans-serif';
  ctx.fillText(title, 48, 108, W - 96);

  const cx = 48;
  const cy = 132;
  const cw = W - 96;
  const ch = 225;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
  ctx.strokeStyle = '#1f2937';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(cx, cy, cw, ch, 12);
  ctx.fill();
  ctx.stroke();

  const rCfg = RANGES.find((r) => r.id === range) || RANGES[2];
  const cutoffIso = new Date(Date.now() - rCfg.days * 86400000).toISOString().slice(0, 10);
  const dateSet = new Set();
  const byKeyDate = new Map();
  const bareSymOf = (st) => {
    const us = isUsHolding(st);
    const sym = String(st?.sym || '').trim().toUpperCase();
    return us ? sym.replace(/\.US$/i, '') : sym.replace(/\.(?:IN|NS|BO)$/i, '');
  };
  const symKeyOf = (st) => `${isUsHolding(st) ? 'US' : 'IN'}:${bareSymOf(st)}`;
  const symCounts = new Map();
  for (const st of stocks) {
    const bare = bareSymOf(st);
    symCounts.set(bare, (symCounts.get(bare) || 0) + 1);
  }
  for (const st of stocks) {
    const m = new Map();
    const sk = symKeyOf(st);
    const ser = (chartMap && Object.hasOwn(chartMap, sk) ? chartMap[sk] : null)
      || (chartMap && Object.hasOwn(chartMap, st.sym) ? chartMap[st.sym] : []);
    for (const row of Array.isArray(ser) ? ser : []) {
      const rawV = Array.isArray(row) ? row[1] : null;
      const val = optNum(rawV) ?? NaN;
      if (Array.isArray(row) && typeof row[0] === 'string' && row[0] >= cutoffIso && Number.isFinite(val) && val > 0) {
        m.set(row[0], val);
        dateSet.add(row[0]);
      }
    }
    byKeyDate.set(sk, m);
  }
  const dates = [...dateSet].sort();
  if (dates.length >= 2) {
    let lo = 0;
    let hi = 0;
    const lines = stocks.map((st, idx) => {
      const sk = symKeyOf(st);
      const m = byKeyDate.get(sk) || new Map();
      let base = null;
      let last = null;
      const pts = dates.map((d) => {
        if (m.has(d)) last = m.get(d);
        if (base === null && last !== null) base = last;
        if (base === null || last === null) return null;
        const pct = ((last - base) / base) * 100;
        if (pct < lo) lo = pct;
        if (pct > hi) hi = pct;
        return pct;
      });
      const endPct = [...pts].reverse().find((p) => p !== null);
      const bare = bareSymOf(st);
      const dup = (symCounts.get(bare) || 0) > 1;
      return { sym: dup ? `${st.sym} (${isUsHolding(st) ? 'US' : 'IN'})` : st.sym, color: COLORS[idx % COLORS.length], pts, endPct };
    });
    const span = hi - lo || 10;
    const yMin = lo - span * 0.14;
    const yMax = hi + span * 0.14;
    const px = cx + 62;
    const py = cy + 20;
    const pw = cw - 86;
    const ph = ch - 46;
    const xOf = (i) => px + (i / (dates.length - 1)) * pw;
    const yOf = (v) => py + ((yMax - v) / (yMax - yMin)) * ph;

    ctx.font = '500 11px Inter, -apple-system, sans-serif';
    ctx.textAlign = 'right';
    for (let t = 0; t <= 4; t += 1) {
      const v = yMin + ((yMax - yMin) * t) / 4;
      const y = yOf(v);
      ctx.strokeStyle = 'rgba(148,163,184,0.16)';
      ctx.beginPath();
      ctx.moveTo(px, y);
      ctx.lineTo(px + pw, y);
      ctx.stroke();
      ctx.fillStyle = '#94a3b8';
      const vr = Math.round(v) || 0;
      ctx.fillText(`${vr > 0 ? '+' : ''}${vr.toFixed(0)}%`, px - 10, y + 4);
    }
    ctx.textAlign = 'left';

    if (yMin <= 0 && yMax >= 0) {
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(148,163,184,0.5)';
      ctx.beginPath();
      ctx.moveTo(px, yOf(0));
      ctx.lineTo(px + pw, yOf(0));
      ctx.stroke();
      ctx.restore();
    }

    for (const ln of lines) {
      ctx.strokeStyle = ln.color;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      let started = false;
      ln.pts.forEach((pct, i) => {
        if (pct === null) return;
        const x = xOf(i);
        const y = yOf(pct);
        if (!started) { ctx.moveTo(x, y); started = true; }
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }

    let lx = px;
    const ly = cy + ch - 10;
    ctx.font = '600 12px Inter, -apple-system, sans-serif';
    for (const ln of lines) {
      ctx.fillStyle = ln.color;
      ctx.fillRect(lx, ly - 8, 12, 3.5);
      lx += 18;
      ctx.fillStyle = '#f8fafc';
      const er = ln.endPct != null && Number.isFinite(ln.endPct) ? (Math.round(ln.endPct * 10) / 10 || 0) : null;
      const retTxt = er != null ? ` ${er >= 0 ? '+' : ''}${er.toFixed(1)}%` : '';
      const label = `${ln.sym}${retTxt}`;
      ctx.fillText(label, lx, ly - 2);
      lx += ctx.measureText(label).width + 24;
    }
  } else {
    ctx.fillStyle = '#94a3b8';
    ctx.font = '500 14px Inter, -apple-system, sans-serif';
    ctx.fillText('No overlapping historical series cached for this range.', cx + 28, cy + ch / 2);
  }

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(tx, ty, tw, th, 12);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
  ctx.fill();
  ctx.clip();

  ctx.fillStyle = 'rgba(15, 23, 42, 0.96)';
  ctx.fillRect(tx, ty, tw, headerH);
  ctx.font = '700 12.5px Inter, -apple-system, sans-serif';
  ctx.fillStyle = '#94a3b8';
  ctx.fillText('METRIC', tx + 20, ty + 25);
  stocks.forEach((s, i) => {
    const x = tx + labelW + i * colW + 12;
    ctx.fillStyle = COLORS[i % COLORS.length];
    ctx.beginPath();
    ctx.arc(x + 5, ty + 21, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(`${s.sym} (${s.exch})`, x + 16, ty + 25, colW - 22);
  });

  let curY = ty + headerH;
  for (const sec of layout) {
    ctx.fillStyle = 'rgba(30, 41, 59, 0.92)';
    ctx.fillRect(tx, curY, tw, secH);
    ctx.strokeStyle = 'rgba(148,163,184,0.18)';
    ctx.beginPath();
    ctx.moveTo(tx, curY);
    ctx.lineTo(tx + tw, curY);
    ctx.stroke();

    ctx.fillStyle = '#cbd5e1';
    ctx.font = '700 11px Inter, -apple-system, sans-serif';
    ctx.fillText(sec.title.toUpperCase(), tx + 20, curY + 19);
    curY += secH;

    sec.rows.forEach((row, rIdx) => {
      if (rIdx % 2 === 1) {
        ctx.fillStyle = 'rgba(148, 163, 184, 0.035)';
        ctx.fillRect(tx, curY, tw, row.h);
      }
      ctx.strokeStyle = 'rgba(148,163,184,0.12)';
      ctx.beginPath();
      ctx.moveTo(tx, curY);
      ctx.lineTo(tx + tw, curY);
      ctx.stroke();

      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 12px Inter, -apple-system, sans-serif';
      ctx.fillText(row.label, tx + 20, curY + (row.isProse ? 21 : 20), labelW - 26);

      stocks.forEach((s, i) => {
        const cellX = tx + labelW + i * colW;
        const isBest = row.winners.has(i);
        if (isBest) {
          ctx.fillStyle = 'rgba(45, 212, 191, 0.14)';
          ctx.fillRect(cellX + 2, curY + 2, colW - 4, row.h - 4);
        }
        const tone = row.tones[i];
        ctx.fillStyle =
          tone === 'pos' ? '#2dd4bf'
            : tone === 'neg' ? '#f87171'
              : isBest ? '#5eead4'
                : '#f1f5f9';

        if (row.isProse && row.wrapped) {
          ctx.font = '500 11.5px Inter, -apple-system, sans-serif';
          row.wrapped[i].forEach((line, li) => {
            ctx.fillText(line, cellX + 12, curY + 20 + li * 16, colW - 22);
          });
        } else {
          ctx.font = '600 12.5px Inter, -apple-system, sans-serif';
          ctx.fillText(row.values[i], cellX + 12, curY + 20, colW - 20);
        }
      });

      curY += row.h;
    });
  }
  ctx.restore();

  ctx.strokeStyle = '#1f2937';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(tx, ty, tw, th, 12);
  ctx.stroke();

  ctx.fillStyle = '#64748b';
  ctx.font = '500 12px Inter, -apple-system, sans-serif';
  const privacyNote = includePosition ? 'Includes user position details' : 'Personal position sizes excluded';
  ctx.fillText(
    `Generated with Meridian · For analytics and education only, not investment advice · ${privacyNote} · Green highlight marks best value`,
    48,
    H - 22
  );

  const blob = await new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
  return { blob, width: W, height: H };
}

export { wrapCanvasText, renderComparisonPngBlob };
