import { getIstDay } from '../db/connection.mjs';
import { AGY_CSRF_TOKEN, AGY_LS_ADDRESS, AGY_PROJECT_ID, ROOT, isUsExchange } from './config.mjs';
import {
  UNTRUSTED_DATA_GUARD,
  fetchWithTimeout,
  makeTempJsonPath,
  sanitizeEmailLabel,
  sanitizeExch,
  sanitizeSub,
  sanitizeSym,
} from './security.mjs';

const isBridgeConfigured = () => Boolean(AGY_LS_ADDRESS && AGY_CSRF_TOKEN);

const trackTemp = (tempFiles, p, created) => {
  if (created && Array.isArray(tempFiles) && p) tempFiles.push(p);
  return p;
};

function buildWatchlistPrompt(symbols, userSub, { allocateTemp = isBridgeConfigured(), tempFiles = null } = {}) {
  const safeSub = sanitizeSub(userSub);
  if (!safeSub) throw new Error('Invalid userSub');
  const capped = (Array.isArray(symbols) ? symbols : []).slice(0, 50);
  const parsedSyms = capped
    .map((s) => {
      const rawSym = sanitizeSym(s?.sym);
      const isUs = /\.US$/i.test(rawSym) || String(s?.market || '').toUpperCase() === 'US' || isUsExchange(s?.exch);
      const exch = isUs
        ? (isUsExchange(s?.exch) ? sanitizeExch(s?.exch, 'NASDAQ') : 'NASDAQ')
        : sanitizeExch(s?.exch, 'NSE');
      const sym = rawSym.replace(/\.(?:US|IN|NS|BO)$/i, '');
      return { sym, exch, market: isUs ? 'US' : 'IN' };
    })
    .filter((s) => s.sym);
  const inSyms = parsedSyms.filter((s) => s.market === 'IN');
  const usSyms = parsedSyms.filter((s) => s.market === 'US');
  const list = parsedSyms.map((s) => `${s.exch}:${s.sym}`).join(', ');
  const today = getIstDay();
  const yearAgo = getIstDay(new Date(Date.now() - 366 * 86400000));
  const metaTmp = trackTemp(tempFiles, makeTempJsonPath('meridian-wl-meta', { create: allocateTemp }), allocateTemp);
  const fundTmp = trackTemp(tempFiles, makeTempJsonPath('meridian-wl-fund', { create: allocateTemp }), allocateTemp);
  const candlesTmp = trackTemp(tempFiles, makeTempJsonPath('meridian-wl-candles', { create: allocateTemp }), allocateTemp);
  const cleanupSuffix = parsedSyms.length <= 1 ? `; rm -f "${metaTmp}" "${fundTmp}" "${candlesTmp}"` : '';
  const fetchSteps = [];
  if (inSyms.length) {
    fetchSteps.push(
      `- For Indian stocks (${inSyms.map((s) => `${s.exch}:${s.sym}`).join(', ')}):`,
      `  a) Priority 1 (Zerodha Kite MCP): call "kite" MCP "market" (mode="search", search_mode="get_by_id", id="<EXCH>:<SYM>", include_live_quote=true) for instrument_token, name, last_price, and ohlc.close, then "market" (mode="historical", instrument_token=<token>, interval="day", from_date="${yearAgo}", to_date="${today}") for 1Y daily OHLCV -> write to "${candlesTmp}" (mode 0600) and pass --tech-source kite.`,
      `  b) Priority 2 (INDmoney MCP fallback if Kite is unavailable or misses a symbol): call "indmoney" MCP \`lookup_ind_keys\` -> \`get_indian_stocks_details\` (live quote & market cap) and \`get_indian_stocks_ohlc\` (interval="1day", lookback="1y") -> write to "${candlesTmp}" (mode 0600) and pass --tech-source indmoney.`,
      `  c) Fundamentals (not exposed by Kite/INDmoney APIs beyond market cap): use search_web for current Screener.in / latest FY26-FY27 fundamentals (P/E, P/B, ROE, ROCE, Debt-to-Equity, Dividend Yield, OPM, Promoter Holding, Revenue Growth, PAT Growth, Market Cap, summary, bull, bear) and write JSON to "${fundTmp}" (mode 0600).`,
    );
  }
  if (usSyms.length) {
    fetchSteps.push(
      `- For US stocks (${usSyms.map((s) => `${s.exch}:${s.sym}`).join(', ')}):`,
      `  a) Use the "indmoney" MCP server tools \`get_us_stocks_details\` and \`get_us_stocks_ohlc\` (1-year daily OHLCV, ${yearAgo} to ${today}) to get name, USD prices, and daily candles. Write the OHLCV JSON to "${candlesTmp}" (mode 0600).`,
      `  b) Use \`get_us_stocks_details\` / search_web for latest SEC / Yahoo TTM fundamentals (P/E, P/B, ROE, Debt-to-Equity, Dividend Yield, OPM, Revenue Growth, PAT Growth, Market Cap, summary, bull, bear) and write JSON to "${fundTmp}" (mode 0600).`,
    );
  }
  return [
    `Fetch full fundamental and technical data for these Meridian watchlist stocks: ${list}.`,
    '',
    'For each stock:',
    ...fetchSteps,
    `4. Write the stock metadata JSON { "sym": "<SYM>", "market": "<IN|US>", "exch": "<EXCH>", "token": <TOKEN_OR_0>, "name": "<NAME>", "sector": "<SECTOR>", "tier": "<A|B|C|D>", "ltp": <LTP>, "prevClose": <PREV_CLOSE> } to "${metaTmp}" (mode 0600). Never pass untrusted company names, sectors, or JSON inline as shell arguments.`,
    `5. Run:`,
    `   python3 "${ROOT}/save_watchlist_item.py" --user-sub "${safeSub}" --candles-file "${candlesTmp}" --meta-file "${metaTmp}" --fund-json "@${fundTmp}"${cleanupSuffix}`,
    ...(parsedSyms.length > 1
      ? [
          '6. After all stocks finish (even if any command fails), unconditionally delete the temporary files:',
          `   rm -f "${metaTmp}" "${fundTmp}" "${candlesTmp}"`,
        ]
      : []),
    '',
    UNTRUSTED_DATA_GUARD,
    'Do not edit any other files or place any orders. Reply briefly once all requested stocks are saved.',
  ].join('\n');
}

