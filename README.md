# Meridian — Dual-Market Portfolio & Intraday Workbench

**Meridian** is a local-first, dual-market (**India NSE/BSE + US NASDAQ/NYSE**) portfolio analytics, intraday trading desk, wealth planning, and tax compliance workbench built for individual and household investors.

It runs entirely on your local machine (`http://127.0.0.1:5179`) with a React 19 Progressive Web App frontend, a **zero-dependency Node.js backend** (`node:http`, `node:sqlite`, `node:tls`, native `WebSocket`), dual-provider live broker APIs & WebSockets (**Zerodha Kite Connect API v3 + Binary WebSocket Ticker** and **INDmoney REST + Dual-Market IN/US WebSocket**), a Python 3 market-data & **7-Gate Canonical Indicator Integrity** pipeline, and a local SQLite WAL database (`data/meridian.db`).

> For the exhaustive ER diagram, sequence diagrams, and complete file-by-file module catalog, see [ARCHITECTURE.md](./ARCHITECTURE.md).

---

## Key Capabilities

### Portfolio & Official Broker Ingestion (Read-Only)
- **Dual-Market Holdings:** Unified INR/USD valuation across Indian (NSE/BSE) and US (NASDAQ/NYSE) equities with strict market isolation for colliding tickers (e.g., NSE `HAL` vs NYSE `HAL`).
- **Broker-First Data Hierarchy (`Zerodha Kite v3 -> INDmoney API -> Fallback`):** Indian 1Y daily & 5-minute OHLCV technicals, live quotes, NSE index benchmarks, NFO option chains, and watchlist refreshes route through **Zerodha Kite Connect API v3** first, automatically falling back to **INDmoney / INDstocks REST** (`1day`/`5minute` historical candles, full quotes, NFO) before NSE Bhavcopy/TickerTape/Yahoo; US live quotes prioritize **INDmoney Global REST** (`global/v1/market/quotes/full`) before Yahoo/Nasdaq, while corporate TTM fundamental ratios and US 1Y daily OHLCV (not exposed by broker REST APIs) fall back to Screener.in, TickerTape, Yahoo Finance, and Nasdaq Financials. A unified market-aware SSE stream (`GET /api/kite/stream`) multiplexes **Kite Binary WebSocket (`wss://ws.kite.trade`)** and **INDmoney India (`wss://ws-prices.indstocks.com`) & US (`wss://api.indmoney.com`) WebSockets**, auto-enabling at **09:00 IST** through **15:35 IST** and seamlessly handing off between Kite (IN) and INDmoney (US) across **15:35 IST** and **09:00 IST**.
- **Multi-Broker Support:** 8 broker connectors across Kite Connect v3, INDmoney REST/WS, hosted MCP servers (Zerodha, INDmoney, Groww, Upstox, Dhan), local MCP (Angel One, ICICI Direct), and generic CSV imports. Read-only posture — Meridian never places broker orders.
- **Overview Command Center:** Portfolio KPIs, Global Cues pre-open strip, proportional treemap heatmap, smart cash-deployment allocator, and 4-group Quick Launch hub.

### Intraday 5-Minute Nifty 50 Desk & Live Option Chain
- **Realtime Kite WebSocket 5m Aggregation & 15-Day History:** Streams official Zerodha Kite Connect binary WebSocket ticks (`wss://ws.kite.trade`) directly into exact NSE 5-minute OHLCV buckets (`09:15–15:25 IST`, zero interim partial candles, real incremental bar volume deltas, Option Chain `OC:*` ticks isolated) backed by **15 trading days** (`~1,125` bars/stock) of multi-week history powering `EMA(200)`, `Daily EMA(5)`, Central Pivot Range (`CPR`), `10-day Time-of-Day Slot RVOL`, and live Nifty 50 breadth.
- **Confirmed-Bar 1:1 Parity, MIS Charges & 16:00 IST Post-Day Forensics:** Scanner, Chart markers, live WebSocket overlay, and Trade Book enforce strict confirmed-bar parity (`confirmedBarsOnly: true`, logging entries/reversals only once a 5m bar closes while tracking live SL/Target/15:20 auto-settlement & MTM on open confirmed trades). Trade Book displays exact paise, live seconds, invested/ROI KPIs, and **Zerodha MIS brokerage & statutory tax breakdowns** with automatic **08:30 IST** morning purge alongside **Post-Day Intraday Forensic Analysis** (unlocking 30m post-close at **16:00 IST** with 10-strategy same-day scoreboards).
- **10 Walk-Forward Optimized v5 Strategies:** Institutional Alpha Consensus (6-pillar flagship), Trend & Squeeze Sniper (low-DD 5-pillar), Opening Gap-Fill Reversion, TTM Volatility Squeeze Breakout, SuperTrend(10,3.5) + 15m HTF, VWAP Fair-Value Reclaim + EMA200, Tight CPR Breakout, 15m ORB Failure Trap, Tight MACD + VWAP + RVOL, and Range-Regime BB + VWAP-SD.
- **Live NIFTY 50 & BANKNIFTY Option Chain & 16:00 IST Next-Day Signals:** Dual-provider (Kite NFO / INDmoney NFO+NIDX) live Option Chain with real-time `full+quote` WebSocket streaming (`OC:SPOT:*`, `OC:VIX`, `OC:FUT:*`, `OC:OPT:*`), IV, Black-Scholes Greeks, Max Pain, Dealer GEX, OI Walls, PCR, and automated **16:00 IST** post-close Dual-Index Next-Day Spot Signals.

