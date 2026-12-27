import { resolvePublicHttpsTarget } from './http.mjs';

export const YAHOO_HOSTS = Object.freeze(['query1.finance.yahoo.com', 'query2.finance.yahoo.com']);
export const ALLOWED_YAHOO_HOSTS = new Set(YAHOO_HOSTS);

/**
 * Resolve and DNS-pin Yahoo Finance chart hosts through SSRF-safe public IP validation.
 */
export async function resolveYahooHostTargets() {
  const targets = [];
  for (const host of YAHOO_HOSTS) {
    const t = await resolvePublicHttpsTarget(`https://${host}/`);
    if (t && ALLOWED_YAHOO_HOSTS.has(t.hostname)) targets.push(t);
  }
  return targets;
}