function buildZerodhaSyncPrompt(userSub, userEmail, { allocateTemp = isBridgeConfigured(), tempFiles = null } = {}) {
  const safeSub = sanitizeSub(userSub);
  if (!safeSub) throw new Error('Invalid userSub');
  const safeEmail = sanitizeEmailLabel(userEmail) || 'current account';
  const metaTmp = trackTemp(tempFiles, makeTempJsonPath('meridian-zerodha-meta', { create: allocateTemp }), allocateTemp);
  const holdingsTmp = trackTemp(tempFiles, makeTempJsonPath('meridian-zerodha-holdings', { create: allocateTemp }), allocateTemp);
  return [
    `Sync the Zerodha Kite portfolio into Meridian for user ${safeEmail}.`,
    '',
    'Steps:',
    '1. Check the "kite" MCP server session by calling `session` with `mode="profile"` (or `mode="login"` if not connected).',
    `   - If Zerodha requires login and returns a login URL, write { "login_url": "<LOGIN_URL>" } to "${metaTmp}" (mode 0600; never interpolate the URL into the shell command), then run:`,
    `     python3 "${ROOT}/sync_user_portfolio.py" --user-sub "${safeSub}" --status needs_login --meta-file "${metaTmp}"; rm -f "${metaTmp}" "${holdingsTmp}"`,
    '     and stop with a short note so the user can sign in from the Meridian UI and click retry.',
    '2. Once authenticated, fetch equity holdings using `kite` MCP `portfolio` (`mode="holdings"`) and available cash using `portfolio` (`mode="margins"`).',
    `3. Write the raw holdings JSON array to "${holdingsTmp}" and write { "user_id": "<KITE_USER_ID>", "user_name": "<KITE_USER_NAME>", "cash": <AVAILABLE_CASH_NUM> } to "${metaTmp}" (both mode 0600; never pass untrusted profile strings or numeric values inline on the command line), then run:`,
    `   python3 "${ROOT}/sync_user_portfolio.py" --user-sub "${safeSub}" --status ready --holdings-file "${holdingsTmp}" --meta-file "${metaTmp}"; rm -f "${metaTmp}" "${holdingsTmp}"`,
    `4. If any error occurs, write { "error": "<SHORT_REASON>" } to "${metaTmp}" (mode 0600) and record it with:`,
    `   python3 "${ROOT}/sync_user_portfolio.py" --user-sub "${safeSub}" --status error --meta-file "${metaTmp}"; rm -f "${metaTmp}" "${holdingsTmp}"`,
    '',
    UNTRUSTED_DATA_GUARD,
    'Do not place any orders, do not modify any other user accounts, and reply briefly once complete.',
  ].join('\n');
}

