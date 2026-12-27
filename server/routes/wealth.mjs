import * as store from '../../db.mjs';
import { optNum } from '../../src/utils/safePrimitives.js';
import { computeMarketSplit, isUsHolding } from '../config.mjs';
import { checkRateLimit, getClientIp, readBody, sanitizeSym } from '../security.mjs';
import { handleCrud, isNonEmptyInput, isPlainObject, parseOptionalIsoDate, parseOptionalMarket, sendJson, validateOptionalEnum, validateOptionalNum, validatePublicHttpsUrl } from '../utils/http.mjs';
import {
  deliverChannels,
  encryptChannelSecret,
  migrateUserChannelSecrets,
  TG_CHAT_RE,
  TG_TOKEN_RE,
  upgradeChannelSecretIfLegacy,
} from '../utils/channelDelivery.mjs';
import { importTradebookToDb } from '../utils/tradebookImport.mjs';
import { validateWhatsappConfig } from '../utils/whatsappDelivery.mjs';

const VALID_SIP_FREQS = new Set(['monthly', 'weekly', 'quarterly']);
const VALID_SENTIMENTS = new Set(['bullish', 'neutral', 'bearish']);

function parseHttpsUrl(raw) {
  if (!raw) return '';
  try {
    const u = new URL(String(raw).trim());
    return u.protocol === 'https:' && !u.username && !u.password ? u.toString() : '';
  } catch {
    return '';
  }
}

const n2 = (v, d = 2) => {
  const n = optNum(v);
  return n != null ? (Number(n.toFixed(d)) || 0) : 0;
};

function buildRedactedSnapshot(sub) {
  const port = store.getPortfolio(sub);
  const holdings = port?.holdings || [];
  const { inCur: inTotal, totalCur: rawTotal } = computeMarketSplit(holdings);
  const inWt = rawTotal > 0 ? n2((inTotal / rawTotal) * 100, 1) : 0;
  const usWt = rawTotal > 0 ? n2(100 - inWt, 1) : 0;
  return {
    asOf: port?.asOf || store.getIstDay(),
    count: holdings.length,
    inWt,
    usWt,
    pnlPct: n2(port?.summary?.pnlPct, 2),
    dayPct: n2(port?.summary?.dayPct, 2),
    winnersCount: port?.summary?.winnersCount || 0,
    losersCount: port?.summary?.losersCount || 0,
    sectors: (port?.sectors || []).slice(0, 15).map((s) => ({
      sector: s.sector,
      count: s.count,
      wt: n2(s.wt, 1),
      retPct: n2(s.retPct, 1),
    })),
    holdings: [...holdings]
      .sort((a, b) => (Number(b.wt) || 0) - (Number(a.wt) || 0))
      .map((h) => ({
        sym: h.sym,
        market: isUsHolding(h) ? 'US' : 'IN',
        sector: h.sector || '',
        wt: n2(h.wt, 2),
        pnlPct: n2(h.pnlPct, 1),
        signal: h.signal || '',
        score: h.score ?? null,
      })),
  };
}

const isPosNum = (v) => { const n = optNum(v); return n != null && n > 0; };
const isNonNegNum = (v) => { const n = optNum(v); return n != null && n >= 0; };
const isStrictIsoDate = (raw) => {
  const s = String(raw || '').trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const [, y, mo, d] = m.map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
};

