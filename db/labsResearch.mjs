import { db, parseJsonSafe, withWriteTx } from './connection.mjs';
import { checkRowCap, inferUntaggedMarketForSub, parseMarketSymbol, safeOptNum, safeStr, uid } from './helpers.mjs';
import {
  DEFAULT_CHECKLIST_ITEMS,
  computeChecklistVerdict,
  sanitizeChecklistItems,
} from '../src/utils/checklistSpec.js';

export { DEFAULT_CHECKLIST_ITEMS };

// --- Filing & Thesis-Drift Research Vault ---
const FILING_TYPES = new Set(['quarterly', 'annual_report', 'concall', 'sec_10q', 'sec_10k', 'board_outcome', 'credit_rating']);
const GUIDANCE_STATES = new Set(['raised', 'maintained', 'cut', 'withdrawn', 'none']);

export function detectFilingRedFlags({ promoterPct, pledgePct, cfoToPat, debtToEquity, guidanceStatus, summary } = {}) {
  const flags = [];
  const pProm = safeOptNum(promoterPct);
  const pPledge = safeOptNum(pledgePct);
  const pCfo = safeOptNum(cfoToPat);
  const pDe = safeOptNum(debtToEquity);
  if (pPledge != null && pPledge > 10) {
    flags.push({ severity: pPledge >= 25 ? 'high' : 'med', label: `Promoter pledge elevated (${pPledge.toFixed(1)}%)` });
  }
  if (pProm != null && pProm < 25 && pProm > 0) {
    flags.push({ severity: 'low', label: `Low promoter holding (${pProm.toFixed(1)}%)` });
  }
  if (pCfo != null && pCfo < 0.7) {
    flags.push({ severity: pCfo < 0.4 ? 'high' : 'med', label: `Weak CFO/PAT cash conversion (${pCfo.toFixed(2)}x)` });
  }
  if (pDe != null && pDe > 1.5) {
    flags.push({ severity: pDe >= 2.5 ? 'high' : 'med', label: `High leverage (D/E ${pDe.toFixed(2)}x)` });
  }
  if (guidanceStatus === 'cut' || guidanceStatus === 'withdrawn') {
    flags.push({ severity: 'high', label: `Management ${guidanceStatus} forward guidance` });
  }
  const text = safeStr(summary).toLowerCase();
  const forensicKeywords = [
    ['auditor resign', 'high', 'Auditor resignation mentioned in filing'],
    ['qualified opinion', 'high', 'Qualified audit opinion flagged'],
    ['emphasis of matter', 'med', 'Auditor emphasis of matter noted'],
    ['sebi notice', 'high', 'Regulatory / SEBI notice referenced'],
    ['related party', 'med', 'Related-party transaction disclosure'],
    ['receivables jump', 'med', 'Receivables spike noted'],
    ['working capital stretch', 'med', 'Working capital stress noted'],
  ];
  for (const [needle, severity, label] of forensicKeywords) {
    if (text.includes(needle)) flags.push({ severity, label });
  }
  return flags;
}