### 49 Indicators, Canonical Store & 7-Gate Data Integrity
- **Customizable Indicator Registry:** 20 fundamental + 29 technical indicators with per-view keep/hide controls, 100-point scoring profiles (5 presets + 6-pillar sliders), and 198 curated India/US company business-profile hover cards.
- **Zero-Drift Single Source of Truth:** All portfolio, index, watchlist, and drawer views hydrate from `market_instruments` (`1,055` canonical records: `535` IN + `520` US) protected by 4 bad-data quarantine guards and continuously audited by a **7-Gate Live Integrity Auditor** (`audit_indicators.py --strict`).
- **Built-in Transparency & Guidebooks:** 4-tab **Data Sources & Validation Drawer** (live 7-gate health, feed provenance, rules, formulas) and **63 contextual Guidebooks** (31 page guides + 32 sub-tab walkthroughs via `?`).

### Research, Risk, Markets & Wealth/Tax
- **Research & Screening:** 5-stock canonical comparison (Rebased-100 & RS ratio charts), DCF / Reverse-DCF calculator, 3-tranche pyramid planner, 8-point conviction checklists, 53-factor custom screener, 16-pattern chart scanner, Sector RRG, and 1-year strategy backtester.
- **Global Cues (Pre-Open Impact):** Tracks 23 global feeds + 3 Indian benchmarks at **08:15 IST** with composite Nifty opening gap forecasts, sector heatmaps, and WhatsApp (Meta Cloud API / Twilio), Telegram, and webhook alerts.
- **Risk & Labs:** Portfolio VaR/CVaR & 6 historical crisis stress scenarios, Year × Month returns matrix, 5-factor & Brinson attribution, **Paper Trading Signal Follow-Up** (weekly/monthly P&L tracking), and Black-Scholes options & crash-hedge calculator.
- **Wealth, Mutual Funds & Tax:** Live AMFI India MF NAV sync, CAS import, Stock-Fund Overlap X-Ray, ₹1.25L LTCG Harvester, India ITR Schedule 112A & US Schedule FA / Form 67 reports, 12-month dividend calendar, 1,000-path Monte Carlo / FIRE planner, and 30-lesson interactive Market Academy.

---

## Architecture Overview

### Core Architectural Tenets
1. **Local-First & Privacy-Preserving:** Binds strictly to loopback (`127.0.0.1:5179`). Holdings, ledgers, tax lots, intraday trade books, encrypted broker/channel credentials, and backups stay on local disk in `data/meridian.db`.
2. **Zero Third-Party Backend Dependencies:** `server.mjs` relies exclusively on Node.js built-ins (`node:http`, `node:sqlite`, `node:crypto`, `node:https`, `node:tls`, `node:zlib`, `node:dns/promises`, `node:child_process`, native `WebSocket`) — including a zero-dependency binary parser for Zerodha Kite Ticker frames and an RFC 6455 TLS WebSocket client for INDmoney India & US feeds.
3. **Read-Only Broker Posture:** Never requests order-execution permissions and never places trades; ideas export as Kite-compatible baskets.
4. **Polyglot Compute Separation:** React 19 handles interactive rendering and client-side calculators; Node.js handles HTTP/SSE, auth, scheduling, real-time streaming, and analytical APIs; Python 3 handles batch ETL, multi-broker reconciliation, technical/fundamental enrichment, and the 7-Gate integrity audit.
5. **Canonical Single-Source-of-Truth & Dual-Market/IST Invariants:** Equity metrics flow through `market_instruments`; colliding IN/US tickers are isolated via composite `(sym, market)` keys and canonical `IN:`/`US:` prefixes; daily boundaries and intraday 5-minute buckets strictly use **IST (UTC+5:30)**.
6. **Defense-in-Depth Security:** Layered OAuth/scrypt auth, CSRF/CSP, DNS-pinned SSRF-proof HTTPS, HKDF-SHA256 + AAD AES-256-GCM encryption at rest, nonce-isolated AI prompts, and zero dynamic SQL interpolation.

