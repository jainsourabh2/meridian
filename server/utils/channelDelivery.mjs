import crypto from 'node:crypto';
import * as store from '../../db.mjs';
import { optNum } from '../../src/utils/safePrimitives.js';
import { computeIndiaOpeningImpact, PREOPEN_UPDATE_HHMM } from '../../src/utils/globalCuesModel.js';
import { buildMorningGlobalCuesAlertText } from '../../src/utils/globalCuesAlertText.js';
import { CHANNEL_ENCRYPTION_KEY, resolveFxRate, SESSION_SECRET } from '../config.mjs';
import { checkRateLimit } from '../security.mjs';
import { postPinnedHttpsJson, resolvePublicHttpsTarget } from './http.mjs';
import { deliverWhatsappMessage } from './whatsappDelivery.mjs';

export const TG_TOKEN_RE = /^\d{5,15}:[A-Za-z0-9_-]{20,80}$/;
export const TG_CHAT_RE = /^-?\d{4,20}$|^@[A-Za-z0-9_]{5,32}$/;

const CHANNEL_KEY_V2 = Buffer.from(
  crypto.hkdfSync(
    'sha256',
    CHANNEL_ENCRYPTION_KEY,
    'meridian:channel-secret:salt:v2',
    'meridian:channel-secret:aes-256-gcm:v2',
    32
  )
);
const LEGACY_CHANNEL_KEY_V2 = Buffer.from(
  crypto.hkdfSync(
    'sha256',
    SESSION_SECRET,
    'meridian:channel-secret:salt:v2',
    'meridian:channel-secret:aes-256-gcm:v2',
    32
  )
);
const LEGACY_CHANNEL_KEY_V1 = crypto.createHash('sha256').update(`meridian-channel-secret:${SESSION_SECRET}`).digest();
const TELEGRAM_ALLOWED_HOST = 'api.telegram.org';
const CHANNEL_HTTP_TIMEOUT_MS = 5_000;

export function encryptChannelSecret(plain, context = '') {
  if (!plain) return '';
  const aad = String(context || '').trim();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', CHANNEL_KEY_V2, iv, { authTagLength: 16 });
  if (aad) cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `enc:v2:${iv.toString('base64url')}:${cipher.getAuthTag().toString('base64url')}:${ct.toString('base64url')}`;
}