const CRUD_RESOURCES = [
  {
    path: '/api/wealth/trades', key: 'trades', rateKey: 'wt', rateLimit: 60,
    list: store.listClosedTrades, create: store.createClosedTrade, remove: store.deleteClosedTrade,
    parse: (b) => {
      const sym = sanitizeSym(b?.sym);
      const q = optNum(b?.qty);
      if (!sym || q == null || q < 1e-6 || q > 1e9) return { error: 'Valid symbol and quantity between 0.000001 and 1e9 required' };
      const bp = optNum(b?.buyPrice);
      const sp = optNum(b?.sellPrice);
      if (bp == null || bp < 0 || bp > 1e8 || sp == null || sp < 0 || sp > 1e8) return { error: 'Valid buy and sell prices between 0 and 1e8 required' };
      if (isNonEmptyInput(b?.charges)) {
        const chg = optNum(b.charges);
        if (chg == null || chg < 0 || chg > 2e8) return { error: 'Charges must be between 0 and 2e8' };
      }
      const buyDateRes = parseOptionalIsoDate(b?.buyDate, 'Buy date');
      if (buyDateRes.error) return { error: buyDateRes.error };
      const sellDateRes = parseOptionalIsoDate(b?.sellDate, 'Sell date');
      if (sellDateRes.error) return { error: sellDateRes.error };
      const buyDate = buyDateRes.value;
      const sellDate = sellDateRes.value;
      const effBuyDate = buyDate || store.getIstDay();
      if (sellDate && sellDate < effBuyDate) return { error: 'Sell date cannot be earlier than buy date' };
      const mktRes = parseOptionalMarket(b?.market);
      if (mktRes.error) return { error: mktRes.error };
      const hasUs = /\.US$/i.test(sym);
      const hasIn = /\.(?:IN|NS|BO)$/i.test(sym);
      const market = hasUs ? 'US' : (hasIn ? 'IN' : mktRes.value);
      const normSym = hasIn ? sym.replace(/\.(?:IN|NS|BO)$/i, '') : sym;
      if (!normSym) return { error: 'Valid symbol and positive quantity required' };
      return { data: { ...b, sym: normSym, market } };
    },
  },
  {
    path: '/api/wealth/cashflows', key: 'cashflows', rateKey: 'wc', rateLimit: 60,
    list: store.listCashflows, create: store.createCashflow, remove: store.deleteCashflow,
    parse: (b) => {
      const n = optNum(b?.amount);
      if (b?.kind !== undefined && b?.kind !== null && b?.kind !== '') {
        if (typeof b.kind !== 'string' || !['deposit', 'withdrawal', 'dividend'].includes(b.kind)) {
          return { error: 'kind must be deposit, withdrawal, or dividend' };
        }
      }
      const mktRes = parseOptionalMarket(b?.market);
      if (mktRes.error) return { error: mktRes.error };
      const flowDateRes = parseOptionalIsoDate(b?.flowDate, 'Flow date');
      if (flowDateRes.error) return { error: flowDateRes.error };
      const cfSym = isNonEmptyInput(b?.sym) ? sanitizeSym(b.sym) : '';
      if (isNonEmptyInput(b?.sym) && !cfSym) return { error: 'Invalid stock symbol' };
      const hasUs = /\.US$/i.test(cfSym);
      const hasIn = /\.(?:IN|NS|BO)$/i.test(cfSym);
      const market = hasUs ? 'US' : (hasIn ? 'IN' : mktRes.value);
      const normCfSym = hasIn ? cfSym.replace(/\.(?:IN|NS|BO)$/i, '') : cfSym;
      return n == null || n === 0 || Math.abs(n) > 1e13
        ? { error: 'Valid non-zero amount (up to 1e13) required' }
        : { data: { ...b, amount: n, sym: normCfSym, market } };
    },
  },
  {
    path: '/api/wealth/goals', key: 'goals', rateKey: 'wg', rateLimit: 40,
    list: store.listGoals, create: store.createGoal, remove: store.deleteGoal,
    parse: (b) => {
      const tgt = optNum(b?.targetAmount);
      if (typeof b?.name !== 'string' || !b.name.trim() || tgt == null || tgt < 1 || tgt > 1e13) {
        return { error: 'Goal name and target amount between 1 and 1e13 required' };
      }
      const err =
        validateOptionalNum(b.currentAmount, 'Current amount', { min: 0, max: 1e13 })
        || validateOptionalNum(b.monthlySip, 'Monthly SIP', { min: 0, max: 1e12 })
        || validateOptionalNum(b.targetYear, 'Target year', { min: 2025, max: 2100, integer: true })
        || validateOptionalNum(b.expectedCagr, 'Expected CAGR', { min: 0, max: 40 });
      return err ? { error: err } : { data: b };
    },
  },
  {
    path: '/api/wealth/sips', key: 'sips', rateKey: 'ws', rateLimit: 40,
    list: store.listSips, create: store.createSip, remove: store.deleteSip,
    parse: (b) => {
      const amt = optNum(b?.amount);
      if (typeof b?.name !== 'string' || !b.name.trim() || amt == null || amt < 1 || amt > 1e12) {
        return { error: 'SIP name and amount between 1 and 1e12 required' };
      }
      if (b.active !== undefined && typeof b.active !== 'boolean') {
        return { error: 'active must be a boolean' };
      }
      const dayErr = validateOptionalNum(b.dayOfMonth, 'SIP day of month', { min: 1, max: 28, integer: true });
      if (dayErr) return { error: dayErr };
      const freqErr = validateOptionalEnum(b.frequency, VALID_SIP_FREQS, 'frequency must be weekly, monthly, or quarterly');
      if (freqErr) return { error: freqErr };
      const sipSym = isNonEmptyInput(b?.sym) ? sanitizeSym(b.sym) : '';
      if (isNonEmptyInput(b?.sym) && !sipSym) return { error: 'Invalid stock symbol' };
      return { data: { ...b, sym: sipSym } };
    },
  },
  {
    path: '/api/wealth/family', key: 'members', rateKey: 'wf', rateLimit: 30,
    list: store.listFamilyMembers, create: store.createFamilyMember, remove: store.deleteFamilyMember,
    parse: (b) => {
      if (typeof b?.name !== 'string' || !b.name.trim()) return { error: 'Member name required' };
      const err =
        validateOptionalNum(b.equityInr, 'Equity amount', { min: 0, max: 1e13 })
        || validateOptionalNum(b.otherInr, 'Other assets amount', { min: 0, max: 1e13 })
        || validateOptionalNum(b.ltcgUsedInr, 'LTCG used amount', { min: 0, max: 1e13 });
      return err ? { error: err } : { data: b };
    },
  },
  {
    path: '/api/wealth/news', key: 'items', rateKey: 'wn', rateLimit: 40,
    list: store.listNews, create: store.createNewsItem, remove: store.deleteNewsItem,
    parse: (b) => {
      const sym = sanitizeSym(b?.sym);
      if (!sym || typeof b?.title !== 'string' || !b.title.trim()) return { error: 'Symbol and headline required' };
      if (b.url != null && typeof b.url !== 'string') return { error: 'News link must be a valid https:// URL' };
      const rawUrl = typeof b.url === 'string' ? b.url.trim() : '';
      const safeUrl = rawUrl ? parseHttpsUrl(rawUrl) : '';
      if (rawUrl && !safeUrl) return { error: 'News link must be a valid https:// URL' };
      if (b.highImpact !== undefined && typeof b.highImpact !== 'boolean') {
        return { error: 'highImpact must be a boolean' };
      }
      const sentErr = validateOptionalEnum(b.sentiment, VALID_SENTIMENTS, 'sentiment must be bullish, neutral, or bearish');
      if (sentErr) return { error: sentErr };
      const pubRes = parseOptionalIsoDate(b.publishedAt, 'Published date');
      if (pubRes.error) return { error: pubRes.error };
      return { data: { ...b, sym, url: safeUrl } };
    },
  },
  {
    path: '/api/wealth/deals', key: 'deals', rateKey: 'wd', rateLimit: 40,
    list: store.listInsiderDeals, create: store.createInsiderDeal, remove: store.deleteInsiderDeal,
    parse: (b) => {
      const sym = sanitizeSym(b?.sym);
      if (!sym) return { error: 'Symbol required' };
      if (b?.dealType !== undefined && b?.dealType !== null && b?.dealType !== '') {
        if (typeof b.dealType !== 'string' || !['promoter_buy', 'promoter_sell', 'bulk', 'block', 'pledge'].includes(b.dealType)) {
          return { error: 'Invalid dealType' };
        }
      }
      if (isNonEmptyInput(b.valueInr)) {
        const dv = optNum(b.valueInr);
        if (dv == null || dv < 0 || dv > 1e14) return { error: 'Deal value must be between 0 and 1e14' };
      }
      if (isNonEmptyInput(b.qty)) {
        const dq = optNum(b.qty);
        if (dq == null || dq < 0 || dq > 1e12) return { error: 'Deal quantity must be between 0 and 1e12' };
      }
      if (isNonEmptyInput(b.price)) {
        const dp = optNum(b.price);
        if (dp == null || dp < 0 || dp > 1e8) return { error: 'Deal price must be between 0 and 1e8' };
      }
      const dealDateRes = parseOptionalIsoDate(b.dealDate, 'Deal date');
      if (dealDateRes.error) return { error: dealDateRes.error };
      const isPledge = b.dealType === 'pledge';
      let cleanPledge = null;
      if (isPledge && isNonEmptyInput(b.pledgePct)) {
        const p = optNum(b.pledgePct);
        if (p == null || p < 0 || p > 100) {
          return { error: 'Pledge percentage must be between 0 and 100' };
        }
        cleanPledge = p;
      }
      return { data: { ...b, sym, pledgePct: isPledge ? cleanPledge : null } };
    },
  },
  {
    path: '/api/wealth/shares', key: 'shares', rateKey: 'wsh', rateLimit: 15, idParam: 'token',
    list: store.listSharedSnapshots, remove: store.deleteSharedSnapshot,
    parse: (b) => {
      const obj = b && typeof b === 'object' ? b : {};
      const ttlErr = validateOptionalNum(obj.ttlDays, 'Share link expiry (days)', { min: 1, max: 90, integer: true });
      return ttlErr ? { error: ttlErr } : { data: obj };
    },
    create: (sub, b) => store.createSharedSnapshot(sub, { title: b.title, payload: buildRedactedSnapshot(sub), ttlDays: b.ttlDays }),
  },
];