function buildIndmoneySyncPrompt(userSub, userEmail, { allocateTemp = isBridgeConfigured(), tempFiles = null } = {}) {
  const safeSub = sanitizeSub(userSub);
  if (!safeSub) throw new Error('Invalid userSub');
  const safeEmail = sanitizeEmailLabel(userEmail) || 'current account';
  const metaTmp = trackTemp(tempFiles, makeTempJsonPath('meridian-indmoney-meta', { create: allocateTemp }), allocateTemp);
  const holdingsTmp = trackTemp(tempFiles, makeTempJsonPath('meridian-indmoney-holdings', { create: allocateTemp }), allocateTemp);
  return [
    `Sync both Indian equity/ETF holdings AND US stock/ETF holdings from INDmoney into Meridian for user ${safeEmail}.`,
    '',
    'Steps:',
    '1. Use the "indmoney" MCP server (https://mcp.indmoney.com/mcp) — check `networth_holdings` and `networth_snapshot` (read their tool schemas first).',
    `   - If INDmoney MCP is not connected or returns a login URL, write { "login_url": "<LOGIN_URL>" } to "${metaTmp}" (mode 0600; never pass untrusted URLs inline), then run:`,
    `     python3 "${ROOT}/sync_user_portfolio.py" --user-sub "${safeSub}" --broker indmoney --status needs_login --meta-file "${metaTmp}"; rm -f "${metaTmp}" "${holdingsTmp}"`,
    '     and stop so the user can sign in and click retry.',
    `   - If unauthenticated with no login URL, write { "error": "Please connect and sign in to the INDmoney MCP server in Antigravity MCP settings (mcp.indmoney.com/mcp), then click Retry." } to "${metaTmp}" (mode 0600), then run:`,
    `     python3 "${ROOT}/sync_user_portfolio.py" --user-sub "${safeSub}" --broker indmoney --status error --meta-file "${metaTmp}"; rm -f "${metaTmp}" "${holdingsTmp}"`,
    '     and stop.',
    '2. Extract:',
    '   - All **Indian stocks & ETFs** (NSE/BSE, positive quantity).',
    '   - All **US stocks & ETFs** (NASDAQ/NYSE/US, preserving fractional quantities like 0.425). Note the current USD/INR FX rate from the INDmoney response (or search_web for "USD to INR exchange rate today").',
    '   - Skip mutual funds, FDs, EPF, NPS, gold, and zero-quantity rows.',
    '   - Also read available INDstocks INR cash balance (plus US wallet USD cash converted to INR if exposed, else 0).',
    `3. Write ONE combined JSON array to "${holdingsTmp}" (mode 0600) where each item has:`,
    '   - Indian stock: { "tradingsymbol": "<SYM>", "exchange": "NSE"|"BSE", "market": "IN", "currency": "INR", "name": "<company>", "isin": "<isin>", "quantity": <num>, "average_price": <inr>, "last_price": <inr>, "close_price": <inr>, "sector": "<sector if known>" }',
    '   - US stock (pass USD prices — sync script converts to INR): { "tradingsymbol": "<TICKER e.g. AAPL>", "exchange": "NASDAQ"|"NYSE"|"US", "market": "US", "currency": "USD", "name": "<company>", "quantity": <fractional num>, "average_price": <usd>, "last_price": <usd>, "close_price": <usd>, "sector": "US Equities" }',
    '   (If INDmoney returns INR-already-converted prices for a US stock, set "currency": "INR", "market": "US", and also include "avg_usd" and "ltp_usd".)',
    `4. Write { "cash": <CASH_INR>, "usd_inr": <USD_INR_RATE> } to "${metaTmp}" (mode 0600; never interpolate externally fetched numeric values inline on the shell command line), then run:`,
    `   python3 "${ROOT}/sync_user_portfolio.py" --user-sub "${safeSub}" --broker indmoney --label "INDmoney" --method mcp --status ready --holdings-file "${holdingsTmp}" --meta-file "${metaTmp}"; rm -f "${metaTmp}" "${holdingsTmp}"`,
    `5. If any other error occurs, write { "error": "<SHORT_REASON>" } to "${metaTmp}" (mode 0600) and record it with:`,
    `   python3 "${ROOT}/sync_user_portfolio.py" --user-sub "${safeSub}" --broker indmoney --status error --meta-file "${metaTmp}"; rm -f "${metaTmp}" "${holdingsTmp}"`,
    '',
    UNTRUSTED_DATA_GUARD,
    'Do not modify any other user accounts. INDmoney MCP is read-only; reply briefly once complete.',
  ].join('\n');
}