function tryDecryptGcm(key, ivB64, tagB64, ctB64, aad = '') {
  try {
    const iv = Buffer.from(ivB64, 'base64url');
    const tag = Buffer.from(tagB64, 'base64url');
    const ct = Buffer.from(ctB64, 'base64url');
    if (iv.length !== 12 || tag.length !== 16) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
    if (aad) decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

function decryptChannelSecretWithMeta(stored, context = '') {
  if (!stored || typeof stored !== 'string') return { value: '', needsUpgrade: false };
  const aad = String(context || '').trim();
  if (stored.startsWith('enc:v2:')) {
    const parts = stored.split(':');
    if (parts.length !== 5) return { value: '', needsUpgrade: false };
    const primary = tryDecryptGcm(CHANNEL_KEY_V2, parts[2], parts[3], parts[4], aad);
    if (primary !== null) return { value: primary, needsUpgrade: false };
    if (CHANNEL_ENCRYPTION_KEY !== SESSION_SECRET) {
      const legacyV2 = tryDecryptGcm(LEGACY_CHANNEL_KEY_V2, parts[2], parts[3], parts[4], aad);
      if (legacyV2 !== null) return { value: legacyV2, needsUpgrade: true };
    }
    return { value: '', needsUpgrade: false };
  }
  if (stored.startsWith('enc:v1:')) {
    const parts = stored.split(':');
    if (parts.length !== 5) return { value: '', needsUpgrade: false };
    const legacyV1 = tryDecryptGcm(LEGACY_CHANNEL_KEY_V1, parts[2], parts[3], parts[4], '');
    if (legacyV1 !== null) return { value: legacyV1, needsUpgrade: true };
    return { value: '', needsUpgrade: false };
  }
  if (stored.startsWith('enc:')) return { value: '', needsUpgrade: false };
  return { value: stored, needsUpgrade: true }; // legacy pre-encryption plaintext fallback (auto-upgraded on read/write)
}

export function decryptChannelSecret(stored, context = '') {
  return decryptChannelSecretWithMeta(stored, context).value;
}

export function upgradeChannelSecretIfLegacy(stored, context = '') {
  const { value, needsUpgrade } = decryptChannelSecretWithMeta(stored, context);
  if (!needsUpgrade || !value) return undefined;
  return encryptChannelSecret(value, context);
}

export function migrateUserChannelSecrets(sub, cfg = null) {
  if (!sub) return false;
  const cur = cfg || store.getNotificationChannels(sub, false);
  const patch = {};
  const nextTg = upgradeChannelSecretIfLegacy(cur.telegramBotToken, `${sub}:telegramBotToken`);
  if (nextTg) patch.telegramBotToken = nextTg;
  const whDec = decryptChannelSecretWithMeta(cur.webhookUrl, `${sub}:webhookUrl`);
  if (whDec.needsUpgrade && whDec.value) {
    patch.webhookUrl = encryptChannelSecret(whDec.value, `${sub}:webhookUrl`);
    if (cur.webhookHost) {
      patch.webhookHost = cur.webhookHost;
    } else {
      try { patch.webhookHost = new URL(whDec.value).origin; } catch {}
    }
  }
  const nextWa = upgradeChannelSecretIfLegacy(cur.whatsappSecret, `${sub}:whatsappSecret`);
  if (nextWa) patch.whatsappSecret = nextWa;
  if (!Object.keys(patch).length) return false;
  try {
    store.saveNotificationChannels(sub, patch);
    return true;
  } catch {
    return false;
  }
}

/**
 * Assemble personalized India pre-open Global Cues impact and alert message text for a user.
 */
export function buildUserGlobalCuesAlert(sub, snap = null, { port = null, fallbackDay = '' } = {}) {
  const holdings = port?.holdings || store.getHoldingLightRows(sub);
  const fxSource = port || store.getPortfolioMeta(sub);
  const snapshot = snap || store.getLatestGlobalMarketSnapshot();
  const impact = computeIndiaOpeningImpact(snapshot?.quotes || {}, {
    portfolioHoldings: holdings,
    updatedAt: snapshot?.fetchedAt || null,
    triggerSource: snapshot?.triggerSource || 'none',
  });
  const text = buildMorningGlobalCuesAlertText(impact, {
    day: snapshot?.day || fallbackDay || store.getIstDay(),
    slot: snapshot?.slot || PREOPEN_UPDATE_HHMM,
    fxRate: resolveFxRate(fxSource),
  });
  return { impact, text, snapshot };
}

export async function deliverNotificationText(
  sub,
  mode,
  customText,
  { skipRateCheck = false, isScheduledTick = false, onlyChannel = '' } = {}
) {
  const cfg = store.getNotificationChannels(sub, false);
  const text = String(customText || '').trim().slice(0, 3500);
  if (!text) return [];
  const tgDec = decryptChannelSecretWithMeta(cfg.telegramBotToken, `${sub}:telegramBotToken`);
  const whDec = decryptChannelSecretWithMeta(cfg.webhookUrl, `${sub}:webhookUrl`);
  const waDec = decryptChannelSecretWithMeta(cfg.whatsappSecret, `${sub}:whatsappSecret`);
  const tgToken = tgDec.value;
  const webhookUrl = whDec.value;
  const waSecret = waDec.value;

  const upgradePatch = {};
  if (tgDec.needsUpgrade && tgToken) upgradePatch.telegramBotToken = encryptChannelSecret(tgToken, `${sub}:telegramBotToken`);
  if (whDec.needsUpgrade && webhookUrl) {
    upgradePatch.webhookUrl = encryptChannelSecret(webhookUrl, `${sub}:webhookUrl`);
    if (cfg.webhookHost) {
      upgradePatch.webhookHost = cfg.webhookHost;
    } else {
      try { upgradePatch.webhookHost = new URL(webhookUrl).origin; } catch {}
    }
  }
  if (waDec.needsUpgrade && waSecret) upgradePatch.whatsappSecret = encryptChannelSecret(waSecret, `${sub}:whatsappSecret`);
  if (Object.keys(upgradePatch).length > 0) {
    try { store.saveNotificationChannels(sub, upgradePatch); } catch {}
  }

  const allowTg = !onlyChannel || onlyChannel === 'telegram';
  const allowWh = !onlyChannel || onlyChannel === 'webhook';
  const allowWa = !onlyChannel || onlyChannel === 'whatsapp';
  const hasTg = allowTg && Boolean(tgToken && cfg.telegramChatId);
  const hasWh = allowWh && Boolean(webhookUrl);
  const hasWa = allowWa && Boolean(cfg.whatsappProvider && cfg.whatsappPhone && waSecret);
  if (!hasTg && !hasWh && !hasWa) return [];
  const bypassRate = Boolean(isScheduledTick || skipRateCheck);
  if (!bypassRate && !checkRateLimit(`wchs:${sub}`, 6)) {
    return ['Rate limit exceeded (max 6 outbound notifications per minute)'];
  }

  const tasks = [];
  if (hasTg) {
    tasks.push(async () => {
      if (!TG_TOKEN_RE.test(tgToken) || !TG_CHAT_RE.test(cfg.telegramChatId)) {
        return 'Telegram: invalid bot token or chat ID format';
      }
      const tgTarget = await resolvePublicHttpsTarget(`https://${TELEGRAM_ALLOWED_HOST}/bot${tgToken}/sendMessage`);
      if (!tgTarget || tgTarget.hostname !== TELEGRAM_ALLOWED_HOST) {
        return 'Telegram: host resolution failed';
      }
      try {
        const r = await postPinnedHttpsJson(
          tgTarget,
          { chat_id: cfg.telegramChatId, text },
          CHANNEL_HTTP_TIMEOUT_MS
        );
        return r.ok ? 'Telegram: sent' : `Telegram: HTTP ${r.status}`;
      } catch {
        return 'Telegram: delivery failed';
      }
    });
  }
  if (hasWa) {
    tasks.push(async () => {
      const waRes = await deliverWhatsappMessage(
        {
          whatsappProvider: cfg.whatsappProvider,
          whatsappPhone: cfg.whatsappPhone,
          whatsappPhoneId: cfg.whatsappPhoneId,
          whatsappAccountSid: cfg.whatsappAccountSid,
          whatsappFrom: cfg.whatsappFrom,
          whatsappSecret: waSecret,
        },
        text,
        CHANNEL_HTTP_TIMEOUT_MS
      );
      return waRes.label;
    });
  }
  if (hasWh) {
    tasks.push(async () => {
      const target = await resolvePublicHttpsTarget(webhookUrl);
      if (!target) {
        return 'Webhook: rejected (must resolve to a public HTTPS host)';
      }
      try {
        const r = await postPinnedHttpsJson(
          target,
          { source: 'meridian', mode, text, sentAt: new Date().toISOString() },
          CHANNEL_HTTP_TIMEOUT_MS
        );
        return r.ok ? 'Webhook: sent' : `Webhook: HTTP ${r.status}`;
      } catch {
        return 'Webhook: delivery failed (redirects are blocked)';
      }
    });
  }

  const settled = await Promise.allSettled(tasks.map((fn) => fn()));
  return settled.map((s) => (s.status === 'fulfilled' ? s.value : 'Channel: delivery failed'));
}

export async function deliverChannels(sub, mode, opts = {}) {
  let text = 'Meridian test alert: your external notification channel is connected.';
  if (mode === 'global_cues') {
    text = buildUserGlobalCuesAlert(sub).text;
  } else if (mode === 'brief') {
    const port = store.getPortfolio(sub);
    const s = port?.summary || {};
    const fmt = (n) => {
      const safe = optNum(n) ?? 0;
      const r = Number(safe.toFixed(2)) || 0;
      return `${r >= 0 ? '+' : ''}${r.toFixed(2)}%`;
    };
    text = `Meridian Daily Brief (${port?.asOf || 'Today'})\nHoldings: ${s.count || 0} (${s.winnersCount || 0} up / ${s.losersCount || 0} down)\nDay move: ${fmt(s.dayPct)}\nOverall P&L: ${fmt(s.pnlPct)}`;
  }
  const scheduled = Boolean(opts?.isScheduledTick);
  return deliverNotificationText(sub, mode, text, {
    onlyChannel: opts?.onlyChannel || '',
    isScheduledTick: scheduled,
    skipRateCheck: scheduled,
  });
}