export function listFilingNotes(sub, sym = '', limit = 200, market = '') {
  if ((market != null && typeof market !== 'string') || (sym != null && typeof sym !== 'string')) return [];
  const mktNorm = typeof market === 'string' ? market.trim().toUpperCase() : '';
  if (mktNorm && mktNorm !== 'IN' && mktNorm !== 'US') return [];
  const rawSym = typeof sym === 'string' ? sym.trim() : '';
  const parsed = rawSym
    ? parseMarketSymbol(rawSym, mktNorm)
    : { sym: '', market: mktNorm === 'US' || mktNorm === 'IN' ? mktNorm : '' };
  if (rawSym && !parsed.sym) return [];
  const cleanS = parsed.sym;
  const effMkt = parsed.market;
  const rawLim = safeOptNum(limit);
  const safeLim = Math.max(1, Math.min(500, rawLim != null && rawLim >= 1 ? Math.floor(rawLim) : 200));
  let rows;
  if (cleanS && effMkt === 'US') {
    rows = db
      .prepare("SELECT * FROM filing_notes WHERE sub = ? AND ((sym = ? AND market = 'US') OR sym = ?) ORDER BY created_at DESC, rowid DESC LIMIT ?")
      .all(sub, cleanS, `${cleanS}.US`, safeLim);
  } else if (cleanS && effMkt === 'IN') {
    rows = db
      .prepare("SELECT * FROM filing_notes WHERE sub = ? AND ((sym = ? AND market IN ('IN', '')) OR sym IN (?, ?, ?)) ORDER BY created_at DESC, rowid DESC LIMIT ?")
      .all(sub, cleanS, `${cleanS}.IN`, `${cleanS}.NS`, `${cleanS}.BO`, safeLim);
  } else if (cleanS) {
    rows = db
      .prepare('SELECT * FROM filing_notes WHERE sub = ? AND sym IN (?, ?, ?, ?, ?) ORDER BY created_at DESC, rowid DESC LIMIT ?')
      .all(sub, cleanS, `${cleanS}.US`, `${cleanS}.IN`, `${cleanS}.NS`, `${cleanS}.BO`, safeLim);
  } else if (effMkt === 'US') {
    rows = db
      .prepare("SELECT * FROM filing_notes WHERE sub = ? AND ((market = 'US' AND UPPER(sym) NOT LIKE '%.IN' AND UPPER(sym) NOT LIKE '%.NS' AND UPPER(sym) NOT LIKE '%.BO') OR UPPER(sym) LIKE '%.US') ORDER BY created_at DESC, rowid DESC LIMIT ?")
      .all(sub, safeLim);
  } else if (effMkt === 'IN') {
    rows = db
      .prepare("SELECT * FROM filing_notes WHERE sub = ? AND ((market IN ('IN', '') AND UPPER(sym) NOT LIKE '%.US') OR UPPER(sym) LIKE '%.IN' OR UPPER(sym) LIKE '%.NS' OR UPPER(sym) LIKE '%.BO') ORDER BY created_at DESC, rowid DESC LIMIT ?")
      .all(sub, safeLim);
  } else {
    rows = db.prepare('SELECT * FROM filing_notes WHERE sub = ? ORDER BY created_at DESC, rowid DESC LIMIT ?').all(sub, safeLim);
  }
  return rows.map((r) => {
    const p = parseMarketSymbol(r.sym, r.market);
    return {
      id: r.id,
      sym: p.sym || r.sym,
      market: p.market || '',
      filingType: r.filing_type || 'quarterly',
      period: r.period || '',
      title: r.title,
      summary: r.summary || '',
      promoterPct: r.promoter_pct != null ? Number(r.promoter_pct) : null,
      pledgePct: r.pledge_pct != null ? Number(r.pledge_pct) : null,
      cfoToPat: r.cfo_to_pat != null ? Number(r.cfo_to_pat) : null,
      debtToEquity: r.debt_to_equity != null ? Number(r.debt_to_equity) : null,
      guidanceStatus: r.guidance_status || 'maintained',
      redFlags: (() => {
        const parsedFlags = parseJsonSafe(r.red_flags_json, []);
        return Array.isArray(parsedFlags) ? parsedFlags : [];
      })(),
      createdAt: r.created_at,
    };
  });
}

export function createFilingNote(sub, payload) {
  const cap = checkRowCap('filing_notes', sub, 500, 'filing notes');
  if (cap) return cap;
  const parsed = parseMarketSymbol(payload?.sym, payload?.market);
  if (!parsed.sym) return { error: 'Valid symbol is required', status: 400 };
  const cleanS = parsed.sym;
  const safeMkt = parsed.market || inferUntaggedMarketForSub(sub, cleanS);
  const title = typeof payload?.title === 'string' ? payload.title.trim().slice(0, 140) : '';
  if (!title) return { error: 'Filing title is required', status: 400 };
  const promoterPct = safeOptNum(payload?.promoterPct);
  const pledgePct = safeOptNum(payload?.pledgePct);
  const cfoToPat = safeOptNum(payload?.cfoToPat);
  const debtToEquity = safeOptNum(payload?.debtToEquity);
  if (promoterPct != null && (promoterPct < 0 || promoterPct > 100)) {
    return { error: 'Promoter holding % must be between 0 and 100', status: 400 };
  }
  if (pledgePct != null && (pledgePct < 0 || pledgePct > 100)) {
    return { error: 'Pledge % must be between 0 and 100', status: 400 };
  }
  if (debtToEquity != null && debtToEquity < 0) {
    return { error: 'Debt/Equity cannot be negative', status: 400 };
  }
  const guidanceStatus = GUIDANCE_STATES.has(payload?.guidanceStatus) ? payload.guidanceStatus : 'maintained';
  const summary = safeStr(payload?.summary).trim().slice(0, 4000);
  const redFlags = detectFilingRedFlags({ promoterPct, pledgePct, cfoToPat, debtToEquity, guidanceStatus, summary });
  const id = uid('fl');
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO filing_notes (
       id, sub, sym, market, filing_type, period, title, summary,
       promoter_pct, pledge_pct, cfo_to_pat, debt_to_equity, guidance_status, red_flags_json, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    sub,
    cleanS,
    safeMkt,
    FILING_TYPES.has(payload?.filingType) ? payload.filingType : 'quarterly',
    safeStr(payload?.period).trim().slice(0, 32),
    title,
    summary,
    promoterPct,
    pledgePct,
    cfoToPat,
    debtToEquity,
    guidanceStatus,
    JSON.stringify(redFlags),
    now
  );
  return id;
}