function buildGenericBrokerSyncPrompt(meta, userSub, userEmail, { allocateTemp = isBridgeConfigured(), tempFiles = null } = {}) {
  const safeSub = sanitizeSub(userSub);
  if (!safeSub) throw new Error('Invalid userSub');
  const safeEmail = sanitizeEmailLabel(userEmail) || 'current account';
  const metaTmp = trackTemp(tempFiles, makeTempJsonPath(`meridian-${meta.id}-meta`, { create: allocateTemp }), allocateTemp);
  const holdingsTmp = trackTemp(tempFiles, makeTempJsonPath(`meridian-${meta.id}-holdings`, { create: allocateTemp }), allocateTemp);
  const serverRef = meta.mcpUrl ? `"${meta.mcpServer}" (${meta.mcpUrl})` : `"${meta.mcpServer}" (user-configured local MCP server)`;
  const missingMsg = meta.mcpOfficial
    ? `Please connect and sign in to the ${meta.label} MCP server (${meta.mcpUrl}) in Antigravity MCP settings, then click Retry.`
    : `${meta.label} has no official hosted MCP server. Configure a local MCP server named "${meta.mcpServer}" in Antigravity MCP settings (or use CSV upload).`;
  return [
    `Sync ${meta.label} equity and ETF holdings into Meridian for user ${safeEmail}.`,
    '',
    'Steps:',
    `1. Inspect the ${serverRef} MCP server and its available tools (read tool schemas first). Call the holdings / portfolio tool and, if available, the funds / margins tool.`,
    `   - If the MCP server returns a login URL, write { "login_url": "<LOGIN_URL>" } to "${metaTmp}" (mode 0600; never pass untrusted URLs inline), then run:`,
    `     python3 "${ROOT}/sync_user_portfolio.py" --user-sub "${safeSub}" --broker ${meta.id} --label "${meta.label}" --status needs_login --meta-file "${metaTmp}"; rm -f "${metaTmp}" "${holdingsTmp}"`,
    '     and stop so the user can sign in and click retry.',
    `   - If the server is not installed or requires OAuth connection with no login URL, write { "error": ${JSON.stringify(missingMsg)} } to "${metaTmp}" (mode 0600), then run:`,
    `     python3 "${ROOT}/sync_user_portfolio.py" --user-sub "${safeSub}" --broker ${meta.id} --label "${meta.label}" --status error --meta-file "${metaTmp}"; rm -f "${metaTmp}" "${holdingsTmp}"`,
    '     and stop.',
    '2. Extract all equity & ETF holdings with positive quantity (skip mutual funds, F&O positions, FDs, or zero-quantity rows). Read available INR cash/margin balance if available (else 0).',
    `3. Write a JSON array to "${holdingsTmp}" (mode 0600) where each item has: { "tradingsymbol": "<NSE/BSE symbol>", "exchange": "NSE"|"BSE", "market": "IN", "currency": "INR", "name": "<company>", "isin": "<isin if any>", "quantity": <num>, "average_price": <num>, "last_price": <num>, "close_price": <num> }.`,
    `4. Write { "cash": <CASH_INR> } to "${metaTmp}" (mode 0600; never interpolate externally fetched values inline on the command line), then run:`,
    `   python3 "${ROOT}/sync_user_portfolio.py" --user-sub "${safeSub}" --broker ${meta.id} --label "${meta.label}" --method mcp --status ready --holdings-file "${holdingsTmp}" --meta-file "${metaTmp}"; rm -f "${metaTmp}" "${holdingsTmp}"`,
    `5. If any other error occurs, write { "error": "<SHORT_REASON>" } to "${metaTmp}" (mode 0600) and record it with:`,
    `   python3 "${ROOT}/sync_user_portfolio.py" --user-sub "${safeSub}" --broker ${meta.id} --label "${meta.label}" --status error --meta-file "${metaTmp}"; rm -f "${metaTmp}" "${holdingsTmp}"`,
    '',
    UNTRUSTED_DATA_GUARD,
    'Do not place any orders, do not modify any other user accounts, and reply briefly once complete.',
  ].join('\n');
}