### System Context & Container Architecture

```mermaid
flowchart TD
    User["Investor / Admin Browser (React 19 Responsive SPA + Guidebooks + 7-Gate Audit + Intraday 5m + Option Chain + Unified WS + PWA SW v11)"]

    subgraph LocalHost["Local Machine (127.0.0.1:5179)"]
        Node["Node.js Gateway (server.mjs + server/middleware.mjs: Brotli/Gzip + ETag + SSE)"]
        Routes["15 Domain Route Modules (server/routes/* — 125 /api/* + 6 /auth/*)"]
        Engines["37 Analytics, Kite, INDmoney, Option Chain & Sync Engines (server/utils/*)"]
        LiveWS["Dual-Provider WebSocket Tickers & SSE Multiplexer (kiteTicker.mjs + indmoneyTicker.mjs)"]
        Scheduler["In-Process IST Scheduler (scheduler.mjs)"]
        DbLayer["Node DB Layer (db.mjs -> 19 db/* modules incl. canonical & intraday)"]
        SQLite[("SQLite WAL Database (data/meridian.db — 47 tables, 47 indexes)")]
        PyETL["Python 3 ETL, Scoring & 7-Gate Audit Workers (26 *.py scripts)"]
        Static["Vite 6 Static Bundle (dist/ — 1,848 modules)"]
    end

    subgraph External["External Services (HTTPS / WSS Only)"]
        OAuth["Identity Providers (Google GIS, GitHub, LinkedIn)"]
        KiteAPI["Zerodha Kite Connect v3 (api.kite.trade + wss://ws.kite.trade)"]
        IndAPI["INDmoney / INDstocks API (api.indstocks.com + ws-prices.indstocks.com + api.indmoney.com)"]
        MarketData["Market, FX, IPO Video & MF Feeds (NSE Bhavcopy, Screener.in, TickerTape, Yahoo, Nasdaq, ECB/Frankfurter, AMFI, YouTube)"]
        MCP["Broker MCP Servers (Kite, INDmoney, Groww, Upstox, Dhan)"]
        AI["Optional AI Synthesis (Gemini 2.5 Flash)"]
        Notify["Alert Delivery (WhatsApp Meta Cloud / Twilio, Telegram, Pinned Webhooks)"]
    end

    User -->|"HTTP/JSON (gzip/br) + HttpOnly Cookie"| Node
    User -.->|"Market-Aware SSE (GET /api/kite/stream)"| LiveWS
    Node --> Static
    Node --> Routes
    Routes --> Engines
    Routes --> LiveWS
    Routes --> DbLayer
    LiveWS -->|"Binary WS (<=2,500 tokens)"| KiteAPI
    LiveWS -->|"RFC 6455 TLS WS (IN + NFO + US)"| IndAPI
    Engines -->|"Paced Official Kite REST"| KiteAPI
    Engines -->|"Official INDmoney REST"| IndAPI
    Scheduler -->|"30s IST Clock"| Engines
    Scheduler --> DbLayer
    Scheduler -->|"Digests, Global Cues & Alerts"| Notify
    DbLayer -->|"node:sqlite (WAL)"| SQLite
    Routes -->|"execFile (no shell)"| PyETL
    Engines -->|"execFile (EOD Sync, IPO Video & 7-Gate Audit)"| PyETL
    PyETL -->|"sqlite3 (WAL)"| SQLite
    Node -->|"JWKS / OAuth 2.0"| OAuth
    PyETL -->|"Allowlisted HTTPS"| MarketData
    Engines -->|"DNS-Pinned HTTPS"| MarketData
    Node -->|"Admin-gated MCP sync"| MCP
    Routes -->|"Nonce-isolated Q&A"| AI
    Routes -->|"DNS-Pinned HTTPS"| Notify
```