export function deleteFilingNote(sub, id) {
  return db.prepare('DELETE FROM filing_notes WHERE id = ? AND sub = ?').run(id, sub).changes > 0;
}

// --- Pre-Trade Conviction Checklist & Thesis Scorecard ---
export function listConvictionChecklists(sub, sym = '', market = '') {
  if ((market != null && typeof market !== 'string') || (sym != null && typeof sym !== 'string')) return [];
  const mktNorm = typeof market === 'string' ? market.trim().toUpperCase() : '';
  if (mktNorm && mktNorm !== 'IN' && mktNorm !== 'US') return [];
  const rawSym = typeof sym === 'string' ? sym.trim() : '';
  const parsed = rawSym
    ? parseMarketSymbol(rawSym, mktNorm)
    : { sym: '', market: mktNorm === 'IN' || mktNorm === 'US' ? mktNorm : '' };
  if (rawSym && !parsed.sym) return [];
  const cleanS = parsed.sym;
  const effMkt = parsed.market;
  let rows;
  if (cleanS && effMkt === 'US') {
    rows = db
      .prepare('SELECT * FROM conviction_checklists WHERE sub = ? AND ((sym = ? AND market = ?) OR sym = ?) ORDER BY updated_at DESC')
      .all(sub, cleanS, 'US', `${cleanS}.US`);
  } else if (cleanS && effMkt === 'IN') {
    rows = db
      .prepare('SELECT * FROM conviction_checklists WHERE sub = ? AND ((sym = ? AND market = ?) OR sym IN (?, ?, ?)) ORDER BY updated_at DESC')
      .all(sub, cleanS, 'IN', `${cleanS}.IN`, `${cleanS}.NS`, `${cleanS}.BO`);
  } else if (cleanS) {
    rows = db
      .prepare('SELECT * FROM conviction_checklists WHERE sub = ? AND sym IN (?, ?, ?, ?, ?) ORDER BY updated_at DESC')
      .all(sub, cleanS, `${cleanS}.US`, `${cleanS}.IN`, `${cleanS}.NS`, `${cleanS}.BO`);
  } else if (effMkt === 'US') {
    rows = db
      .prepare("SELECT * FROM conviction_checklists WHERE sub = ? AND ((market = 'US' AND UPPER(sym) NOT LIKE '%.IN' AND UPPER(sym) NOT LIKE '%.NS' AND UPPER(sym) NOT LIKE '%.BO') OR UPPER(sym) LIKE '%.US') ORDER BY updated_at DESC LIMIT 300")
      .all(sub);
  } else if (effMkt === 'IN') {
    rows = db
      .prepare("SELECT * FROM conviction_checklists WHERE sub = ? AND ((market = 'IN' AND UPPER(sym) NOT LIKE '%.US') OR UPPER(sym) LIKE '%.IN' OR UPPER(sym) LIKE '%.NS' OR UPPER(sym) LIKE '%.BO') ORDER BY updated_at DESC LIMIT 300")
      .all(sub);
  } else {
    rows = db.prepare('SELECT * FROM conviction_checklists WHERE sub = ? ORDER BY updated_at DESC LIMIT 300').all(sub);
  }
  const seenKeys = new Set();
  const mapped = [];
  for (const r of rows) {
    const p = parseMarketSymbol(r.sym, r.market, '', { defaultMarket: 'IN' });
    const normS = p.sym || String(r.sym || '').trim().toUpperCase();
    const mkt = p.market || 'IN';
    const dedupKey = `${mkt}:${normS}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);
    const items = sanitizeChecklistItems(parseJsonSafe(r.items_json, []));
    const score = items.filter((i) => i.checked).length;
    const maxScore = items.length;
    mapped.push({
      id: r.id,
      sym: normS,
      market: mkt,
      items,
      score,
      maxScore,
      verdict: computeChecklistVerdict(score, maxScore),
      thesisNote: r.thesis_note || '',
      invalidation: r.invalidation || '',
      updatedAt: r.updated_at,
    });
  }
  return mapped;
}

export function upsertConvictionChecklist(sub, payload) {
  const parsed = parseMarketSymbol(payload?.sym, payload?.market, '', { defaultMarket: 'IN' });
  const cleanS = parsed.sym;
  if (!cleanS) return { error: 'Valid symbol is required', status: 400 };
  const market = parsed.market || 'IN';
  const items = sanitizeChecklistItems(payload?.items);
  const score = items.filter((i) => i.checked).length;
  const maxScore = items.length;
  const verdict = computeChecklistVerdict(score, maxScore);
  const thesisNote = safeStr(payload?.thesisNote).trim().slice(0, 1500);
  const invalidation = safeStr(payload?.invalidation).trim().slice(0, 400);
  const now = new Date().toISOString();
  const legacyTags = market === 'US' ? [`${cleanS}.US`] : [`${cleanS}.IN`, `${cleanS}.NS`, `${cleanS}.BO`];
  return withWriteTx(() => {
    const existing = db.prepare('SELECT id FROM conviction_checklists WHERE sub = ? AND sym = ? AND market = ?').get(sub, cleanS, market);
    const legacyTagged = !existing
      ? (market === 'US'
        ? db.prepare('SELECT id FROM conviction_checklists WHERE sub = ? AND sym = ? LIMIT 1').get(sub, legacyTags[0])
        : db.prepare('SELECT id FROM conviction_checklists WHERE sub = ? AND sym IN (?, ?, ?) LIMIT 1').get(sub, ...legacyTags))
      : null;
    if (!existing && !legacyTagged) {
      const cap = checkRowCap('conviction_checklists', sub, 300, 'conviction checklists');
      if (cap) return cap;
    }
    const id = existing?.id || legacyTagged?.id || uid('chk');
    if (legacyTagged) {
      db.prepare('DELETE FROM conviction_checklists WHERE id = ? AND sub = ?').run(legacyTagged.id, sub);
    }
    if (market === 'US') {
      db.prepare('DELETE FROM conviction_checklists WHERE sub = ? AND sym = ?').run(sub, legacyTags[0]);
    } else {
      db.prepare('DELETE FROM conviction_checklists WHERE sub = ? AND sym IN (?, ?, ?)').run(sub, ...legacyTags);
    }
    db.prepare(
      `INSERT INTO conviction_checklists
         (id, sub, sym, market, items_json, score, max_score, verdict, thesis_note, invalidation, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(sub, sym, market) DO UPDATE SET
         items_json = excluded.items_json,
         score = excluded.score,
         max_score = excluded.max_score,
         verdict = excluded.verdict,
         thesis_note = excluded.thesis_note,
         invalidation = excluded.invalidation,
         updated_at = excluded.updated_at`
    ).run(id, sub, cleanS, market, JSON.stringify(items), score, maxScore, verdict, thesisNote, invalidation, now);
    return {
      id,
      sym: cleanS,
      market,
      items,
      score,
      maxScore,
      verdict,
      thesisNote,
      invalidation,
      updatedAt: now,
    };
  });
}

export function deleteConvictionChecklist(sub, sym, market = '') {
  if ((market != null && typeof market !== 'string') || (sym != null && typeof sym !== 'string')) return false;
  const mktNorm = typeof market === 'string' ? market.trim().toUpperCase() : '';
  if (mktNorm && mktNorm !== 'IN' && mktNorm !== 'US') return false;
  const parsed = parseMarketSymbol(sym, mktNorm);
  if (!parsed.sym) return false;
  const bare = parsed.sym;
  const effMkt = parsed.market;
  if (effMkt === 'US') {
    return db.prepare('DELETE FROM conviction_checklists WHERE sub = ? AND ((sym = ? AND market = ?) OR sym = ?)').run(sub, bare, 'US', `${bare}.US`).changes > 0;
  }
  if (effMkt === 'IN') {
    return db.prepare('DELETE FROM conviction_checklists WHERE sub = ? AND ((sym = ? AND market = ?) OR sym IN (?, ?, ?))').run(sub, bare, 'IN', `${bare}.IN`, `${bare}.NS`, `${bare}.BO`).changes > 0;
  }
  return db.prepare('DELETE FROM conviction_checklists WHERE sub = ? AND sym IN (?, ?, ?, ?, ?)').run(sub, bare, `${bare}.US`, `${bare}.IN`, `${bare}.NS`, `${bare}.BO`).changes > 0;
}