function buildBrokerSyncPrompt(meta, userSub, userEmail, opts = {}) {
  if (meta.id === 'zerodha') return buildZerodhaSyncPrompt(userSub, userEmail, opts);
  if (meta.id === 'indmoney') return buildIndmoneySyncPrompt(userSub, userEmail, opts);
  return buildGenericBrokerSyncPrompt(meta, userSub, userEmail, opts);
}

function buildFullRepullPrompt({ brokerMetas, userSub, userEmail, clearCache, clearCorporateActions, watchlistSyms, allocateTemp = isBridgeConfigured(), tempFiles = null }) {
  const safeSub = sanitizeSub(userSub);
  if (!safeSub) throw new Error('Invalid userSub');
  const safeEmail = sanitizeEmailLabel(userEmail) || 'current account';
  const today = getIstDay();
  const plus90 = getIstDay(new Date(Date.now() + 95 * 86400000));
  const yearAgo = getIstDay(new Date(Date.now() - 366 * 86400000));
  const caTmp = clearCorporateActions ? trackTemp(tempFiles, makeTempJsonPath('meridian-ca', { create: allocateTemp }), allocateTemp) : '';
  const lines = [
    `Perform a full fresh data pull into Meridian's SQLite database ("${ROOT}/data/meridian.db") for user ${safeEmail} (sub: ${safeSub}).`,
    'Previous fetched records were just purged. Follow each step in order and do not place any orders.',
    UNTRUSTED_DATA_GUARD,
    '',
  ];
  let step = 1;
  for (const meta of brokerMetas) {
    lines.push(`=== Step ${step}: Sync ${meta.label} ===`);
    lines.push(buildBrokerSyncPrompt(meta, userSub, userEmail, { allocateTemp, tempFiles }));
    lines.push('');
    step += 1;
  }
  if (clearCache && brokerMetas.length > 0) {
    lines.push(`=== Step ${step}: Re-enrich fundamentals, 1-year OHLCV technicals & charts ===`);
    lines.push(`Because the enrichment cache was cleared, query holdings in "${ROOT}/data/meridian.db" for sub="${safeSub}" that have default/pending tech or fundamentals:`);
    lines.push(`- For Indian stocks: fetch 1-year daily OHLCV (${yearAgo} to ${today}) via "kite" MCP market(mode="historical") first, falling back to "indmoney" MCP lookup_ind_keys + get_indian_stocks_ohlc(interval="1day", lookback="1y") if Kite misses a symbol; save candles under "${ROOT}/data/tmp" (mode 0600), and re-run sync_user_portfolio.py or update holdings/user_charts/enrichment_cache using db.py helpers.`);
    lines.push(`- For US stocks: fetch 1-year daily OHLCV one symbol per call via "indmoney" MCP get_us_stocks_ohlc, and fetch fundamentals via get_us_stocks_details / search_web.`);
    lines.push('');
    step += 1;
  }
  if (clearCorporateActions) {
    lines.push(`=== Step ${step}: Refresh upcoming corporate actions (${today} to ${plus90}) ===`);
    lines.push(`1. Read unique (market, sym) from holdings in "${ROOT}/data/meridian.db" where sub="${safeSub}".`);
    lines.push(`2. Use "nse-bhavcopy" MCP get_corporate_actions (fromDate="${today}", toDate="${plus90}") and search_web for India & US upcoming corporate actions (dividends, bonus, splits, rights, earnings, buybacks).`);
    lines.push(`3. Save JSON { "updatedAt", "source", "items": [{ "id", "sym", "market", "exch", "type", "title", "detail", "amountPerShare", "currency", "exDate", "recordDate", "payDate", "status" }] } to "${caTmp}" (mode 0600) and run:`);
    lines.push(`   python3 "${ROOT}/save_corporate_actions.py" --file "${caTmp}"; rm -f "${caTmp}"`);
    lines.push('');
    step += 1;
  }
  if (watchlistSyms.length > 0) {
    lines.push(`=== Step ${step}: Re-fetch watchlist items ===`);
    lines.push(buildWatchlistPrompt(watchlistSyms, userSub, { allocateTemp, tempFiles }));
    lines.push('');
  }
  lines.push('Reply briefly with a summary of synced holdings count per broker, corporate actions saved, and any broker that needs login.');
  return lines.join('\n');
}