### Frontend Architecture (`src/` & `public/`)

- **Modular React 19 SPA (`dist/`, 1,848 modules):** Organized into **160 top-level React components** (+ 8 `learn/` components = 168 total), **23 custom hooks** (guarded by `useMountedRef` / `useSessionAbort`), **62 isomorphic utility modules**, **17 data modules**, and **21 stylesheets**.
- **5-Group Navigation Taxonomy (25 Workspace Tabs + 3 Standalone Views):**
  - **Portfolio (6):** `overview`, `holdings`, `brief`, `watchlist`, `queue`, `alerts`
  - **Research (5):** `fundamentals`, `technicals`, `compare`, `losers`, `sectors`
  - **Risk & Labs (3):** `analytics`, `intelligence`, `pulse`
  - **Wealth & Tax (3):** `networth`, `tax`, `wealth`
  - **Markets (8):** `globalcues`, `intraday`, `optionchain`, `indices`, `ipos`, `actions`, `earnings`, `holidays`
  - **Standalone (3):** `learn` (30-lesson Academy), `profile`, `admin`
- **Performance & Responsiveness:** Hover/idle lazy tab chunk preloading (`tabPreloader.js`), progressive table slicing (`useProgressiveSlice.js`), sticky horizontal + vertical data tables, responsive phone/tablet/desktop breakpoints (`375px` to `1440px+`) with portal-mounted mobile navigation drawer and touch/pinch chart gestures, and PWA Service Worker `meridian-v11` (caching static shell assets only; never caches authenticated `/api/*`, intraday, or SSE endpoints).

### Backend HTTP, Dual-Provider WebSockets & SSE Pipeline

```mermaid
flowchart LR
    KiteOAuth["Zerodha Kite Login (/auth/kite/login -> /auth/kite/callback)"] -->|"SHA-256 checksum exchange"| KiteREST["server/utils/kiteConnect.mjs (enc:v2: encrypted token)"]
    IndTok["INDmoney Token (INDMONEY_API_TOKEN / Profile)"] -->|"JWT validation"| IndREST["server/utils/indmoneyApi.mjs (IN + US REST & NFO)"]
    KiteREST -->|"Daily session (until 06:00 IST)"| KiteTicker["server/utils/kiteTicker.mjs (wss://ws.kite.trade · Binary 8B/28-32B/44B/184B)"]
    IndREST -->|"Daily session (until 07:00 IST)"| IndTicker["server/utils/indmoneyTicker.mjs (RFC 6455 TLS WS · IN + NFO + US)"]
    KiteTicker -->|"500ms Coalescer (<=2,500 tokens, OC:* isolated from 5m engine)"| SSE["Unified Market-Aware SSE: GET /api/kite/stream"]
    IndTicker -->|"500ms Coalescer (delta subscribe/unsubscribe)"| SSE
    SSE -->|"Auto Kite <-> INDmoney US handoff across 15:35 & 09:00 IST"| BrowserHook["useKiteStream.js"]
    BrowserHook -->|"liveTickOverlay.js + optionChainLiveOverlay.js"| LiveUI["Live IN/US Holdings · Watchlist · Intraday 5m (Confirmed-Bar Parity) · Live Option Chain"]
```

- **Request Pipeline (`server.mjs` + `server/middleware.mjs`):** Security headers → URL/Origin validation → `/auth/*` OAuth/Kite callbacks or symlink-confined static SPA (Brotli/gzip + ETag/304) → `/api/*` (`no-store`, BREACH-safe gzip skipped on SSE/auth/backup/share, `125` allowlisted `KNOWN_API_PATHS` telemetry) → CSRF origin/content-type guard → HMAC-SHA256 session verification → **15 domain route modules** (`server/routes/*`) and **37 backend engines** (`server/utils/*`).
- **Global Kite Rate-Limit Pacer:** `scheduleKiteHistoricalSlot` enforces a global `360ms` slot spacing (`<= 2.77 req/s`, under Zerodha's `3 req/s` historical cap); quote batches enforce `1,050ms` chunk spacing; upstream WebSockets disconnect automatically after `15s` with zero SSE clients (except Kite's 09:00–15:35 IST Nifty 50 intraday hold).

