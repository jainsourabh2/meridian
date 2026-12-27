import { postPinnedHttpsForm, postPinnedHttpsJson, resolvePublicHttpsTarget } from './http.mjs';

export const WHATSAPP_PROVIDERS = new Set(['meta', 'twilio']);
const ALLOWED_WHATSAPP_HOSTS = new Set([
  'graph.facebook.com',
  'api.twilio.com',
]);

const E164_RE = /^\+[1-9]\d{7,14}$/;
const META_PHONE_ID_RE = /^\d{6,25}$/;
const META_TOKEN_RE = /^[A-Za-z0-9._~+/=-]{20,512}$/;
const TWILIO_SID_RE = /^AC[a-fA-F0-9]{32}$/;
const TWILIO_TOKEN_RE = /^[A-Za-z0-9]{20,80}$/;

export function normalizeE164Phone(raw) {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().replace(/[\s().-]+/g, '');
  if (!cleaned) return '';
  const withPlus = cleaned.startsWith('+') ? cleaned : (cleaned.startsWith('00') ? `+${cleaned.slice(2)}` : `+${cleaned}`);
  return E164_RE.test(withPlus) ? withPlus : '';
}

export function validateWhatsappConfig({
  provider = '',
  phone = '',
  phoneId = '',
  accountSid = '',
  fromPhone = '',
  secret = '',
  requireSecret = true,
} = {}) {
  const prov = (typeof provider === 'string' ? provider : '').trim().toLowerCase();
  if (!WHATSAPP_PROVIDERS.has(prov)) {
    return { error: 'WhatsApp provider must be meta or twilio' };
  }
  const cleanPhone = normalizeE164Phone(phone);
  if (!cleanPhone) {
    return { error: 'Enter a valid recipient WhatsApp number in international format (e.g. +919876543210)' };
  }
  const cleanSecret = typeof secret === 'string' ? secret.trim() : '';

  if (prov === 'meta') {
    const cleanId = (typeof phoneId === 'string' ? phoneId : '').trim();
    if (!META_PHONE_ID_RE.test(cleanId)) {
      return { error: 'Meta WhatsApp Phone Number ID must be 6–25 digits' };
    }
    if (requireSecret && !META_TOKEN_RE.test(cleanSecret)) {
      return { error: 'Invalid Meta WhatsApp access token format' };
    }
    if (cleanSecret && !META_TOKEN_RE.test(cleanSecret)) {
      return { error: 'Invalid Meta WhatsApp access token format' };
    }
    return { provider: prov, phone: cleanPhone, phoneId: cleanId, accountSid: '', fromPhone: '', secret: cleanSecret };
  }

  // twilio
  const cleanSid = (typeof accountSid === 'string' ? accountSid : '').trim();
  const cleanFrom = normalizeE164Phone(fromPhone);
  if (!TWILIO_SID_RE.test(cleanSid)) {
    return { error: 'Twilio Account SID must start with AC followed by 32 hex chars' };
  }
  if (!cleanFrom) {
    return { error: 'Enter a valid Twilio WhatsApp sender number (e.g. +14155238886)' };
  }
  if (requireSecret && !TWILIO_TOKEN_RE.test(cleanSecret)) {
    return { error: 'Invalid Twilio Auth Token format' };
  }
  if (cleanSecret && !TWILIO_TOKEN_RE.test(cleanSecret)) {
    return { error: 'Invalid Twilio Auth Token format' };
  }
  return { provider: prov, phone: cleanPhone, phoneId: '', accountSid: cleanSid, fromPhone: cleanFrom, secret: cleanSecret };
}

/**
 * Deliver a WhatsApp text message via SSRF-safe pinned HTTPS to Meta Cloud API
 * or Twilio WhatsApp API.
 */
export async function deliverWhatsappMessage(cfg, rawText, timeoutMs = 5_000) {
  const text = String(rawText || '').trim().slice(0, 3500);
  if (!text) return { ok: false, label: 'WhatsApp: empty message' };
  const valid = validateWhatsappConfig({
    provider: cfg?.whatsappProvider,
    phone: cfg?.whatsappPhone,
    phoneId: cfg?.whatsappPhoneId,
    accountSid: cfg?.whatsappAccountSid,
    fromPhone: cfg?.whatsappFrom,
    secret: cfg?.whatsappSecret,
    requireSecret: true,
  });
  if (valid.error) {
    return { ok: false, label: `WhatsApp: ${valid.error}` };
  }

  try {
    if (valid.provider === 'meta') {
      const url = `https://graph.facebook.com/v21.0/${valid.phoneId}/messages`;
      const target = await resolvePublicHttpsTarget(url);
      if (!target || !ALLOWED_WHATSAPP_HOSTS.has(target.hostname)) {
        return { ok: false, label: 'WhatsApp (Meta): host verification failed' };
      }
      const r = await postPinnedHttpsJson(
        target,
        {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: valid.phone.replace(/^\+/, ''),
          type: 'text',
          text: { preview_url: false, body: text },
        },
        timeoutMs,
        { Authorization: `Bearer ${valid.secret}` }
      );
      return { ok: r.ok, label: r.ok ? 'WhatsApp (Meta): sent' : `WhatsApp (Meta): HTTP ${r.status}` };
    }

    // Twilio WhatsApp API
    const url = `https://api.twilio.com/2010-04-01/Accounts/${valid.accountSid}/Messages.json`;
    const target = await resolvePublicHttpsTarget(url);
    if (!target || !ALLOWED_WHATSAPP_HOSTS.has(target.hostname)) {
      return { ok: false, label: 'WhatsApp (Twilio): host verification failed' };
    }
    const authB64 = Buffer.from(`${valid.accountSid}:${valid.secret}`, 'utf8').toString('base64');
    const r = await postPinnedHttpsForm(
      target,
      {
        From: `whatsapp:${valid.fromPhone}`,
        To: `whatsapp:${valid.phone}`,
        Body: text.slice(0, 1580),
      },
      timeoutMs,
      { Authorization: `Basic ${authB64}` }
    );
    return { ok: r.ok, label: r.ok ? 'WhatsApp (Twilio): sent' : `WhatsApp (Twilio): HTTP ${r.status}` };
  } catch {
    return { ok: false, label: `WhatsApp (${valid.provider}): delivery failed` };
  }
}