const LOOPBACK_ADDR_RE = /^(?:127\.0\.0\.1|localhost|\[::1\]):(\d{1,5})$/i;

async function createAntigravityConversation({ title, tags, prompt }) {
  if (!AGY_LS_ADDRESS || !AGY_CSRF_TOKEN) {
    return { ok: false, autoTriggered: false, error: 'Antigravity ConversationService env vars not present in this server process.' };
  }
  const addrMatch = LOOPBACK_ADDR_RE.exec(String(AGY_LS_ADDRESS).trim());
  const addrPort = addrMatch ? Number(addrMatch[1]) : 0;
  if (!addrMatch || addrPort < 1 || addrPort > 65535) {
    return { ok: false, autoTriggered: false, error: 'Invalid Antigravity bridge address configuration.' };
  }
  const body = {
    title,
    model: 'flash',
    tags,
    prompt: [{ text: prompt }],
  };
  if (AGY_PROJECT_ID) body.projectId = AGY_PROJECT_ID;

  try {
    const resp = await fetchWithTimeout(`http://${addrMatch[0]}/product.v1.ConversationService/CreateConversation`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': AGY_CSRF_TOKEN,
      },
      body: JSON.stringify(body),
      redirect: 'error',
    }, 15_000);
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      console.error(`[agy-bridge] HTTP ${resp.status}:`, txt.slice(0, 200));
      return { ok: false, autoTriggered: false, error: 'Auto-sync bridge returned an error. Please retry or copy the prompt.' };
    }
    const data = await resp.json().catch(() => ({}));
    return { ok: true, autoTriggered: true, conversationId: data?.conversation?.id || null };
  } catch (err) {
    console.error('[agy-bridge]', err?.message || err);
    return { ok: false, autoTriggered: false, error: 'Auto-sync bridge is unavailable.' };
  }
}


export {
  buildWatchlistPrompt,
  buildZerodhaSyncPrompt,
  buildIndmoneySyncPrompt,
  buildGenericBrokerSyncPrompt,
  buildBrokerSyncPrompt,
  buildFullRepullPrompt,
  createAntigravityConversation,
};