export async function handlePublicShareRoute(req, res, url) {
  if (req.method === 'GET' && url.pathname === '/api/share') {
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (!checkRateLimit(`shpub:${getClientIp(req)}`, 30)) {
      return sendJson(res, { ok: false, error: 'Too many requests' }, 429);
    }
    const snap = store.getSharedSnapshotPublic(url.searchParams.get('token') || '');
    if (!snap) return sendJson(res, { ok: false, error: 'Snapshot not found or expired' }, 404);
    return sendJson(res, { ok: true, ...snap });
  }
  return false;
}

export async function handleWealthRoutes(req, res, url, { sub }) {
  const p = url.pathname;
  if (!p.startsWith('/api/wealth/')) return false;
  if (req.method === 'DELETE' && !checkRateLimit(`wdel:${sub}`, 60)) {
    return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
  }

  for (const spec of CRUD_RESOURCES) {
    if (await handleCrud(req, res, url, sub, spec)) return true;
  }

  if (req.method === 'POST' && p === '/api/wealth/sips/toggle') {
    if (!checkRateLimit(`ws:${sub}`, 60)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    const body = await readBody(req, 8 * 1024).catch(() => null);
    const id = isPlainObject(body) && typeof body.id === 'string' ? body.id.trim() : '';
    if (!id) return sendJson(res, { ok: false, error: 'SIP id required' }, 400);
    if (typeof body.active !== 'boolean') {
      return sendJson(res, { ok: false, error: 'active must be a boolean' }, 400);
    }
    store.toggleSip(sub, id, body.active);
    return sendJson(res, { ok: true, sips: store.listSips(sub) });
  }

  if (req.method === 'GET' && p === '/api/wealth/channels') {
    migrateUserChannelSecrets(sub);
    return sendJson(res, { ok: true, channels: store.getNotificationChannels(sub, true) });
  }
  if (req.method === 'PUT' && p === '/api/wealth/channels') {
    if (!checkRateLimit(`wch:${sub}`, 20)) return sendJson(res, { ok: false, error: 'Rate limit exceeded' }, 429);
    const body = await readBody(req, 16 * 1024).catch(() => null);
    if (!isPlainObject(body)) return sendJson(res, { ok: false, error: 'Invalid JSON body' }, 400);
    const STRING_CHANNEL_FIELDS = [
      ['telegramBotToken', 'Telegram bot token'],
      ['telegramChatId', 'Telegram chat ID'],
      ['webhookUrl', 'Webhook URL'],
      ['email', 'Email'],
      ['whatsappProvider', 'WhatsApp provider'],
      ['whatsappPhone', 'WhatsApp phone'],
      ['whatsappPhoneId', 'WhatsApp phone ID'],
      ['whatsappAccountSid', 'WhatsApp account SID'],
      ['whatsappFrom', 'WhatsApp sender number'],
      ['whatsappSecret', 'WhatsApp secret'],
    ];
    for (const [field, label] of STRING_CHANNEL_FIELDS) {
      if (body[field] !== undefined && typeof body[field] !== 'string') {
        return sendJson(res, { ok: false, error: `${label} must be a string` }, 400);
      }
    }
    for (const flag of ['clearWhatsapp', 'clearTelegramToken', 'clearWebhookUrl', 'clearWhatsappSecret']) {
      if (body[flag] !== undefined && typeof body[flag] !== 'boolean') {
        return sendJson(res, { ok: false, error: `${flag} must be a boolean` }, 400);
      }
    }
    const rawToken = typeof body.telegramBotToken === 'string' ? body.telegramBotToken.trim() : '';
    if (rawToken && !TG_TOKEN_RE.test(rawToken)) {
      return sendJson(res, { ok: false, error: 'Invalid Telegram bot token format' }, 400);
    }
    const rawChat = typeof body.telegramChatId === 'string' ? body.telegramChatId.trim() : '';
    if (rawChat && !TG_CHAT_RE.test(rawChat)) {
      return sendJson(res, { ok: false, error: 'Invalid Telegram chat ID (use numeric ID or @username)' }, 400);
    }
    let cleanWh;
    let webhookHost;
    if (body.webhookUrl !== undefined) {
      if (body.webhookUrl.trim()) {
        if (body.webhookUrl.trim().length > 1024) {
          return sendJson(res, { ok: false, error: 'Webhook URL is too long (max 1024 characters)' }, 400);
        }
        cleanWh = await validatePublicHttpsUrl(body.webhookUrl);
        if (!cleanWh || cleanWh.length > 1024) {
          return sendJson(res, { ok: false, error: 'Webhook URL must be a public https:// host on port 443' }, 400);
        }
        try { webhookHost = new URL(cleanWh).origin; } catch { webhookHost = ''; }
      }
    }
    const rawEmail = typeof body.email === 'string' ? body.email.trim().slice(0, 120) : undefined;
    let waFields = {};
    const clearWhatsapp = body.clearWhatsapp === true;
    migrateUserChannelSecrets(sub, store.getNotificationChannels(sub, false));
    const existingCh = store.getNotificationChannels(sub, false);
    const rawWaProvider = typeof body.whatsappProvider === 'string' ? body.whatsappProvider.trim().toLowerCase() : '';
    const hasWaPatch = !clearWhatsapp && (
      Boolean(rawWaProvider) ||
      Boolean(typeof body.whatsappPhone === 'string' && body.whatsappPhone.trim()) ||
      Boolean(typeof body.whatsappPhoneId === 'string' && body.whatsappPhoneId.trim()) ||
      Boolean(typeof body.whatsappAccountSid === 'string' && body.whatsappAccountSid.trim()) ||
      Boolean(typeof body.whatsappFrom === 'string' && body.whatsappFrom.trim()) ||
      Boolean(typeof body.whatsappSecret === 'string' && body.whatsappSecret.trim())
    );
    if (hasWaPatch) {
      const existing = existingCh;
      const nextProv = rawWaProvider || existing.whatsappProvider;
      if (!nextProv) {
        return sendJson(res, { ok: false, error: 'Select a WhatsApp provider (Meta or Twilio) before saving WhatsApp settings.' }, 400);
      }
      const nextSecret = typeof body.whatsappSecret === 'string' && body.whatsappSecret.trim()
        ? body.whatsappSecret.trim()
        : '';
      const providerChanged = Boolean(existing.whatsappProvider && existing.whatsappProvider !== nextProv);
      const hasSavedSecret = Boolean(existing.whatsappSecret) && !providerChanged;
      const waValid = validateWhatsappConfig({
        provider: nextProv,
        phone: body.whatsappPhone !== undefined ? body.whatsappPhone : existing.whatsappPhone,
        phoneId: body.whatsappPhoneId !== undefined ? body.whatsappPhoneId : existing.whatsappPhoneId,
        accountSid: body.whatsappAccountSid !== undefined ? body.whatsappAccountSid : existing.whatsappAccountSid,
        fromPhone: body.whatsappFrom !== undefined ? body.whatsappFrom : existing.whatsappFrom,
        secret: nextSecret,
        requireSecret: !hasSavedSecret,
      });
      if (waValid.error) {
        return sendJson(res, { ok: false, error: waValid.error }, 400);
      }
      waFields = {
        whatsappProvider: waValid.provider,
        whatsappPhone: waValid.phone,
        whatsappPhoneId: waValid.phoneId,
        whatsappAccountSid: waValid.accountSid,
        whatsappFrom: waValid.fromPhone,
        whatsappSecret: waValid.secret
          ? encryptChannelSecret(waValid.secret, `${sub}:whatsappSecret`)
          : upgradeChannelSecretIfLegacy(existing.whatsappSecret, `${sub}:whatsappSecret`),
      };
    }
    const payload = {
      telegramBotToken: rawToken
        ? encryptChannelSecret(rawToken, `${sub}:telegramBotToken`)
        : (!body.clearTelegramToken ? upgradeChannelSecretIfLegacy(existingCh.telegramBotToken, `${sub}:telegramBotToken`) : undefined),
      clearTelegramToken: body.clearTelegramToken === true,
      telegramChatId: body.telegramChatId !== undefined ? rawChat : undefined,
      webhookUrl: cleanWh
        ? encryptChannelSecret(cleanWh, `${sub}:webhookUrl`)
        : (!body.clearWebhookUrl ? upgradeChannelSecretIfLegacy(existingCh.webhookUrl, `${sub}:webhookUrl`) : undefined),
      webhookHost: cleanWh ? webhookHost : (!body.clearWebhookUrl ? (existingCh.webhookHost || undefined) : undefined),
      clearWebhookUrl: body.clearWebhookUrl === true,
      clearWhatsapp,
      clearWhatsappSecret: body.clearWhatsappSecret === true,
      whatsappSecret: !clearWhatsapp && !body.clearWhatsappSecret
        ? upgradeChannelSecretIfLegacy(existingCh.whatsappSecret, `${sub}:whatsappSecret`)
        : undefined,
      ...waFields,
      email: rawEmail,
    };
    return sendJson(res, { ok: true, channels: store.saveNotificationChannels(sub, payload) });
  }
  if (req.method === 'POST' && p === '/api/wealth/channels/send') {
    if (!checkRateLimit(`wchs_req:${sub}`, 30)) return sendJson(res, { ok: false, error: 'Too many notifications sent. Please wait.' }, 429);
    const body = await readBody(req, 8 * 1024).catch(() => null);
    if (!isPlainObject(body)) return sendJson(res, { ok: false, error: 'Invalid JSON body' }, 400);
    const hasMode = body.mode !== undefined && body.mode !== null && body.mode !== '';
    if (hasMode && (typeof body.mode !== 'string' || !['test', 'brief', 'global_cues'].includes(body.mode))) {
      return sendJson(res, { ok: false, error: 'mode must be one of test, brief, global_cues' }, 400);
    }
    const mode = hasMode ? body.mode : 'test';
    const hasChannel = body.channel !== undefined && body.channel !== null && body.channel !== '';
    if (hasChannel && (typeof body.channel !== 'string' || !['whatsapp', 'telegram', 'webhook'].includes(body.channel))) {
      return sendJson(res, { ok: false, error: 'channel must be one of whatsapp, telegram, webhook' }, 400);
    }
    const onlyChannel = hasChannel ? body.channel : '';
    const results = await deliverChannels(sub, mode, { onlyChannel });
    if (!results.length) {
      return sendJson(
        res,
        { ok: false, error: onlyChannel === 'whatsapp' ? 'Configure WhatsApp alerts first.' : 'Configure WhatsApp, Telegram, or an HTTPS webhook first.' },
        400
      );
    }
    if (results.some((r) => /rate limit exceeded/i.test(r))) {
      return sendJson(res, { ok: false, error: 'Too many notifications sent. Please wait.' }, 429);
    }
    const sentOk = results.some((r) => /:\s*sent$/i.test(r));
    return sendJson(
      res,
      { ok: sentOk, results, ...(sentOk ? {} : { error: results.join(' · ') || 'Notification delivery failed' }) },
      sentOk ? 200 : 502
    );
  }

  if (req.method === 'POST' && p === '/api/wealth/import-tradebook') {
    if (!checkRateLimit(`wtb:${sub}`, 10)) {
      return sendJson(res, { ok: false, error: 'Too many tradebook imports. Please wait a minute.' }, 429);
    }
    const body = await readBody(req, 2 * 1024 * 1024 + 32 * 1024).catch(() => null);
    if (!isPlainObject(body) || typeof body.csvText !== 'string' || !body.csvText.trim()) {
      return sendJson(res, { ok: false, error: 'CSV content (csvText) is required.' }, 400);
    }
    for (const flag of ['importClosed', 'importOpenLots', 'importCashflows', 'dryRun']) {
      if (body[flag] !== undefined && typeof body[flag] !== 'boolean') {
        return sendJson(res, { ok: false, error: `${flag} must be a boolean` }, 400);
      }
    }
    const defMkt = parseOptionalMarket(body.defaultMarket, 'defaultMarket');
    if (defMkt.error) return sendJson(res, { ok: false, error: defMkt.error }, 400);
    const result = importTradebookToDb(sub, body.csvText, {
      importClosed: body.importClosed !== false,
      importOpenLots: body.importOpenLots !== false,
      importCashflows: body.importCashflows === true,
      defaultMarket: defMkt.value === 'US' ? 'US' : 'IN',
      dryRun: body.dryRun === true,
    });
    if (result?.error) return sendJson(res, { ok: false, error: result.error }, result.status || 400);
    return sendJson(res, result);
  }

  return false;
}