### Canonical Single-Source-of-Truth & 7-Gate Indicator Integrity Pipeline

All equity fundamentals, technicals, scores, and signals flow through a unified Python + Node integrity layer:

1. **Canonical Master Store (`market_instruments`, `1,055` instruments: `535` IN + `520` US):** Populated by `canonical_indicators.py` and hydrated on read by `db/canonical.mjs` (`hydrateWithCanonical`) across Portfolio, Indices, Watchlist, and `StockDrawer`.
2. **4 Bad-Data Quarantine Guards (`canonical_indicators.py`):**
   - `QUARANTINED_NA_WIPEOUT` — blocks upstream N/A outages from erasing verified fundamentals.
   - `QUARANTINED_SHORT_SERIES` — blocks truncated OHLCV series from overwriting verified technicals.
   - `QUARANTINED_IMPOSSIBLE_BOUNDS` — rejects impossible bounds (`OPM > 100%`, `Div Yield > 40%`, `Promoter > 100%`).
   - `QUARANTINED_SCALE_JUMP` — rejects uncorroborated `>= 5x` multi-ratio scale jumps.
3. **7-Gate Live DB Integrity Auditor (`audit_indicators.py`):**
   - **Gate 1:** 100% canonical coverage across holdings, Nifty 500, and US indices.
   - **Gate 2:** Zero cross-view parity drift (`holdings` vs `index_stocks` / `us_index_stocks` vs `market_instruments`).
   - **Gate 3:** Score conservation (`fund_score + tech_score === score`), exact pillar sums, ETF `30/60` baseline, and signal band parity.
   - **Gate 4:** Accounting consistency (loss-maker PAT growth guards, negative-equity ROE/D/E guards, strict finite JSON).
   - **Gate 5:** 1-year OHLCV recomputation parity (`RSI`, `ADX`, `SMA 50`, `SMA 200`) across `user_charts`.
   - **Gate 6:** Freshness alignment, zero core-blank equities, and 5 golden bellwether canaries (`RELIANCE`, `TCS`, `HDFCBANK`, `AAPL`, `MSFT`).
   - **Gate 7:** Split, bonus, and demerger price-continuity verification across all 1Y chart tables.

### Database & Storage Architecture (`data/meridian.db`)

Shared concurrently between Node (`node:sqlite`) and Python (`sqlite3`) in **SQLite WAL** mode (`PRAGMA foreign_keys = ON`) across **47 tables** and **47 secondary indexes**, fronted by **19 repository modules** in `db/`:

| Schema Domain | Tables | Key Entities |
| :--- | :---: | :--- |
| **Identity & Auth** | 3 | `users`, `user_brokers`, `user_state` |
| **Portfolio & Watchlist** | 5 | `user_portfolios`, `holdings`, `broker_holdings`, `user_charts` (market-tagged), `watchlist_items` (dual PK `(sub, sym, market)`) |
| **Canonical, Indices, Intraday & Meta** | 16 | `market_instruments`, `intraday_candles` (<= 15 IST days), `intraday_trade_book`, `index_benchmarks`, `index_stocks`, `index_charts`, `us_index_stocks`, `us_index_charts`, `global_market_snapshots`, `instruments` (18,325+), `ipos`, `ipo_video_analyses`, `corporate_actions`, `enrichment_cache`, `meta` (incl. Option Chain snapshots & Next-Day signals), `api_metrics` |
| **Analytics, Alerts & Risk** | 6 | `portfolio_snapshots`, `user_alerts`, `trailing_stops` (dual UNIQUE), `rebalance_targets`, `saved_views`, `tax_lots` |
| **Research, Labs & Wealth Ledger** | 14 | `trade_journal`, `filing_notes`, `conviction_checklists`, `earnings_notes`, `other_assets` (AMFI/FD), `closed_trades`, `cashflows`, `financial_goals`, `sips`, `family_members`, `news_items`, `insider_deals`, `paper_portfolios`, `paper_trades` |
| **Sharing, Channels & Automation** | 3 | `notification_channels` (`enc:v2:` encrypted), `shared_snapshots`, `user_schedules` |

**Currency Normalization:** Portfolio holdings, alerts, and trailing stops normalize canonically to **INR** (retaining native `ltpUsd`/`avgUsd` on US equities and atomic **08:00 IST** FX revaluation via `db/portfolioFx.mjs`). US rows in `market_instruments` and `us_index_stocks` store native USD and scale dynamically to INR on read.

---

## Tech Stack & Project Structure

| Layer | Technology | Location |
| :--- | :--- | :--- |
| **Frontend SPA / PWA** | React 19, Vite 6, `lucide-react`, responsive CSS, Service Worker (`meridian-v11`) | `src/`, `public/` |
| **HTTP, SSE & Auth Server** | Node.js ESM (`>=22.5` / `24 LTS`) — **zero third-party runtime npm packages** | `server.mjs`, `server/` |
| **Database Layer** | SQLite WAL via `node:sqlite` + Python `sqlite3` (47 tables, 47 indexes) | `db.mjs`, `db/`, `db.py`, `db_schema.py` |
| **Market ETL & Audit Workers** | Python 3 (`sqlite3`, `requests`) — Kite/NSE/Screener/Yahoo feeds & 7-gate audit | `*.py` (26 scripts) |
| **Verification Suite** | 6 automated eval suites (131 tests) + live 7-gate DB audit CLI | `eval/`, `audit_indicators.py` |

```text
.
├── server.mjs                    # Node.js HTTP/SSE gateway (binds 127.0.0.1:5179)
├── server/                       # Auth, middleware, security, 15 route modules, 37 engines
├── db.mjs & db/                  # SQLite WAL schema, migrations & 19 repository modules
├── src/                          # React 19 UI (160 components + 8 learn, 23 hooks, 62 utils, 17 data, 21 CSS)
├── public/                       # PWA manifest, icons, broker logos & Service Worker (meridian-v11)
├── *.py                          # Python ETL, canonical indicator merge, scoring & 7-gate audit (26 scripts)
├── eval/                         # Automated unit, security, DB, API & pipeline eval runner
├── ARCHITECTURE.md               # Full ER/sequence diagrams & exhaustive module inventory
└── .env.example                  # Optional OAuth, Kite Connect, INDmoney, Admin & server env template
```

---

## Prerequisites

- **Node.js 22.5+** (tested on **Node.js v24 LTS**) — required for built-in `node:sqlite` and native `WebSocket`
- **Python 3.10+** with the `requests` package installed (`pip install requests`)

---

## Quick Start

1. **Install frontend build dependencies:**
   ```bash
   npm install
   ```

2. **Configure environment variables (optional):**
   ```bash
   cp .env.example .env
   ```
   Edit `.env` to enable any optional integrations (see [Configuration](#configuration-env) below). Meridian runs locally out of the box without paid keys; connecting Zerodha Kite Connect unlocks official NSE/BSE live quotes, holdings sync, 5m/1D OHLCV, and live WebSocket streaming.

3. **Build the frontend and start the local server:**
   ```bash
   npm run build
   npm start
   ```

4. **Open Meridian in your browser:**
   ```text
   http://127.0.0.1:5179
   ```
   *(For hot-reloading UI development against the running backend, you can also run `npm run dev`.)*

---

## Configuration (`.env`)

All keys in `.env.example` are optional; never commit `.env` or `data/`.

| Variable | Purpose |
| :--- | :--- |
| `PORT` | Server port override (default: `5179`, bound strictly to `127.0.0.1`) |
| `SESSION_SECRET` | Optional 32+ byte hex secret for signing `HttpOnly` session cookies (auto-generated at `data/.session-secret` with mode `0600` if omitted) |
| `KITE_API_KEY`, `KITE_API_SECRET` | Zerodha Kite Connect v3 credentials (Redirect URL: `http://localhost:5179/auth/kite/callback`) |
| `INDMONEY_API_TOKEN` | Optional INDmoney / INDstocks daily access token (NSE/BSE & US live quotes, Option Chain, dual-market WebSockets, holdings sync; expires `07:00 IST`) |
| `GOOGLE_CLIENT_ID` | Google Identity Services sign-in (origins: `http://127.0.0.1:5179`, `http://localhost:5179`) |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | GitHub OAuth sign-in (`http://127.0.0.1:5179/auth/github/callback`) |
| `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` | LinkedIn OIDC sign-in (`http://127.0.0.1:5179/auth/linkedin/callback`) |
| `ADMIN_EMAILS` | Comma-separated OAuth emails granted Admin Console access |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` / `ADMIN_PASSWORD_HASH` | Optional dedicated `/admin` login (supports `scrypt:<salt>:<hex>` hash) |

Notification channels (Meta WhatsApp Cloud API, Twilio WhatsApp, Telegram Bot, and HTTPS Webhooks) and broker sessions are configured in-app under **Profile → Connected Brokers / Alerts** and stored encrypted at rest.

---

## Automated IST Scheduler

When the server is running, `server/utils/scheduler.mjs` runs lightweight in-process jobs on IST (`UTC+5:30`) boundaries:

| Time (IST) | Schedule | Action |
| :--- | :--- | :--- |
| `06:30` | Tue–Sat | US EOD indicator refresh & US post-close summary |
| `07:00` | Daily | Morning IPO calendar & corporate actions refresh (`morningEventsRefresher.mjs`) |
| `08:00` | Daily | USD/INR FX rate sync & atomic US portfolio revaluation |
| `08:15` | Mon–Fri | Global Cues pre-open fetch (23 global + 3 Indian feeds) & morning alert dispatch |
| `08:20` | Daily | Morning IPO YouTube video analysis scan (`ipoVideoScanner.mjs`) |
| `08:30` | Daily | Automatic Intraday Trade Book & Post-Day Analysis morning purge |
| `09:00–15:35` | Mon–Fri (NSE trading days) | Auto-enable Kite WebSocket at NSE pre-market (`09:00 IST`), real-time 5m bar aggregation (`09:15–15:25`), `15:20 IST` open-trade auto-settlement, 15m REST reconcile (2m fallback), and `15:35 IST` handoff to INDmoney US when US market is active |
| `16:00` | Mon–Fri (NSE trading days) | Post-Day Intraday 5m candle finalization & forensic analysis unlock + Dual-Index Next-Day Option Chain Spot Signals |
| `19:30` | Mon–Fri | India EOD indicator refresh, 7-Gate audit & India post-close summary |

---

## Testing & Verification

Run the automated evaluation suite (domain math, assistant checks, SQLite/crypto invariants, static security checks, API smoke tests, and Python pipeline tests):

```bash
# Fast core evaluation suite (122 tests across 16 suites; 130 with live server)
npm run eval

# Full verification including Vite production build and live server checks
npm run eval:full
```

Run the standalone **7-Gate Live Indicator Integrity Audit** against `data/meridian.db`:

```bash
python3 audit_indicators.py --strict
```

---

## Security & Privacy Architecture

- **Loopback Only:** `server.mjs` binds exclusively to `127.0.0.1`, keeping all portfolio and financial records local; proxy headers (`X-Forwarded-For`) are ignored unless `TRUST_PROXY=true` and peer matches `TRUSTED_PROXY_IPS`.
- **Auth & Sessions:** Google JWKS, GitHub/LinkedIn/Kite OAuth with signed state cookies, timing-safe `scrypt` admin login, HMAC-SHA256 `HttpOnly; SameSite=Lax` cookies with permanent account-deletion revocation and admin password-version binding (`pwv`).
- **Encryption at Rest:** Broker tokens (`apiSecret`, daily `accessToken`) and notification secrets (WhatsApp Meta Cloud / Twilio, Telegram, Webhooks) use HKDF-SHA256 + AAD **AES-256-GCM (`enc:v2:`)** backed by a dedicated mode-`0600` key (`data/.channel-secret`); user backups use `scrypt` + AES-256-GCM.
- **SSRF, Web & Injection Hardening:** DNS-pinned HTTPS outbound transport (`server/utils/http.mjs`) blocking private/loopback/link-local/CGNAT/ULA/mapped-IPv6 ranges with redirects disabled; strict CSP, CSRF origin/content-type checks, BREACH-safe API gzip exclusions, symlink-confined static hosting, `execFile`-only Python spawning (no shell), zero dynamic SQL interpolation, and nonce-isolated AI prompts.
- **Live Stream & Tenant Caps:** SSE stream (`GET /api/kite/stream`) enforces per-user `allowedSyms` filtering, client/token/backpressure caps (`12` total, `4`/user, `2,500` tokens, `512 KiB`), and `15s` idle teardown; `.gitignore` excludes `.env`, `.env.*`, `data/`, `dist/`, `node_modules/`, and `__pycache__/`.
