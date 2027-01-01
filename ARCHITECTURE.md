# Meridian — Platform Architecture Document

> **Platform Scope:** **Meridian** is a local-first, dual-market (**India NSE/BSE + US NASDAQ/NYSE**) multi-broker portfolio workbench built for individual and household investors. It combines a React 19 Progressive Web App, a zero-dependency Node.js HTTP/SSE/API server with Brotli/gzip compression, dual-provider live broker APIs & WebSockets (**Zerodha Kite Connect API v3 + Binary WebSocket Ticker** and **INDmoney REST + Dual-Market IN/US WebSocket**), a live **Nifty 50 & BankNifty Option Chain** desk with **16:00 IST Next-Day Spot Signals**, a **15-day 5-minute Intraday Desk** with confirmed-bar 1:1 parity and **16:00 IST Post-Day Forensic Analysis**, an in-process IST automation scheduler, a polyglot Python market-data & **7-Gate Canonical Indicator Integrity** pipeline, and a shared SQLite WAL database (`data/meridian.db`).

---

## 1. Executive Overview & Architectural Principles

Meridian is designed around six core architectural tenets:

1. **Local-First & Privacy-Preserving:** The server binds strictly to loopback (`127.0.0.1:5179`). All holdings, trade ledgers, tax lots, intraday trade books, paper sandboxes, forensic filing notes, global-cues snapshots, schedules, indicator preferences, encrypted broker/channel credentials, and encrypted backups live on disk in a single SQLite database (`data/meridian.db`).
2. **Zero Third-Party Backend Dependencies:** The Node.js server (`server.mjs`) uses exclusively Node.js built-ins (`node:http`, `node:sqlite`, `node:crypto`, `node:https`, `node:tls`, `node:zlib`, `node:dns/promises`, `node:child_process`, native `WebSocket`), eliminating backend supply-chain bloat — including a zero-dependency binary parser for Zerodha Kite Ticker frames and a zero-dependency RFC 6455 TLS WebSocket client for INDmoney India (`ws-prices.indstocks.com`) & US (`api.indmoney.com`) feeds.
3. **Read-Only Broker Posture:** Meridian never requests order-execution permissions and never places broker orders. Broker ingestion uses **official Zerodha Kite Connect API v3** (read-only holdings, quotes, 5m/1D OHLCV, NFO option chain, and binary WebSocket live ticks), **INDmoney / INDstocks API** (read-only IN/US holdings, IN/US full quotes, IN 5m/1D historical OHLCV, NFO option chain, and dual-market WebSocket live ticks), read-only Model Context Protocol (MCP) syncs, or user-uploaded CSV exports; order ideas export cleanly as Kite-compatible baskets, and intraday/option-chain/paper/options labs remain strictly analytical.
4. **Polyglot Compute Separation:**
   - **Browser (React 19 + Vite 6):** Interactive UI with hover/idle tab chunk preloading (`tabPreloader.js`), progressive table slicing (`useProgressiveSlice.js`), unified market-aware live WebSocket tick overlay (`useKiteStream.js` + `liveTickOverlay.js` + `optionChainLiveOverlay.js` with automatic Kite <-> INDmoney US handoff across `15:35` & `09:00 IST`), 5-group top navigation (**25 workspace tabs** + 3 standalone views) + contextual sub-navigation strip, global `Cmd+K` spotlight navigation, **contextual step-by-step Guidebooks on every page** (`31` page guides + `32` sub-tab walkthroughs via `PageGuideBanner` / `PageGuidebookDrawer` / `?`), **4-tab Data Sources & 7-Gate Integrity Audit drawer** (`DataSourcesDrawer` + `DataSourcesAuditTab`), sticky vertical/horizontal data tables, **49 customizable fundamental & technical indicators** (`IndicatorCustomizer`), **198 curated business-profile hover cards** (`CompanyHoverCard`), **Intraday 5m Nifty 50 Desk** (zoom/pan, OHLCV hover, 10 v5 strategies, confirmed-bar 1:1 parity, MIS brokerage/tax & ROI Trade Book, 16:00 IST Post-Day Forensics), **Live Nifty & BankNifty Option Chain Desk** (live WS overlay, IV/Greeks/GEX/Max Pain/OI Walls & 16:00 IST Next-Day Spot Signals), **Global Markets Pre-Open Impact** (`GlobalCuesTab`), **Paper Trading Signal Follow-Up** (`PaperTradingPanel`), 30-lesson interactive Market Academy, SVG charts & payoff curves, instant market scoping, and Monte Carlo / FIRE / behavioral / ITR / Black-Scholes calculators.
   - **Node.js (`server/` & `db/`):** Modular HTTP middleware with Brotli/gzip compression, ETag/304 static caching & BREACH-safe API gzip, auth/OAuth/Kite callback routes, CSRF/CSP enforcement, multi-tenant SQLite access with canonical hydration (`db/canonical.mjs`), **Zerodha Kite Connect API v3 client & Binary WebSocket-to-SSE multiplexer** (`kiteConnect.mjs`, `kiteParsers.mjs`, `kiteTicker.mjs`), **INDmoney REST & Dual-Market IN/US WebSocket engine** (`indmoneyApi.mjs`, `indmoneyTicker.mjs`), **Live Option Chain & 16:00 IST Next-Day Signals engine** (`optionChainFetcher.mjs`, `optionChainIndmoney.mjs`, `optionChainNextDay.mjs`), **Intraday 5-minute Nifty 50 engine** (`intradayFetcher.mjs`, `intradayWsEngine.mjs`, `db/intraday.mjs`), real-time breadth / **53-factor custom screener** / pattern scanner / overlap / RRG / backtest engines, **Global Cues fetcher** (23 global feeds + 3 Indian benchmarks), **Morning IPO/Corporate Actions & YouTube IPO Video Scanner** (`morningEventsRefresher.mjs`, `ipoVideoScanner.mjs`), **daily USD/INR FX sync & atomic revaluation**, **live AMFI MF NAV sync**, paper-trading MTM & weekly/monthly signal check-ins, forensic filing scanner, SSRF-pinned HTTPS & WhatsApp/Telegram/Webhook delivery, and the in-process IST scheduler (**06:30 US EOD**, **07:00 Morning IPOs/Actions**, **08:00 FX**, **08:15 Global Cues**, **08:20 IPO Video Scan**, **08:30 Intraday Trade Book & Post-Day Purge**, **09:00–15:35 Kite WS & 5m Reconcile**, **16:00 Post-Day Intraday & Next-Day Option Chain Signals**, **19:30 India EOD**, plus per-user alerts/digests).
   - **Python 3 (`*.py`):** Heavy batch ETL, multi-broker CSV/MCP reconciliation (`portfolio_rebuild.py`), **Canonical Single-Source-of-Truth & Bad-Data Quarantine Guard** (`canonical_indicators.py`), **7-Gate Live DB Indicator Integrity Auditor** (`audit_indicators.py`), official Kite Connect / NSE CM Bhavcopy (EQ/BE/BZ/SM/ST/RR/IV) with automatic split/bonus back-adjustment, Screener.in consolidated/standalone TTM extraction (`screener_fundamentals.py`), Yahoo Finance authenticated crumb/cookie 1Y OHLCV + quoteSummary TTM + real ROCE (`yahoo_market_data.py`), IPO YouTube video analysis storage (`save_ipo_video_analysis.py`), modular portfolio/index EOD indicator refresh (`refresh_portfolio_indicators.py`, `portfolio_indicator_feeds.py`, `portfolio_indicator_merge.py`), and the 29-indicator OHLCV technical & 100-point scoring engine (`metrics.py`, `metrics_indicators.py`).
5. **Canonical Single-Source-of-Truth, Dual-Market & Timezone Invariants:** All equity fundamentals, technicals, scores, signals, and provenance flags flow through the canonical `market_instruments` table (`db/canonical.mjs` + `canonical_indicators.py`) so Portfolio, Indices, Watchlist, and `StockDrawer` render zero-drift metrics. All portfolio valuations, alerts, trailing stops, and served equity charts normalize to **INR** as canonical currency (preserving native USD/INR basis on US equities, stop-loss inputs, and trade lots). Every colliding dual-market ticker (e.g., NSE `HAL` vs NYSE `HAL`, NSE `IEX` vs NYSE `IEX`) is strictly isolated via explicit `user_charts.market`, dual primary key `(sub, sym, market)` on `watchlist_items`, dual `UNIQUE(sub, sym, market)` on `trailing_stops`, atomic `reconcileUserChartsForSub`/`reconcile_user_charts` + `resolveUserChartForMarket`, atomic `user_state` key migration (`_reconcile_user_state_on_sym_rename`), and canonical `IN:`/`US:` keys across `patternsMap`, `CompareTab`, `Ask Meridian`, `alertEvaluator`, `riskEngine`, `niftyXray`, and corporate actions. All daily boundaries use **IST (UTC+5:30)** via `getIstDay()` / `getIstToday()`.
6. **Defense-in-Depth Security:** Layered authentication (Google GIS, GitHub/LinkedIn OAuth, timing-safe `scrypt` admin auth), CSRF verification with normalized `PUBLIC_ORIGIN`, strict CSP, symlink-confined static serving, proxy-header allowlisting (`TRUST_PROXY` / `TRUSTED_PROXY_IPS`), unified DNS-pinned SSRF-proof HTTPS transport (`server/utils/http.mjs`), HKDF-SHA256 + AAD **AES-256-GCM (`enc:v2:`)** encryption at rest using a dedicated `CHANNEL_ENCRYPTION_KEY` (`data/.channel-secret`, mode `0600`) for Kite Connect, INDmoney API, and notification secrets (Telegram, Webhooks, Meta WhatsApp Cloud API, Twilio), nonce-isolated AI prompt boundaries, zero authenticated API caching in the Service Worker (`meridian-v11`), zero dynamic SQL interpolation, and bounded client/backpressure/row caps.

### Platform Snapshot

| Dimension | Specification |
| :--- | :--- |
| **Runtime** | Node.js ESM (`"type": "module"`, `node:sqlite`, `node:tls`, native `WebSocket`) + Python 3 (`sqlite3`, `urllib`/`requests`) |
| **Frontend** | React `19.x`, `lucide-react`, Vite `6.4.6` (`1,848` bundled modules) — **160 React components** (+ 8 `learn/` components = 168 total), **23 custom hooks**, **62 utilities**, **17 data modules** (13 top-level + 4 `learn/`), **21 stylesheets** |
| **Guided UX & Transparency** | **31 page guidebooks + 32 sub-tab walkthroughs (63 guides)** (`PageGuideBanner` + `PageGuidebookDrawer` + `?` shortcut), **4-tab Data Sources & Validation Drawer** (*Integrity Audit (7 Gates)*, *Sources (11 Feeds)*, *Rules (4 Pillars)*, *Formulas (10 References)*, live Kite Active pill, 1-click audit & refresh), sticky vertical/horizontal tables across all views |
| **Indicators, Canonical Store & Profiles** | **49 customizable indicators** (**20 Fundamental** + **29 Technical**), **Canonical Master (`market_instruments`, 1,055 instruments: 535 IN + 520 US)** continuously verified by **7 Live Integrity Gates** (`0` anomalies) + **4 Bad-Data Quarantine Guards**, **100-Point Scoring Model** (5 presets + 6-pillar sliders), and **198 curated India/US company business profiles** (`CompanyHoverCard`) |
| **Dual-Market Broker APIs & WebSockets** | **Zerodha Kite Connect API v3** (`api.kite.trade` + Binary WS `wss://ws.kite.trade`) + **INDmoney / INDstocks API** (`api.indstocks.com` + Dual-Market RFC 6455 TLS WS `wss://ws-prices.indstocks.com` IN & `wss://api.indmoney.com` US) multiplexed over a single market-aware SSE stream (`GET /api/kite/stream`), auto-enabling at `09:00 IST` (Kite) with automatic Kite <-> INDmoney US handoff across `15:35 IST` & `09:00 IST` |
| **Option Chain & Next-Day Signals** | **Live NIFTY 50 & BANKNIFTY Option Chain** (`OptionChainTab`) backed by Kite NFO or INDmoney NFO/NIDX with live `full+quote` WebSocket overlay (`OC:SPOT:*`, `OC:VIX`, `OC:FUT:*`, `OC:OPT:*`), IV/Greeks, Max Pain, Dealer GEX, OI Walls, PCR, and automated **16:00 IST** post-close Dual-Index Next-Day Spot Signals |
| **Intraday 5-Minute Desk** | **Nifty 50 5-minute OHLCV desk** (`50` stocks, **15-day rolling IST history** for EMA200, Daily EMA5, 15m HTF, TTM Squeeze, CPR, ADR & Slot RVOL), **auto 09:00 IST pre-market Kite WebSocket 5m bar aggregation** (`intradayWsEngine.mjs`, zero interim candles, real incremental bar volume, `OC:*` ticks isolated), **strict confirmed-bar 1:1 Scanner/Chart/Trade Book parity** (`confirmedBarsOnly: true`), **10 walk-forward optimized v5 strategies**, real-time **Trade Book** with **Zerodha MIS brokerage/tax, Invested/ROI KPIs & 15:20 IST auto-settlement**, **08:30 IST** morning purge, and **16:00 IST Post-Day Forensic Analysis** |
| **Global Cues, FX, IPOs & Alerts** | **23 global feeds + 3 Indian benchmarks** auto-updated at **08:15 IST** with composite Nifty gap impact; **07:00 IST** morning IPO/corporate-actions refresh & **08:20 IST** YouTube IPO analysis scanner; **08:00 IST** daily USD/INR FX sync & atomic US revaluation; **WhatsApp (Meta Cloud API & Twilio)**, Telegram & pinned HTTPS webhooks; India & US Day-End Post-Close summaries |
| **Market Academy** | **30 interactive lessons** (Beginner / Intermediate / Advanced) with bespoke SVG visualizers, live portfolio examples, quiz checkpoints, and **46-term glossary** |
| **API Surface** | **125 allowlisted `/api/*` endpoints** across **15 route modules** (`server/routes/*`) + **6 `/auth/*` OAuth/broker routes** (GitHub, LinkedIn, Zerodha Kite Connect) |
| **Backend Architecture** | **5 core server modules** (`server/*.mjs`), **37 analytics, Kite, INDmoney, Option Chain & sync engines** (`server/utils/*`), **19 DB repository modules** (`db/*`), **26 Python ETL/audit/scoring scripts** (`*.py`) |
| **Database** | SQLite WAL (`PRAGMA foreign_keys = ON`) — **47 tables**, **47 secondary indexes** |
| **Broker Integrations** | 8 broker connectors (Zerodha Kite official API v3 + Binary WS + MCP + CSV; INDmoney official REST + Dual-Market IN/US WS + MCP + CSV; 3 hosted MCP + CSV; 2 CSV/local MCP; 1 generic CSV) |
| **Market Coverage** | 18,325+ NSE/BSE/US instruments, 500 Nifty 500 stocks, 518 US stocks (Nasdaq 100 + S&P 500), 1,055 canonical master instruments, 50 Nifty 50 5-minute intraday series, live NIFTY/BANKNIFTY NFO option chains, 5 index benchmarks, full live AMFI India MF NAV catalog |
| **Verification Suite** | 6 automated eval suites (**131 tests** across 17 suites) + standalone 7-Gate Live DB Indicator Integrity CLI (`audit_indicators.py --strict`) |

---

## 2. System Context & Container Architecture

```mermaid
flowchart TD
    User["Investor / Admin Browser (React 19 SPA + Guidebooks + 7-Gate Audit + Intraday 5m + Option Chain + Unified WS Overlay + PWA SW v11)"]

    subgraph LocalHost["Local Machine (127.0.0.1:5179)"]
        Node["Node.js Server (server.mjs + server/middleware.mjs: Brotli/Gzip + ETag + SSE)"]
        Routes["15 Domain Route Modules (server/routes/*)"]
        Engines["37 Analytics, Kite, INDmoney, Option Chain & Sync Engines (server/utils/*)"]
        LiveWS["Dual-Provider WebSocket-to-SSE Multiplexers (kiteTicker.mjs + indmoneyTicker.mjs)"]
        Scheduler["In-Process IST Scheduler (server/utils/scheduler.mjs)"]
        DbLayer["Node DB Layer (db.mjs -> 19 db/* modules incl. canonical & intraday)"]
        SQLite[("SQLite WAL Database (data/meridian.db, 47 tables)")]
        PyETL["Python 3 ETL, Scoring & 7-Gate Audit Workers (26 *.py scripts)"]
        Static["Vite Static Bundle (dist/, 1,848 modules)"]
    end

    subgraph External["External Services (HTTPS / WSS Only)"]
        OAuth["Identity Providers (Google GIS, GitHub, LinkedIn)"]
        KiteAPI["Zerodha Kite Connect v3 (api.kite.trade + wss://ws.kite.trade)"]
        IndAPI["INDmoney / INDstocks API (api.indstocks.com + ws-prices.indstocks.com + api.indmoney.com)"]
        MarketData["Market, FX, IPO Video & MF Feeds (NSE Bhavcopy, Screener.in, TickerTape, Yahoo, Nasdaq, ECB/Frankfurter, AMFI, YouTube)"]
        MCP["Broker MCP Servers (Kite, INDmoney, Groww, Upstox, Dhan)"]
        AI["AI Augmentation (Gemini 2.5 Flash / Antigravity LS)"]
        Notify["Alert & Digest Delivery (WhatsApp Meta Cloud / Twilio, Telegram, Pinned Webhooks)"]
    end

    User -->|"HTTP/JSON (gzip/br) + HttpOnly Cookie"| Node
    User -.->|"Market-Aware SSE (GET /api/kite/stream)"| LiveWS
    Node --> Static
    Node --> Routes
    Routes --> Engines
    Routes --> LiveWS
    Routes --> DbLayer
    LiveWS -->|"Binary WS (<=2,500 tokens, IN + NFO)"| KiteAPI
    LiveWS -->|"RFC 6455 TLS WS (IN + NFO + US)"| IndAPI
    Engines -->|"Official Kite REST (3 req/s paced)"| KiteAPI
    Engines -->|"Official INDmoney REST (IN/US quotes, NFO, holdings)"| IndAPI
    Scheduler -->|"30s IST Clock (06:30/07:00/08:00/08:15/08:20/08:30/09:00-15:35/16:00/19:30)"| Engines
    Scheduler --> DbLayer
    Scheduler -->|"Auto Digests, Global Cues & Alerts"| Notify
    DbLayer -->|"node:sqlite (WAL)"| SQLite
    Routes -->|"execFile (no shell)"| PyETL
    Engines -->|"execFile (EOD Indicator Sync, IPO Video & 7-Gate Audit)"| PyETL
    PyETL -->|"sqlite3 (WAL)"| SQLite
    Node -->|"JWKS / OAuth 2.0"| OAuth
    PyETL -->|"Allowlisted HTTPS + Crumb Session"| MarketData
    Engines -->|"Pinned HTTPS (AMFI, Global Cues, FX, Intraday, Morning Events)"| MarketData
    Node -->|"Admin-gated MCP sync"| MCP
    Routes -->|"Optional grounded Q&A"| AI
    Routes -->|"DNS-pinned HTTPS"| Notify
```

### Container Responsibility Matrix

| Container | Primary Files | Responsibilities |
| :--- | :--- | :--- |
| **SPA & PWA Client** | `src/App.jsx`, `src/components/AppHeader.jsx`, `src/components/NavDropdownMenu.jsx`, `src/components/OverviewQuickLaunch.jsx`, `src/components/PageGuideBanner.jsx`, `src/components/PageGuidebookDrawer.jsx`, `src/components/DataSourcesDrawer.jsx`, `src/components/DataSourcesAuditTab.jsx`, `src/components/KiteConnectPanel.jsx`, `src/components/IndmoneyConnectPanel.jsx`, `src/components/IntradayTab.jsx`, `src/components/IntradayPostDayAnalysis.jsx`, `src/components/OptionChainTab.jsx`, `src/components/OptionChainNextDaySignals.jsx`, `src/components/GlobalCuesTab.jsx`, `src/components/PaperTradingPanel.jsx`, `src/components/TabRouter.jsx`, `src/components/CommandPalette.jsx`, `src/components/IndicatorCustomizer.jsx`, `src/components/CompanyHoverCard.jsx`, `public/sw.js` | Interactive workspace with chunk preloading & progressive slicing, 5-group menu (**25 tabs**) + contextual sub-nav, 4-group Overview quick-launch hub, unified market-aware live WebSocket price overlay (`useKiteStream`, `useLivePortfolioOverlay`, `optionChainLiveOverlay`), Intraday 5m desk (zoom/pan, OHLCV hover, 10 v5 strategies, confirmed-bar 1:1 parity, MIS charges/ROI Trade Book, 16:00 IST Post-Day Forensics), Live Option Chain desk (live WS overlay + 16:00 IST Next-Day Spot Signals), on-page & topbar Guidebooks (31 pages + 32 sub-guides), 4-tab Data Sources & 7-Gate Audit drawer, Global Cues pre-open monitor, sticky vertical/horizontal tables, `Cmd+K` spotlight launcher, 49-indicator keep/hide UI, 198 company hover cards, Paper Trading signal follow-up, 30-lesson Market Academy, client-side charts/patterns/Monte Carlo/ITR/options math, offline shell cache (`meridian-v11`) |
| **HTTP Gateway, SSE & Auth** | `server.mjs`, `server/middleware.mjs`, `server/auth.mjs`, `server/routes/authRoutes.mjs`, `server/security.mjs`, `server/utils/http.mjs`, `server/utils/kiteTicker.mjs`, `server/utils/indmoneyTicker.mjs` | Security headers, CSP, Brotli/gzip static asset caching with ETag/304 & BREACH-safe API gzip (`attachApiCompression`), symlink-confined static hosting, CSRF checks with normalized `PUBLIC_ORIGIN`, proxy-aware IP extraction (`TRUST_PROXY` / `TRUSTED_PROXY_IPS`), OAuth/GIS/Kite/timing-safe `scrypt`-Admin session cookies, per-user & outbound rate limiting, API metrics telemetry (`125` allowlisted paths), dual-provider SSE live-tick stream multiplexers (`GET /api/kite/stream`), unified DNS-pinned HTTPS client (`requestPinnedHttps`, `postPinnedHttpsJson`, `getPinnedHttpsText`) |
| **Domain API, Kite, INDmoney, Option Chain & Analytics** | `server/routes/*` (15 modules), `server/utils/*` (37 modules) | 125 REST/SSE endpoints, **Zerodha Kite Connect API v3** client & binary WS (`kiteConnect.mjs`, `kiteParsers.mjs`, `kiteTicker.mjs`), **INDmoney REST & Dual-Market IN/US WS** (`indmoneyApi.mjs`, `indmoneyTicker.mjs`), **Live Option Chain & 16:00 IST Next-Day Spot Signals** (`optionChainFetcher.mjs`, `optionChainIndmoney.mjs`, `optionChainNextDay.mjs`), **Intraday 5m Nifty 50 fetcher, WS aggregator & Post-Day Forensics** (`intradayFetcher.mjs`, `intradayWsEngine.mjs`), Global Markets pre-open impact fetcher & WhatsApp alert builder, morning IPO/corporate-actions & YouTube IPO video scanners (`morningEventsRefresher.mjs`, `ipoVideoScanner.mjs`), daily USD/INR FX sync (`fxRateSync.mjs`), EOD indicator sync & 7-gate audit runner (`indicatorSync.mjs`), alert & trailing-stop evaluator (`alertEvaluator.mjs`), WhatsApp Cloud API / Twilio delivery (`whatsappDelivery.mjs`), HKDF+AAD channel secret manager (`channelDelivery.mjs`), VaR/CVaR & crisis stress replays, Year x Month calendar matrix, conviction checklists, breadth / **53-factor custom screener** / pattern scanner / overlap / RRG / backtester, live AMFI NAV & CAS import, paper-trading MTM & signal check-ins (`paperMarketLookup.mjs`), forensic filing scanner, IST scheduler |
| **Data Access Layer** | `db.mjs`, `db/schema.mjs`, `db/connection.mjs`, `db/canonical.mjs`, `db/intraday.mjs`, `db/portfolio.mjs`, `db/portfolioFx.mjs`, `db/marketGlobal.mjs`, `db/instrumentsAndPurge.mjs`, `db/ledgerAssets.mjs`, `db.py`, `db_schema.py` | Dedicated SQLite WAL schema & idempotent migrations (`schema.mjs` & `db_schema.py`: `market_instruments`, `intraday_candles`, `intraday_trade_book`, `ipo_video_analyses`, `user_charts.market`, `watchlist_items` dual PK, `trailing_stops` dual UNIQUE, `global_market_snapshots`), multi-tenant CRUD across **19 DB modules**, canonical hydration (`hydrateWithCanonical`), atomic chart reconciliation & market-scoped lookup, atomic FX revaluation, allowlisted settings sanitization, encrypted backup dump/restore |
| **Python ETL & 7-Gate Audit Workers** | `canonical_indicators.py`, `audit_indicators.py`, `sync_user_portfolio.py`, `portfolio_rebuild.py`, `portfolio_enrichment.py`, `refresh_portfolio_indicators.py`, `portfolio_indicator_feeds.py`, `portfolio_indicator_merge.py`, `update_live_prices.py`, `screener_fundamentals.py`, `yahoo_market_data.py`, `save_ipo_video_analysis.py`, `sync_nifty_indices.py`, `nifty_sync_store.py`, `sync_us_indices.py`, `us_sync_store.py`, `index_sync_common.py`, `index_sync_pipeline.py`, `metrics.py`, `metrics_indicators.py`, `csv_import.py` | Canonical master store & 4 bad-data quarantine guards, 7-Gate Live DB Integrity Auditor, cross-broker holdings merging with `user_state` & `user_charts` key reconciliation, 8-broker CSV parsing, Screener.in TTM parser, Yahoo authenticated crumb session + split-adjusted OHLCV + real ROCE, Bhavcopy split/bonus back-adjustment, IPO video analysis persistence, EOD indicator refresh & canonical parity propagation, live price sync, 29-indicator OHLCV technical engine, and 100-point scoring |

---

## 3. Frontend Architecture (`src/` & `public/`)

The frontend is a React 19 SPA compiled by Vite 6 into `dist/` (`1,848` modules) and served directly by `server.mjs` with Brotli/gzip compression and ETag/304 conditional caching.

### Application Shell, Performance & Code-Splitting

`src/App.jsx` coordinates authentication lifecycle (`useAuthLifecycle`), scoped portfolio view derivation (`usePortfolioView`), unified market-aware live WebSocket overlays (`useKiteStream` + `useLivePortfolioOverlay`), background indicator/FX refresh (`useIndicatorAndFxRefresh`), workspace navigation (`useWorkspaceNav`), global market scoping (`ALL`, `IN`, `US`), keyboard shortcuts (`Cmd+K`/`Ctrl+K` for `CommandPalette`, `/` for `PortfolioSearch`, `Cmd+J` for `PortfolioBot`, `?` for `PageGuidebookDrawer`), and theme/privacy/indicator preferences, delegating domain logic into **23 focused custom hooks** (all async panels & hooks guarded by `useMountedRef` / `useSessionAbort` / sequence counters against unmount and session-switch races) and lazy-loaded route chunks:

- **Load-Time Optimizations:**
  - `src/utils/tabPreloader.js` preloads lazy tab JS chunks on nav-item hover/focus and browser idle time so switching tabs feels instantaneous.
  - `src/hooks/useProgressiveSlice.js` renders large 500-stock tables (Nifty 500, S&P 500, All Holdings) progressively in fast chunks to keep first-paint and scroll latency under 16ms.
  - `src/data/pageGuidesLoader.js` dynamically loads full guidebook prose on demand while keeping lightweight metadata (`pageGuideMeta.js`) in the initial shell.
  - `server/middleware.mjs` serves pre-compressed Brotli (`br`) / gzip buffers for static assets (`1y immutable` on `/assets/*`, `no-cache` + ETag/304 on `index.html`) and BREACH-safe gzip on JSON API payloads >= 1 KiB.
- **Public / Unauthenticated Surfaces:** `LandingPage.jsx` + `LandingLowerSections.jsx` + `LandingHeroPreview.jsx` (also directly previewable when signed in at `/welcome`), `LoginPage.jsx`, `AdminLoginPage.jsx`, and `SharedSnapshotView.jsx` (`/share/:token`) — all equipped with `GuidebookTrigger.jsx`.
- **Navigation Shell (`AppHeader.jsx` + `NavDropdownMenu.jsx`):** Hosts the 5-group top bar with sub-feature deep-link chips (`nav-subchips`), hover+click race protection (`handleMenuToggle`), right-aligned `Wealth & Tax` / `Markets` dropdowns, accented topbar `Guide` pill, `Data Sources` shield trigger (with live 7-Gate verified badge), live USD/INR FX, auto-refresh (`Auto: Off` default / `priceIntervalMin: 0`), unified market-aware **WebSocket live pill (`WS: Off` / `WS: Live`)** showing active provider/markets (Kite IN or INDmoney IN/US), utility icon controls (`Cmd+K`, Queue, Alerts, Account), and the slim 1-click contextual `SectionSubnav` strip.
- **Contextual On-Page Guidebook & 7-Gate Transparency Drawers:**
  - `PageGuideBanner.jsx` + `PageGuidebookDrawer.jsx` + `GuidebookWalkthrough.jsx` + `GuidebookDirectory.jsx`: Contextual walkthrough banner on every page covering all **31 page guidebooks + 32 sub-guides (63 guides)** with interactive persisted checklists, key benefits, pro tips, and searchable directory.
  - `DataSourcesDrawer.jsx` + `DataSourcesAuditTab.jsx` (`src/data/dataSourcesCatalog.js`): **4-tab transparency drawer** (**Integrity Audit (7 Gates)**, **Sources (11 Feeds)**, **Rules (4 Pillars)**, **Formulas (10 References)**) showing canonical master coverage (`1,055` stocks), live 7-Gate health & guarded/quarantined symbol flags, active Kite Connect badge, live USD/INR FX source, latest EOD sync timestamps, admin 1-click *Run live audit*, and *Refresh* trigger.
- **Workspace Router (`TabRouter.jsx`):** Lazy-loads all **25 navigation tabs** plus 3 utility views (`learn`, `profile`, `admin`), passing `userSettings.hiddenIndicators`, `userSettings.scoringProfile`, live WebSocket ticks/status, and `subTabJump` / `onActiveSubTabChange` down to multi-tab views.
- **Global Overlays (`WorkspaceOverlays.jsx`):** Hosts `CommandPalette.jsx` (`Cmd+K` opaque spotlight launcher), `PageGuidebookDrawer.jsx`, `DataSourcesDrawer.jsx`, slide-over `StockDrawer.jsx` (composed of `StockDrawerSummary`, `StockDrawerAnalysis`, `StockDrawerActions`, `DcfCalculatorPanel`, `TranchePlannerPanel`, `ConvictionChecklistPanel`, `PositionSizerAndJournal`, and `FilingVaultPanel`), `ChartModal.jsx`, `PortfolioBot.jsx`, `OnboardingWizard.jsx` + `BrokerConnectView.jsx` + `KiteConnectPanel.jsx` + `IndmoneyConnectPanel.jsx`, `PurgeDataModal.jsx`, and `CompareShareModal.jsx`.
- **Cross-Cutting UI Primitives:**
  - `IndicatorCustomizer.jsx` & `IndicatorCells.jsx`: Reusable keep/hide visibility panel and shared table header/cell renderers backed by the 49-indicator registry (`src/utils/indicatorCatalog.js` over `indicatorFundamentals.js` & `indicatorTechnicals.js`) with source/quality provenance badges.
  - `CompanyHoverCard.jsx`: Portal-rendered, viewport-clamped hover card (160ms hover-intent delay, keyboard focus support) backed by `src/utils/companyProfiles.js` (**198 curated India/US business profiles** + 3-tier non-fabricated resolver).
  - `InfoTip.jsx`: Portal-rendered indicator tooltip backed by `src/utils/indicators.js` (100% coverage across all 49 indicators).
  - **Sticky Tabular System (`src/styles/tables.css` & `themes.css`):** Every `.table-wrap` uses `border-collapse: separate` with sticky vertical `thead` + `thead th` (`top: 0`), sticky horizontal first/Symbol column (`left: 0`), dual-sticky checkbox + Stock column mode (`table.table-sticky-col2`), and opaque light/dark surface tokens.

### Restructured Navigation Taxonomy (`NAV_GROUPS`)

Defined in `src/utils/portfolioScope.js`, the top navigation organizes all **25 workspace tabs** into 5 logical menus (+ 3 standalone views: `Learn`, `Profile`, `Admin`) with direct sub-feature deep-links:

| Nav Group | Workspace Tabs | Integrated Sub-Panels & Capabilities |
| :--- | :--- | :--- |
| **Portfolio** (6) | `overview`, `holdings`, `brief`, `watchlist`, `queue`, `alerts` | KPIs, **Global Cues pre-open strip** (`GlobalCuesStrip`), **Proportional Treemap Heatmap**, **Deploy Fresh Cash smart allocator**, sector bars & **4-group Quick Launch hub** (`OverviewQuickLaunch`) on overview; full India/US holdings + live Kite/INDmoney WS prices + sticky headers/Symbol + company hover cards + smart screens; AM/Mid-Day/Closing daily brief; dual-market tracked ideas, target prices & **8-pt Conviction Checklists**; Kite basket action queue; market-scoped price/RSI/pattern alerts & dynamic ATR trailing stops |
| **Research** (5) | `fundamentals`, `technicals`, `compare`, `losers`, `sectors` | **20 Fundamental** ratios & **Custom 100-Point Scoring Profiles** (`ScoringProfileBar`: 5 presets + 6-pillar sliders), **29 Technical** indicators & 16-pattern overlays, per-view keep/hide `IndicatorCustomizer`, 5-stock canonical `IN:`/`US:` compare with **Rebased-100 / RS Ratio Chart** & **DCF/Reverse-DCF rows**, loss analyzer with Tiers A–D, IPO stub isolation & USD/INR stop-loss inputs, sector medians (`table-sticky-col2`), plus **DCF / Reverse-DCF**, **3-Tranche Pyramid**, **Conviction Checklist**, and Filing Forensic Vault in `StockDrawer` |
| **Risk & Labs** (3) | `analytics`, `intelligence`, `pulse` | 1Y equity curve, **Year × Month Returns Calendar Matrix**, **Nifty X-Ray**, **Portfolio VaR / CVaR & 6 Historical Crisis Stress Scenarios**, 14x14 correlation & Rebalancer; **What-If Shocks**, **5-Factor Style Exposure & Brinson Attribution**, Tradebook, **Edge & Behavior (Disposition Effect)**, **Paper Trading Lab with Signal Follow-Up & Weekly/Monthly P&L Check-ins**, **Black-Scholes Options & Beta Crash Hedge**, XIRR & Style Box; weekly Health Score, curated News Feed & Insider/Pledge log |
| **Wealth & Tax** (3) | `networth`, `tax`, `wealth` | Multi-asset net worth + **Live AMFI MF NAV Sync (`portal.amfiindia.com`), CAS Importer, Regular-vs-Direct Drag, FD Ladder & Stock-Fund Overlap X-Ray**; **LTCG Crossover Countdown & ₹1.25L Tax-Gain Harvester**, **India ITR Schedule 112A & US Schedule FA / Form 67**, **Split/Bonus/Demerger Lot Adjuster**, **12-Month Dividend Calendar (YoC & Ex-Dates)**, FX attribution; Goals, **1,000-Path Monte Carlo & FIRE Planner**, SIPs & Household PAN LTCG roll-up |
| **Markets** (8) | `globalcues`, `intraday`, `optionchain`, `indices`, `ipos`, `actions`, `earnings`, `holidays` | **Global Cues (India Pre-Open Impact)** tracking 23 global feeds + 3 Indian benchmarks with composite gap projection, sector impact map & **WhatsApp morning alert controls**; **Intraday 5m Desk** (`IntradayTab`) for Nifty 50 with **15-day history**, realtime Kite WS 5m aggregation, confirmed-bar 1:1 parity, zoom/pan, OHLCV hover, **10 v5 strategies**, real-time MIS Brokerage/Tax & ROI Trade Book, and **16:00 IST Post-Day Forensic Analysis** (`IntradayPostDayAnalysis`); **Live Option Chain Desk** (`OptionChainTab`) for **NIFTY 50 & BANKNIFTY** with dual-provider live WS overlay, IV/Greeks/GEX/Max Pain/OI Walls & **16:00 IST Next-Day Spot Signals**; Nifty 50/100/500 & US Nasdaq 100/S&P 500 with **Market-Cap Treemap Heatmaps**, customizable 49-indicator columns, **Breadth & Regime**, **53-Factor Custom Screener**, 500-stock Pattern Scanner, **Sector RRG**, **1Y Backtester**; India/US IPOs (14-day closed retention + YouTube IPO video analyses), corporate actions, earnings beat/miss log, NSE/BSE & NYSE/NASDAQ holiday schedules |
| **Standalone Views** (3) | `learn`, `profile`, `admin` | **30-Lesson Market Academy** (`src/components/learn/*`, `src/data/learn/*`) with SVG visuals, live portfolio examples, quizzes & 46-term glossary; Profile + Theme/Accent + **Zerodha Kite Connect, INDmoney API & Brokers** + **Custom Scoring** + **49-Indicator Visibility** + **IST Scheduler** + **WhatsApp (Meta Cloud API / Twilio), Telegram & Webhooks** + encrypted backup; Admin user management & daily API telemetry |

### Custom Hooks, Shared Utilities, Data Modules & Modular Stylesheets

- **23 Custom Hooks (`src/hooks/`):** `useAuthLifecycle.js`, `useBrokerActions.js`, `useBusyKeys.js`, `useChartZoom.js`, `useCompareShare.js`, `useEscapeKey.js`, `useIndicatorAndFxRefresh.js`, `useKiteStream.js`, `useLivePortfolioOverlay.js`, `useMarketClock.js`, `useMarketRefresh.js`, `useMountedRef.js`, `usePortfolioView.js`, `useProgressiveSlice.js`, `useSessionAbort.js`, `useStockSelection.js`, `useSyncedSubTab.js`, `useThemeAndSettings.js`, `useTransientFlag.js`, `useUserState.js`, `useWatchlist.js`, `useWorkspaceData.js`, `useWorkspaceNav.js`.
- **62 Utility Modules (`src/utils/`):**
  - Core primitives, preloading, live ticks & scoping: `safePrimitives.js` (`optNum`, `safeNum`, `safePositiveFx`, `ownGet`), `format.js`, `api.js`, `portfolioScope.js`, `marketClock.js`, `tabPreloader.js`, `liveTickOverlay.js` (barrel over `portfolioLiveOverlay.js` & `intradayLiveOverlay.js`).
  - Intraday 5m desk, post-day forensics & chart zoom: `intradayConstants.js`, `intradayIndicators.js`, `intradayStrategies.js`, `intradayPostDayAnalysis.js`, `intradayChartGeom.js`, `chartZoom.js`.
  - Option Chain analytics, live WS overlay & Next-Day signals: `optionChainAnalytics.js`, `optionChainLiveOverlay.js`, `optionChainNextDaySignals.js`, `optionChainFormat.js`.
  - Indicators & profiles: `indicatorCatalog.js` (barrel over `indicatorFundamentals.js` & `indicatorTechnicals.js`), `indicators.js`, `companyProfiles.js` (198 profiles).
  - Global cues & paper signal analytics: `globalCuesModel.js`, `globalCuesSectors.js`, `globalCuesAlertText.js`, `paperSignalAnalytics.js`.
  - Valuation, factors & risk: `valuationAndFactors.js` (barrel over `dcfValuation.js`, `factorAttribution.js`, `varAndStress.js`, `scoringProfiles.js`), `optionsMath.js`, `xirr.js`.
  - Planning, tax & retirement: `planningMath.js`, `planningAdvanced.js` (barrel over `executionPlanning.js`, `visualAnalytics.js`), `cashDeployment.js`, `tranchePlanner.js`, `ltcgHarvest.js`, `checklistSpec.js`, `advancedAnalytics.js`, `retirementAndMonteCarlo.js`, `taxCompliance.js` (barrel over `taxSchedule112A.js`, `taxScheduleFA.js`, `dividendCalendar.js`), `sectorHelpers.js`.
  - Charts, compare & AI bot: `chartMath.js`, `chartPatterns.js` (over `chartPatternMath.js` & `chartPatternShapes.js`), `compareBasics.js`, `compareExport.js`, `compareCanvasRenderer.js`, `portfolioBot.js` (over `portfolioBotHelpers.js` & `portfolioBotScreens.js`).
- **17 Data Modules (`src/data/`):** `dataSourcesCatalog.js`, `globalCuesCatalog.js`, `intradayStrategyCatalog.js`, `landingData.js`, `screenerPresets.js`, `pageGuideMeta.js`, `pageGuidesLoader.js`, `pageGuides.js` (barrel over `pageGuidesCore.js`, `pageGuidesAdvanced.js`, `pageGuidesWealth.js`, `pageGuidesMarkets.js`), `learnContent.js` (barrel over `learn/{beginnerLessons,intermediateLessons,advancedLessons,glossary}.js`).
- **21 Modular Stylesheets (`src/styles/`):** `app.css` (manifest), `base.css`, `tables.css`, `header-nav.css`, `overlays-widgets.css`, `auth.css`, `market-and-actions.css`, `landing.css`, `landing-sections.css`, `features-workspace.css`, `workspace-responsive-profile.css`, `features-advanced.css`, `features-global-cues.css`, `features-intraday.css`, `features-option-chain.css`, `themes.css`, `features-research.css`, `features-learn-bot.css`, `features-bot-onboarding.css`, `guidebook.css`, `guidebook-banner.css`.

### PWA Offline Boundaries (`public/sw.js` — `meridian-v11`)

- **Hashed Vite assets & icons:** Cache-first under `meridian-v11` (evicting legacy caches on activate).
- **Zero authenticated API caching (`SAFE_GET_APIS = []`):** Because every `/api/*` endpoint in Meridian requires an authenticated session, **zero** API responses are cached offline. All `/auth/`, `/api/`, and `/share/` requests bypass CacheStorage completely, and logout/sign-in dispatch `CLEAR_CACHE` to wipe cached shell entries.

---

## 4. Backend HTTP Server, Dual-Provider WebSockets/SSE & API Architecture

`server.mjs` bootstraps the HTTP server, delegates middleware, compression & static serving to `server/middleware.mjs`, launches the in-process IST scheduler (`startScheduler()`), gracefully shuts down both WebSocket tickers on exit (`stopKiteTicker()`, `stopIndmoneyTicker()`), and routes requests across **15 domain route modules**.

### Request Processing Pipeline

```mermaid
flowchart LR
    Req["Incoming HTTP Request"] --> Headers["Baseline Security Headers (nosniff, DENY, Referrer, Permissions, CORP)"]
    Headers --> UrlCheck["URL & Origin Validation (Reject // or origin mismatch)"]
    UrlCheck --> OAuthCheck{"/auth/* OAuth or Kite Callback?"}
    OAuthCheck -->|"Yes"| OAuthHandler["server/auth.mjs (GitHub, LinkedIn, Kite Connect OAuth)"]
    OAuthCheck -->|"No"| ApiCheck{"Starts with /api/?"}
    ApiCheck -->|"No"| StaticSPA["Static Asset / SPA Fallback (Symlink-confined + Brotli/Gzip + ETag/304 + CSP)"]
    ApiCheck -->|"Yes"| ApiPre["no-store + BREACH-safe API Gzip (skipped on SSE/auth/backup) + api_metrics (125 KNOWN_API_PATHS)"]
    ApiPre --> CsrfCheck{"Mutating Method?"}
    CsrfCheck -->|"Yes"| CsrfGuard["Enforce Normalized Origin / Referer / Sec-Fetch-Site + application/json"]
    CsrfCheck -->|"No"| PublicCheck{"Public Endpoint? (/api/share, /api/auth/*)"}
    CsrfGuard --> PublicCheck
    PublicCheck -->|"Yes"| PublicRoute["Public Auth or Redacted Share Handler"]
    PublicCheck -->|"No"| AuthGate["Verify HMAC-SHA256 Session Cookie + pwv + Revocation Check"]
    AuthGate -->|"401"| Reject["401 Authentication Required"]
    AuthGate -->|"Valid sub"| DomainRouter["Dispatch across 15 Domain Route Modules"]
```

### API Surface Catalog (125 Allowlisted `/api/*` Paths + 6 `/auth/*` Routes)

| Module | File | Key Endpoints |
| :--- | :--- | :--- |
| **Auth, OAuth & Kite Login** | `server/routes/authRoutes.mjs`, `server/auth.mjs` | `GET /api/auth/me`, `POST /api/auth/{google,admin,logout}`, `GET /auth/{github,linkedin}` & callbacks, `GET /auth/kite/{login,callback}` |
| **Account & Backup** | `server/routes/account.mjs` | `GET/PUT/POST /api/profile` (incl. `settings.hiddenIndicators`, `scoringProfile`, `priceIntervalMin`), `GET /api/capabilities`, `GET /api/data/stats`, `POST /api/data/purge` (invalidates `patternsCache`), `POST /api/backup/{export,restore}` |
| **Brokers, Kite & INDmoney** | `server/routes/brokers.mjs` | `GET /api/brokers`, `POST /api/brokers/{import-csv,sync-mcp,disconnect}`, `GET /api/brokers/sample-csv`, `GET /api/kite/{status,stream}` (unified Kite/INDmoney market-aware SSE), `POST /api/kite/{config,session,disconnect,sync-holdings}`, `GET /api/indmoney/status`, `POST /api/indmoney/{token,disconnect,sync-holdings}`, legacy `/api/zerodha/*` |
| **Portfolio & Patterns** | `server/routes/portfolio.mjs` | `GET /api/portfolio`, `/api/losers`, `/api/chart` (market-scoped via `resolveUserChartForMarket`), `/api/patterns` (`buildUserPatternsMap` with canonical `IN:`/`US:` keys), `GET/POST /api/state` |
| **Watchlist** | `server/routes/watchlist.mjs` | `GET/POST/PUT/DELETE /api/watchlist` (dual-market `(sym, market)` keys + `patternsCache` invalidation), `POST /api/watchlist/fetch` |
| **Global Cues** | `server/routes/globalCues.mjs` | `GET /api/market/global-cues`, `POST /api/market/global-cues/refresh`, `POST /api/market/global-cues/send-whatsapp` |
| **Intraday 5m Desk & Forensics** | `server/routes/intraday.mjs` | `GET /api/market/intraday`, `GET /api/market/intraday/stock`, `POST /api/market/intraday/refresh`, `GET /api/market/intraday/tradebook`, `POST /api/market/intraday/tradebook/clear`, `GET /api/market/intraday/post-day-analysis` |
| **Option Chain & Next-Day Signals** | `server/routes/optionChain.mjs` | `GET /api/market/option-chain`, `POST /api/market/option-chain/refresh`, `GET /api/market/option-chain/next-day-signals`, `POST /api/market/option-chain/next-day-signals/refresh` |
| **Market, FX, IPO Videos & 7-Gate Audit** | `server/routes/market.mjs` | `GET /api/prices/status`, `POST /api/prices/refresh`, `GET /api/market/fx`, `POST /api/market/fx/refresh`, `GET /api/market/indicators/{status,health}`, `POST /api/market/indicators/{refresh,audit}`, `GET /api/instruments/search`, `GET/POST /api/ipos{,/refresh,/videos,/videos/scan}`, `GET/POST /api/corporate-actions{,/refresh}` |
| **Indices, Breadth & Screener** | `server/routes/indices.mjs` | `GET /api/indices`, `/stock`, `/us`, `/us/stock`, `/xray`, `/scanner`, `/upgrades`, `/rotation`, `/breadth`, `POST /api/indices/{refresh,us/refresh,backtest,screener}` |
| **Analytics & Risk** | `server/routes/analytics.mjs` | `GET /api/analytics/{risk,overlap}`, `GET/POST /api/analytics/snapshots`, `/alerts{,/auto,/evaluate,/toggle}`, `/trailing-stops`, `/targets`, `/saved-views` (`screen`, `watchlist`, `custom_screen`), `/tax-lots`, `POST /api/analytics/tax-lots/adjust-action`, `/journal`, `/earnings`, `/assets` |
| **Labs, Paper, Scheduler & AMFI** | `server/routes/labs.mjs` | `GET/POST/DELETE /api/labs/paper`, `POST /api/labs/paper/{order,close,checkin}`, `DELETE /api/labs/paper/trade`, `GET/POST/DELETE /api/labs/filings`, `GET/POST/DELETE /api/labs/checklists`, `GET/POST /api/wealth/scheduler`, `POST /api/wealth/scheduler/run`, `GET /api/wealth/amfi/search`, `POST /api/wealth/amfi/sync`, `POST /api/wealth/cas/import` |
| **Wealth & Sharing** | `server/routes/wealth.mjs` | `GET/POST/DELETE /api/wealth/{trades,cashflows,goals,sips,family,news,deals,channels,shares}`, `POST /api/wealth/{sips/toggle,import-tradebook,channels/send}`, `GET /api/share` (public redacted snapshot) |
| **AI Assistant & Admin** | `server/routes/assistant.mjs`, `server/routes/admin.mjs` | `POST /api/assistant/{ask,deep}`, `GET /api/admin/{users,export-csv,api-metrics}`, `POST /api/admin/users/delete` |

### Dual-Provider WebSocket-to-SSE Architecture (Kite Connect v3 + INDmoney IN/US)

```mermaid
flowchart LR
    KiteOAuth["Zerodha Kite Login (/auth/kite/login -> /auth/kite/callback)"] -->|"SHA-256 checksum exchange"| KiteREST["server/utils/kiteConnect.mjs (enc:v2: encrypted token in meta)"]
    IndTok["INDmoney Token (INDMONEY_API_TOKEN / Profile)"] -->|"JWT verify"| IndREST["server/utils/indmoneyApi.mjs (IN + US REST & NFO)"]
    KiteREST -->|"Daily session (until 06:00 IST)"| KiteTicker["server/utils/kiteTicker.mjs (wss://ws.kite.trade · Binary 8B/28-32B/44B/184B)"]
    IndREST -->|"Daily session (until 07:00 IST)"| IndTicker["server/utils/indmoneyTicker.mjs (RFC 6455 TLS WS · ws-prices.indstocks.com + api.indmoney.com)"]
    KiteTicker -->|"500ms Coalescer (<=2,500 tokens; OC:* isolated from intradayWsEngine)"| SSE["Unified Market-Aware SSE: GET /api/kite/stream"]
    IndTicker -->|"500ms Coalescer (delta subscribe/unsubscribe + stale OC:* eviction)"| SSE
    SSE -->|"Auto Kite <-> INDmoney US handoff across 15:35 & 09:00 IST"| BrowserHook["src/hooks/useKiteStream.js"]
    BrowserHook -->|"liveTickOverlay.js + optionChainLiveOverlay.js"| LiveUI["Live IN/US Holdings · Watchlist · Intraday 5m (Confirmed-Bar Parity) · Live Option Chain"]
```

- **Global Rate-Limit Pacer:** `scheduleKiteHistoricalSlot` enforces a global abortable `360ms` slot gap (`<= 2.77 req/s`, safely under Zerodha's `3 req/s` historical API cap) shared across intraday 5-minute pulls, Option Chain `prevOi` hydration, and 1-year daily candle refreshes; quote batch requests enforce a `1,050ms` chunk gap (`<= 1 req/s`).
- **Kite Binary Frame Decoder & Option Chain Isolation:** `decodeKiteBinaryPacket` decodes big-endian binary WebSocket frames with zero dependencies (`8B` LTP, `28/32B` Index, `44B` Quote, `184B` Full including `oi` at `+48`, `exchangeTs` at `+60`, `bid` at `+68`, `ask` at `+128`), keeps up to `2,500` tokens subscribed, and separates `latestNiftyTokens`/`latestNiftySyms` (pure Nifty 50 equities for `intradayWsEngine`) from `latestPublicTokens` (Nifty 50 + Option Chain `OC:*` contracts for SSE delivery).
- **INDmoney Dual-Market RFC 6455 TLS Client (`indmoneyTicker.mjs`):** Connects over DNS-pinned TLS 1.2+ to `wss://ws-prices.indstocks.com/api/v1/ws/prices` (India equities, NIDX spot/VIX, and NFO `full`-mode options/futures) and `wss://api.indmoney.com/global/api/v1/ws/prices` (US equities scaled live to INR with `US:` keys), computes exact subscribe/unsubscribe deltas via `computeIndmoneySubscriptionDiff`, evicts stale `OC:*` cached ticks on symbol/expiry switches, and tears down idle upstream sockets after `15s`.
- **Market-Aware Routing & Seamless Provider Handoff:** `/api/kite/stream` and `/api/kite/status` prioritize Kite during NSE hours (`09:00–15:35 IST`), fall back to INDmoney for India when Kite is inactive, and route to INDmoney for US live equities when US markets are active (`preopen`/`open`/`afterhours`) and NSE is closed. `useKiteStream` automatically connects at `09:00 IST` (respecting manual toggles) and seamlessly reconnects `/api/kite/stream` to hand off between Kite (IN) and INDmoney (US) across `15:35 IST` and `09:00 IST`.

### Server Timeouts, Compression, Caching & Telemetry

- **HTTP Timeouts:** `headersTimeout = 15s`, `keepAliveTimeout = 10s`, `requestTimeout = 180s`.
- **Compression & Caching:** Static assets use `staticBufferCache` (max 96 entries, Brotli quality 5 / gzip level 6) with ETag/304 conditional responses; API JSON responses >= 1 KiB use BREACH-safe gzip (`SKIP_API_COMPRESS_PREFIXES` skips SSE streams, auth, share, backup, and CSV downloads).
- **Content-Aware Caching:** Canonical instrument map (`getCanonicalInstrumentMapRef` keyed by SQLite `PRAGMA data_version`), intraday evaluation cache (`intradayEvalCache` + `intradayStateToken` keyed by live 5m bar bucket for instant bar-close rollover), Option Chain short-lived response cache (15s TTL), market breadth, 500-stock scanner, RRG sector rotation, `patternsCache` (invalidated on purge/import/disconnect/delete/watchlist updates via `userCacheCleanup.mjs`), and AMFI scheme catalog (6h TTL) memoize results and auto-invalidate on data changes.
- **Cardinality-Safe Telemetry:** Non-`OPTIONS` API responses log into `api_metrics` (`res.on('finish')`); unlisted or 404 paths collapse to `/api/* (unknown)`.

---

## 5. Core Analytical, Intraday, Option Chain, Automation & AI Engines

### Shared Isomorphic Analytical & Indicator Engines (`src/utils/` — 62 Modules)

| Engine | Module(s) | Capabilities |
| :--- | :--- | :--- |
| **Safe Numeric & Lookup Primitives** | `safePrimitives.js` | Shared `optNum`, `safeNum`, `safePositiveFx`, and `ownGet` rejecting booleans, empty strings, `NaN`, `±Infinity`, and prototype-chain keys across frontend and backend engines |
| **Intraday 5m Strategies, Post-Day Forensics & Zoom** | `intradayConstants.js`, `intradayIndicators.js`, `intradayStrategies.js`, `intradayPostDayAnalysis.js`, `intradayChartGeom.js`, `chartZoom.js` | Pure deterministic evaluation of **10 walk-forward optimized v5 Nifty 50 intraday strategies**, 15-day IST window pruning (`09:15–15:25`), strict `confirmedBarsOnly` 1:1 Scanner/Chart/Trade Book parity, Zerodha MIS brokerage & statutory tax calculator (`computeIntradayTradeCosts`), trade-book lifecycle (`OPEN` / `TARGET` / `TRAIL` / `STOP` / `REVERSED` / `CLOSED 15:20`), Post-Day Forensic Analysis (`buildIntradayPostDayAnalysis`), SVG coordinate geometry, and wheel/button/pinch zoom & pan math |
| **Option Chain Analytics, Live WS Overlay & Next-Day Signals** | `optionChainAnalytics.js`, `optionChainLiveOverlay.js`, `optionChainNextDaySignals.js`, `optionChainFormat.js` | Analytical Black-Scholes IV & Greeks (Delta/Gamma/Theta/Vega), Max Pain, OI Walls, Dealer Net GEX, PCR & Buildup classification (`LB`/`SB`/`SC`/`LU`), pure immutable live WebSocket tick overlay (`applyLiveTicksToOptionChain`), Markdown report export, and post-close (`16:00 IST`) Dual-Index Next-Day Spot Signal generator |
| **Live Dual-Market WebSocket Overlay** | `liveTickOverlay.js`, `portfolioLiveOverlay.js`, `intradayLiveOverlay.js` | Pure immutable overlays (`applyLiveTicksToPortfolio`, `applyLiveTicksToWatchlist`, `applyLiveTicksToIntraday`, `applyLiveTicksToTradeBook`) folding real-time NSE/BSE & `US:` ticks into portfolio aggregates, watchlist LTPs, active 5m candles (confirmed-bar parity), and live Trade Book MTM/SL/Target/15:20 settlements |
| **49-Indicator Catalog & Visibility** | `indicatorCatalog.js`, `indicatorFundamentals.js`, `indicatorTechnicals.js`, `indicators.js` | Single source of truth shared by frontend UI and `db/connection.mjs`: **20 Fundamental** indicators (11 stored incl. NPM + 9 exact algebraic derivations: PEG, Earnings Yield, EPS, BVPS, Graham Number, Graham MoS %, P/E÷ROE, Op. Leverage Spread, Div. Payout Ratio capped at 200%), **29 Technical** indicators, presets per category, provenance badge helpers, and allowlist `sanitizeHiddenIndicators()` |
| **Company Business Profiles** | `companyProfiles.js` | **198 curated India** (Nifty 100 + ETFs) & **US** (Nasdaq 100 / S&P 500) business descriptions + 3-tier non-fabricated resolver prioritizing bespoke holding summaries |
| **Global Cues & Pre-Open Impact** | `globalCuesModel.js`, `globalCuesSectors.js`, `globalCuesAlertText.js` | Deterministic 23-feed global scoring engine applying inverse polarity for Brent crude, USD/INR, DXY, US 10Y & VIX; estimates Nifty opening gap %, points & confidence; computes sector impact tilt and formats WhatsApp alert copy |
| **Paper Signal Follow-Up Analytics** | `paperSignalAnalytics.js` | Tracks Buy/Sell signal paper trades from entry date & price, records weekly/monthly check-ins, evaluates signal accuracy (right vs. wrong), and computes realized/unrealized P&L attribution by signal tier |
| **Valuation, Factors & Custom Scoring** | `dcfValuation.js`, `factorAttribution.js`, `varAndStress.js`, `scoringProfiles.js` | DCF & Reverse-DCF intrinsic calculators (guarding ETFs and `"Neg (loss)"` / distorted P/E against fabricated EPS); 5-Factor style exposures (`$T/$B/$M/L Cr/Cr` size parsing + bank/NBFC vs. asset manager/payment network parity) & Brinson attribution; parametric/historical VaR/CVaR & 6 crisis replays; **5-preset / 6-pillar scoring profiles** with exact Balanced `20/20/10/10 + 16/24` continuity (`0`-pt drift vs `metrics.score_stock`), guaranteed `fundMax + techMax === 100`, negative-NW `pBs = 0` guard, ETF neutral baseline, and governance caps |
| **Behavioral, Monte Carlo, FIRE & Planning** | `advancedAnalytics.js`, `retirementAndMonteCarlo.js`, `executionPlanning.js`, `visualAnalytics.js`, `cashDeployment.js`, `tranchePlanner.js`, `ltcgHarvest.js` | Disposition effect & expectancy diagnostics; deterministic 1,000-path Mulberry32/GBM Monte Carlo cone; FIRE/Coast-FIRE solver; Regular-vs-Direct MF drag & FD ladder; LTCG crossover countdown & ₹1.25L annual tax-gain harvester; fresh cash allocator & 3-tranche entry/exit planner; rebased-100 RS overlay & treemap squarify layout |
| **India ITR 112A, US Schedule FA & Dividends** | `taxSchedule112A.js`, `taxScheduleFA.js`, `dividendCalendar.js` | FY-wise Schedule 112A & Section 111A (Budget 2024 split, Section 70 loss netting, ₹1.25L exemption, Jan 31, 2018 grandfathering FMV, Sec 211 Advance Tax); Calendar-year US Schedule FA Table A3 & Form 67 DTAA 25% WHT credit; dual-market isolated 12-month dividend calendar with YoC & ex-date alerts |
| **Options Payoff, Patterns, XIRR & Bot** | `optionsMath.js`, `chartPatterns.js`, `chartPatternMath.js`, `chartPatternShapes.js`, `xirr.js`, `portfolioBot.js`, `portfolioBotHelpers.js`, `portfolioBotScreens.js` | Analytical Black-Scholes pricing + Greeks, Covered Call / Protective Put / Collar payoff curves, beta-weighted Nifty/QQQ crash hedge; 16 chart formations; Newton-Raphson + bisection XIRR; deterministic dual-market NL Q&A engine with canonical `IN:`/`US:` keys, `.IN`/`.US` + trailing-dot tokenization, per-ticker disambiguation, `GENERIC_FIRST_WORDS` guard, and single-stock vs. dual-market comparison detection |

### Intraday 5-Minute Nifty 50 Desk Architecture

- **Realtime Kite WebSocket 5m Aggregation & 15-Day History (`server/utils/intradayWsEngine.mjs`, `server/utils/intradayFetcher.mjs`, `db/intraday.mjs`):**
  - Streams official **Zerodha Kite Connect Binary WebSocket (`wss://ws.kite.trade`)** ticks across all **50 Nifty 50** stocks in real time during NSE sessions (`09:15–15:35 IST`), aggregating live ticks directly into exact NSE 5-minute OHLCV buckets (`ts % 300 === 0`, `09:15–15:25 IST`, folding `15:30` closing ticks into `15:25`) with real incremental bar volume deltas and zero interim partial candles, flushing to SQLite every 10s + immediately on 5m bar rollover, with 15-minute REST reconciliation (falling back to 2-minute pinned Yahoo `range=1mo` pulls when Kite is inactive).
  - Retains **15 IST trading days** (`INTRADAY_MAX_DAYS = 15`, `~1,125` 5m bars/stock) via `lookbackDays: 25` Kite historical fetches to power strictly causal **EMA(200)**, **5-day Daily EMA**, **Central Pivot Range (CPR TC/BC/Width)**, **5-day ADR%**, **10-day Time-of-Day Slot RVOL**, **VWAP ±σ**, and **cross-sectional Nifty 50 breadth (`% > VWAP`)**.
- **10 Walk-Forward Optimized v5 Intraday Strategies (`src/utils/intradayStrategies.js`, 64D Official Kite Validated):**
  1. `alpha_consensus` — *Institutional Alpha Consensus* (default 6-pillar flagship: Gap-Fill + TTM Squeeze + Tight CPR + VWAP Reclaim + 15m-HTF SuperTrend + Tight MACD, per-pillar runner exits)
  2. `trend_sniper` — *Trend & Squeeze Sniper* (low-drawdown 5-pillar trend & volatility composite, zero gap-shock exposure)
  3. `gap_fill_reversion` — *Opening Gap-Fill Mean Reversion* (09:20–10:15, mega-gap guard, Nifty 15m momentum, runner exits)
  4. `ttm_squeeze_break` — *TTM Volatility Squeeze Breakout* (Bollinger inside Keltner `< 3.2×ATR` squeeze release + EMA200 + Daily EMA5 + Slot RVOL)
  5. `supertrend_rsi` — *SuperTrend (10,3.5) + 15m HTF* (causal 15-min EMA8/21 trend alignment + EMA200 + Daily EMA5 + Breadth 52/48)
  6. `vwap_ema` — *VWAP Fair-Value Reclaim + EMA200* (Slot RVOL + Breadth)
  7. `opening_drive_30m` — *CPR Structural Breakout + Daily Trend* (Tight `CPR <= 0.55%` + Breadth 56/44 + ADR <= 85%)
  8. `orb_15m` — *15-Min ORB Failure Trap (Stop-Hunt)* (fades failed 15m ORB breakouts aligned with Daily EMA5 + Breadth + Nifty 15m Mom)
  9. `ema_macd_cross` — *Early MACD Signal + VWAP + RVOL* (Breadth 54/46 + Slot RVOL >= 1.1x + ADR <= 85%)
  10. `bb_rsi_reversion` — *Range-Regime BB + VWAP-SD Reversion* (neutral tape 35–65% breadth, ADX <= 30)
- **Confirmed-Bar 1:1 Parity, Interactive Chart, MIS Trade Book & 16:00 IST Post-Day Forensics:**
  - `evaluateIntradayStrategy(..., { confirmedBarsOnly: true })` (used across `intradayFetcher.mjs`, `intradayLiveOverlay.js`, and `buildTradeBookEntriesForDay`) ensures new entries and reversals fire **only** after a 5-minute bar closes (`b.ts + 300 <= nowSec`), while already-confirmed open trades still track live intra-bar Stop-Loss, Target, `15:20 IST` auto-settlement, and real-time mark-to-market P&L. `intradayEvalCache` and `intradayStateToken` key on the active 5m bar bucket during live NSE hours for instant bar-close rollover.
  - `IntradayChart.jsx` supports `1D / 3D / 5D / 10D / 15D` viewports (defaulting cleanly to `3D`), `EMA 200` & `CPR` overlays, previous-day session separators, wheel/button/2-finger pinch zoom & pan (`useChartZoom.js`), and interactive OHLCV + IST datetime hover tooltips.
  - `IntradayTradeBook.jsx` + `IntradayTradeBookKpis.jsx` persist confirmed `BUY` / `SELL` signals in `intraday_trade_book`, stream real-time paise/seconds/MTM updates, compute **Zerodha MIS brokerage & statutory taxes** (STT, NSE Txn+IPFT, SEBI, GST, Stamp Duty) with Gross/Net P&L & invested/ROI KPIs, auto-settle open trades at **15:20 IST**, and purge prior-day records every morning at **08:30 IST** alongside `IntradayPostDayAnalysis.jsx` (which unlocks 30m post-close at **16:00 IST** with a 10-strategy same-day comparison scoreboard).

### Server-Side Analytical, Kite, INDmoney, Option Chain & Automation Engines (`server/utils/` — 37 Modules)

| Engine | Module(s) | Capabilities |
| :--- | :--- | :--- |
| **Zerodha Kite Connect & Binary WS** | `kiteConnect.mjs`, `kiteParsers.mjs`, `kiteTicker.mjs` | Official Kite Connect API v3 auth/exchange, encrypted credential/session store, paced REST client (`360ms` historical / `1,050ms` quotes), holdings/cash sync, zero-dependency binary WebSocket parser & SSE stream multiplexer (`GET /api/kite/stream`, Option Chain `OC:*` tokens isolated from `intradayWsEngine`) |
| **INDmoney REST & Dual-Market IN/US WS** | `indmoneyApi.mjs`, `indmoneyTicker.mjs` | INDmoney / INDstocks JWT session manager, IN/US instrument maps, full quotes (with `depth`/`oi`), holdings/funds sync, and zero-dependency RFC 6455 TLS WebSocket client for India (`ws-prices.indstocks.com` equity/NIDX/NFO) & US (`api.indmoney.com`) with delta subscribe/unsubscribe diffing |
| **Live Option Chain & 16:00 IST Next-Day Signals** | `optionChainFetcher.mjs`, `optionChainIndmoney.mjs`, `optionChainNextDay.mjs` | Dual-provider (Kite NFO / INDmoney NFO+NIDX) live NIFTY 50 & BANKNIFTY Option Chain fetcher, background `prevOi` EOD hydration, live `full+quote` WebSocket strike registration, cached fallback snapshots, and automated **16:00 IST** post-close Dual-Index Next-Day Spot Signal generator |
| **Intraday 5m Desk Fetcher & WS Engine** | `intradayFetcher.mjs`, `intradayWsEngine.mjs`, `yahooHosts.mjs` | Single-flight Nifty 50 5-minute OHLCV puller (Kite Connect `lookbackDays: 25` primary, DNS-pinned Yahoo `range=1mo` fallback), 15-day rolling retention, real-time Kite WebSocket 5m tick aggregation & SQLite flush, confirmed-bar cached 10-strategy v5 evaluation, Trade Book sync, and **16:00 IST** Post-Day Analysis payload builder |
| **Morning IPO/Corporate Actions & YouTube IPO Scanner** | `morningEventsRefresher.mjs`, `ipoVideoScanner.mjs` | Automated **07:00 IST** morning IPO calendar & corporate actions refresh + **08:20 IST** Vibhor Varshney YouTube IPO analysis scanner persisting structured takeaways into `ipo_video_analyses` via `save_ipo_video_analysis.py` |
| **Global Cues & Morning FX Sync** | `globalCuesFetcher.mjs`, `fxRateSync.mjs` | Single-flight DNS-pinned Yahoo Finance `/v8/finance/chart` fetcher across 23 global + 3 Indian feeds (deduplicating intraday bars for true 1-day previous close); daily **08:00 IST** USD/INR sync (Yahoo `INR=X` -> Frankfurter/ECB -> Open ER-API fallback) calling `revalueAllPortfoliosForFx()` |
| **Automated EOD Indicator Sync & Audit** | `indicatorSync.mjs` | Single-flight orchestrator invoking `refresh_portfolio_indicators.py`, `sync_nifty_indices.py`, `sync_us_indices.py`, and `audit_indicators.py --save-meta` on **19:30 IST** (India EOD) and **06:30 IST** (US EOD) or on manual 1-click refresh/audit |
| **Multi-Channel & WhatsApp Delivery** | `channelDelivery.mjs`, `whatsappDelivery.mjs`, `http.mjs` | Unified rate-limited alert/digest dispatcher across **WhatsApp (Meta Cloud API & Twilio)**, Telegram Bot API, and pinned HTTPS webhooks (HKDF+AAD AES-256-GCM secrets at rest + strict SSRF pinning) |
| **Market-Scoped Alert Evaluator** | `alertEvaluator.mjs` | Evaluates price, target-buy, RSI, pattern (`resolveUserChartForMarket`), `sl_hit` (matching `StockDrawer`/`ChartModal` key contract), and dynamic %/ATR trailing stops (frozen `peakPrice` post-trigger) |
| **Breadth & 53-Factor Custom Screener** | `marketBreadth.mjs`, `customScreener.mjs`, `marketLabs.mjs` | Nifty 500/50 & US 518/Nasdaq 100 breadth internals (`% > 20/50/200 DMA`, A/D, 52W H/L, sector heatmap, Market Regime) + declarative **53-factor** expression & multi-rule screener (zero `eval`) |
| **Nifty X-Ray, Scanner, Rotation & Backtest** | `niftyAnalytics.mjs`, `niftyXray.mjs`, `niftyStrategy.mjs`, `indexRefresher.mjs` | Portfolio vs Nifty X-Ray (Active Share, Beta, Alpha, Up/Down Capture), 500-stock Pattern & Breakout Scanner, Same-Sector Upgrade Ideas, RRG Sector Rotation (4-week trails), 1-Year Strategy Backtester, and single-flight index refresh |
| **Live AMFI NAV & CAS Parser** | `amfiSync.mjs` | Single-flight fetch of `portal.amfiindia.com/spages/NAVAll.txt` (with `www.amfiindia.com` fallback, pinned HTTPS, redirects blocked); 8-col & 6-col AMFI parser; BOM/quoted CAMS/KFintech CAS CSV & JSON parser |
| **Paper Market Lookup** | `paperMarketLookup.mjs` | Unified cross-table live snapshot & 1Y historical chart lookup (holdings -> watchlist -> Nifty 500 -> US indices) powering Signal Paper-Trading MTM valuation and weekly/monthly checkpoint scoring |
| **In-Process IST Scheduler** | `scheduler.mjs` | 30-second IST `h23` clock loop (`.unref()`-safe) orchestrating system jobs (**06:30 `indicators_us`**, **07:00 morning IPOs & corporate actions**, **08:00 `fx_rate`**, **08:15 `global_cues`**, **08:20 YouTube IPO video scan**, **08:30 intraday trade-book & Post-Day purge**, **09:00–15:35 automatic Kite WebSocket hold & 15m WS reconcile / 2m fallback**, **16:00 Post-Day Intraday finalization + Dual-Index Next-Day Option Chain signals**, **19:30 `indicators_in`**) plus per-user `global_cues_whatsapp`, `auto_snapshot`, `evaluate_alerts`, `custom_screens`, `pre_market`, `post_close`, and `weekly_review` |
| **Overlap, Risk, Tradebook & Cache Cleanup** | `overlapXray.mjs`, `riskEngine.mjs`, `tradebookImport.mjs`, `tradebookCsvParser.mjs`, `backupCrypto.mjs`, `responseCache.mjs`, `userCacheCleanup.mjs` | Stock + ETF/MF look-through overlap, dual-market keyed 1Y backcast / Sharpe / Sortino / 14x14 correlation, FIFO tradebook CSV import with multiset deduplication, AES-256-GCM backup crypto, ETag/versioned JSON response caching, and unified cache invalidation |

### "Ask Meridian" Hybrid AI Assistant Flow

```mermaid
sequenceDiagram
    actor User as Investor (PortfolioBot UI)
    participant API as POST /api/assistant/ask
    participant Local as portfolioBot.js (Deterministic)
    participant DB as SQLite (Holdings, Canonical, Charts, Indices)
    participant Gemini as Gemini 2.5 Flash (Optional)
    participant Agy as Antigravity LS (Admin Only)

    User->>API: Natural language portfolio query
    API->>DB: Load canonically hydrated holdings, market-tagged patterns, Nifty 500 & US indices
    API->>Local: Run deterministic dual-market portfolio Q&A engine
    Local-->>API: Structured grounded answer + canonical IN:/US: syms & citations

    alt GEMINI_API_KEY configured & LLM synthesis requested
        API->>Gemini: Static system_instruction + UNTRUSTED_DATA_GUARD + nonce-isolated portfolio_snapshot & user_question in contents
        Gemini-->>API: Grounded synthesis (prompt-injection isolated)
        API-->>User: Enhanced answer + local citations
    else Local-only mode (default)
        API-->>User: Instant deterministic answer (0 external calls)
    end

    opt Admin requests /api/assistant/deep
        User->>Agy: Admin-gated deep portfolio audit via Antigravity LS
        Agy-->>User: Multi-step research report
    end
```

---

## 6. Multi-Broker Ingestion, 7-Gate Canonical Integrity & Python Data Pipelines

Meridian invokes **26 decoupled Python 3 modules/workers** from Node via `child_process.execFile` (never shell string interpolation) using strict `--flag=value` argument passing and exclusive temp-file creation (`flag: 'wx'`).

```mermaid
flowchart LR
    subgraph Sources["Official Broker & Market Sources"]
        Kite["Zerodha Kite Connect v3 (Official IN Quotes, Holdings, 5m & 1D OHLCV)"]
        CSV["User CSV Upload (8 Broker Formats)"]
        MCP["Hosted / Local Broker MCP"]
        NSE["NSE CM Bhavcopy (EQ/BE/BZ/SM/ST/RR/IV) & Benchmarks"]
        Screener["Screener.in TTM Consolidated/Standalone Filings"]
        TT["TickerTape Bulk Ratios (+ NPM)"]
        Yahoo["Yahoo Finance Crumb Session (v8 Chart, v7 Quote, v10 quoteSummary)"]
        US["Nasdaq API & S&P 500 Constituents"]
    end

    subgraph Workers["Python 3 ETL, Quarantine & Audit Pipeline (26 *.py Modules)"]
        CSVImp["csv_import.py"]
        SyncPort["sync_user_portfolio.py + portfolio_rebuild.py + portfolio_enrichment.py"]
        IndRef["refresh_portfolio_indicators.py + portfolio_indicator_feeds.py + portfolio_indicator_merge.py"]
        FundFeeds["screener_fundamentals.py + yahoo_market_data.py"]
        LivePx["update_live_prices.py"]
        SyncNifty["sync_nifty_indices.py + nifty_sync_store.py + index_sync_pipeline.py"]
        SyncUS["sync_us_indices.py + us_sync_store.py + index_sync_common.py"]
        Metrics["metrics.py + metrics_indicators.py (29 Tech Indicators + 100-pt Score)"]
        Canonical["canonical_indicators.py (Master Store + 4 Quarantine Guards)"]
        Audit["audit_indicators.py (7-Gate Live Integrity Auditor)"]
    end

    DB[("data/meridian.db (SQLite WAL, 47 Tables via db.py + db_schema.py)")]

    CSV --> CSVImp --> SyncPort
    MCP --> SyncPort
    Kite --> LivePx
    Kite --> IndRef
    SyncPort --> Metrics --> Canonical --> DB
    NSE --> IndRef
    FundFeeds --> IndRef --> Metrics
    Yahoo --> LivePx --> Metrics
    NSE --> SyncNifty --> Metrics
    TT --> SyncNifty
    Screener --> SyncNifty
    US --> SyncUS --> Metrics
    Yahoo --> SyncUS
    DB --> Audit -->|"meta.indicator_health_json"| DB
```

### Canonical Single-Source-of-Truth & 7-Gate Indicator Integrity Pipeline

To prevent cross-view metric drift and upstream data corruption permanently, Meridian enforces a two-layer integrity architecture:

1. **Canonical Master Store & 4 Bad-Data Quarantine Guards (`canonical_indicators.py` + `db/canonical.mjs`):**
   - Every Indian and US instrument (`1,055` canonical records: `535` IN + `520` US) is normalized and persisted in `market_instruments` with typed metric envelopes (`typed_metrics_json`), source attribution (`fund_source`, `tech_source`, `as_of_date`), and explicit `quality_flags_json` (`PE_DISTORTED`, `LOSS_MAKER`, `ETF_BASELINE`, `NEG_EQUITY`, `NASDAQ_FALLBACK`, `HIGH_PAYOUT`, `PE_PB_ROE_OUTLIER`).
   - Before overwriting verified values, `canonical_indicators.py` enforces **4 automatic quarantine guards**:
     - `QUARANTINED_NA_WIPEOUT` — blocks upstream N/A wipeouts from erasing verified fundamentals.
     - `QUARANTINED_SHORT_SERIES` — blocks truncated OHLCV feeds from overwriting verified technical indicators.
     - `QUARANTINED_IMPOSSIBLE_BOUNDS` — rejects physically impossible ratios (`OPM > 100%`, `Div Yield > 40%`, `Promoter > 100%`).
     - `QUARANTINED_SCALE_JUMP` — rejects multi-ratio `>= 5x` scale shifts lacking a matching price move.
   - At read time, `db/canonical.mjs` (`hydrateWithCanonical`) hydrates Portfolio, Indices, Watchlist, and `StockDrawer` from `market_instruments` so every screen displays identical verified indicators, scores, signals, and provenance badges.

2. **7-Gate Live DB Indicator Integrity Auditor (`audit_indicators.py`, exposed via `/api/market/indicators/health` & `POST /api/market/indicators/audit`):**

| Gate | Invariant Verified |
| :--- | :--- |
| **1. Canonical Single-Source Coverage** | 100% of holdings, Nifty 500, and US index constituents exist in `market_instruments` with valid `typed_metrics_json` |
| **2. Cross-View Indicator Parity** | Zero drift between `holdings`, `index_stocks` / `us_index_stocks`, and `market_instruments` across Score, P/E, P/B, PAT Growth, and RSI |
| **3. Score Conservation & Signal Bands** | `fund_score + tech_score === score`, exact pillar breakdown sums, `tech_score === tech.t_score`, ETF neutral `30/60` baseline, and signal threshold parity |
| **4. Financial Accounting & Strict JSON** | Zero loss-maker positive-PAT-growth contradictions, negative-equity ROE/D/E guards, non-financial Bank/NBFC guards, physical bounds, and strict finite JSON (rejecting `NaN`/`Infinity`) |
| **5. 1Y OHLCV Recomputation Parity** | Recomputes every holding's 1Y `user_charts` OHLCV series and cross-checks stored `RSI`, `ADX`, `SMA 50`, and `SMA 200` |
| **6. Completeness, Canaries & Freshness** | Session date alignment across IN & US tables, zero core-blank equities (`>= 5/9` missing), and 5 golden bellwether canaries (`IN:RELIANCE`, `IN:TCS`, `IN:HDFCBANK`, `US:AAPL`, `US:MSFT`) |
| **7. Split / Bonus / Demerger Chart Continuity** | Scans all 1Y OHLCV series across `index_charts`, `us_index_charts`, and `user_charts` for unadjusted forward/reverse split or demerger price cliffs |

### 8-Broker Integration Catalog (`server/config.mjs` & `server/utils/kiteConnect.mjs`)

| Broker ID | Broker Name | Ingestion Modes | Official API / MCP Endpoint |
| :--- | :--- | :--- | :--- |
| `zerodha` | Zerodha Kite | **Official Kite Connect API v3 + Binary WS**, Live MCP, or CSV | `https://api.kite.trade`, `wss://ws.kite.trade`, `https://mcp.kite.trade/mcp` |
| `indmoney` | INDmoney (IN + US) | **Official REST + Dual-Market IN/US WS**, Live MCP, or CSV | `https://api.indstocks.com`, `wss://ws-prices.indstocks.com`, `wss://api.indmoney.com`, `https://mcp.indmoney.com/mcp` |
| `groww` | Groww | Live MCP or CSV | `https://mcp.groww.in/mcp` |
| `upstox` | Upstox | Live MCP or CSV | `https://mcp.upstox.com/mcp` |
| `dhan` | Dhan | Live MCP or CSV | `https://mcp.dhan.co/mcp` |
| `angelone` | Angel One | CSV or local SmartAPI MCP | Local MCP (`angelone`) |
| `icicidirect` | ICICI Direct | CSV or local Breeze MCP | Local MCP (`icicidirect`) |
| `custom` | Any Other Broker | Auto-detected Generic CSV | CSV only |

- **Broker-First Data Priority & Fallback (`Kite -> INDmoney -> Fallback`):**
  - **Indian Technicals, Quotes, Intraday 5m, Benchmarks & Watchlist:** Route through **Zerodha Kite Connect API v3** (`api.kite.trade`) first, automatically falling back to **INDmoney / INDstocks API** (`api.indstocks.com`: `1day` & `5minute` historical candles, full quotes, NSE index benchmarks, NFO option chain) for any symbols Kite misses or when Kite is inactive, and only then falling back to NSE CM Bhavcopy / TickerTape / Yahoo Finance. Both `"kite"` and `"indmoney"` are protected as broker-grade technical sources in `canonical_indicators.py` (with `"kite"` preferred over same-date `"indmoney"` and Bhavcopy/Yahoo blocked from downgrading either).
  - **US Live Quotes & Fundamentals:** Live US portfolio, watchlist, and US index quotes prioritize **INDmoney Global REST** (`api.indmoney.com/global/v1/market/quotes/full?security_ids=...`, plus US `market_cap`) before falling back to Yahoo Finance / Nasdaq. Because neither Kite REST v3 nor INDmoney Global REST exposes US 1Y historical OHLCV or corporate TTM financial ratios (P/E, P/B, ROE, ROCE, D/E, margins, growth), those fall back cleanly to Screener.in / TickerTape (IN fundamentals) and authenticated Yahoo Finance / Nasdaq Financials (US fundamentals & 1Y OHLCV).
- **Cross-Broker Merging & Dual-Market State Hygiene:** `sync_user_portfolio.py` + `portfolio_rebuild.py` reconcile `broker_holdings` into `holdings` using quantity-weighted average buy price, disambiguate colliding US tickers (`SYM.US`), preserve live relocated charts via `orig_existing_charts`, and atomically migrate `user_state` (`customSLs`, `notes`, `ipoStubs`) via `_reconcile_user_state_on_sym_rename` across buy, sell, disconnect, and 2-step opposite-market reconnect transitions.
- **Python Outbound Safety:** HTTPS-only host allowlists (`index_sync_common.py`, `screener_fundamentals.py`, `yahoo_market_data.py`), `allow_redirects=False` allowlist-verified redirects, bounded payload downloads with wall-clock deadlines, non-dict/HTML maintenance-page guards, and zip-bomb decompression limits on NSE Bhavcopy archives.

---

## 7. Database & Storage Architecture

Meridian persists all application and market state in `data/meridian.db` (overridable via `MERIDIAN_DB`) in **SQLite WAL** mode with **`PRAGMA foreign_keys = ON`**, shared concurrently by Node (`node:sqlite` `DatabaseSync`) and Python (`sqlite3`).

### Entity-Relationship Overview

```mermaid
erDiagram
    users ||--o{ user_brokers : connects
    users ||--|| user_state : customizes
    users ||--|| user_portfolios : owns
    users ||--o{ holdings : holds
    users ||--o{ broker_holdings : imports
    users ||--o{ user_charts : caches
    users ||--o{ watchlist_items : tracks
    users ||--o{ portfolio_snapshots : records
    users ||--o{ user_alerts : defines
    users ||--o{ trailing_stops : guards
    users ||--|| rebalance_targets : sets
    users ||--o{ saved_views : saves
    users ||--o{ tax_lots : tracks
    users ||--o{ trade_journal : logs
    users ||--o{ filing_notes : audits
    users ||--o{ conviction_checklists : scores
    users ||--o{ earnings_notes : annotates
    users ||--o{ other_assets : reports
    users ||--o{ closed_trades : realizes
    users ||--o{ cashflows : records
    users ||--o{ financial_goals : plans
    users ||--o{ sips : schedules
    users ||--o{ family_members : rolls_up
    users ||--|| notification_channels : configures
    users ||--|| user_schedules : automates
    users ||--o{ shared_snapshots : publishes
    users ||--o{ intraday_trade_book : records_signals
    users ||--o{ paper_portfolios : simulates
    paper_portfolios ||--o{ paper_trades : contains

    market_instruments ||--o{ holdings : canonically_hydrates
    market_instruments ||--o| index_stocks : mirrors_in
    market_instruments ||--o| us_index_stocks : mirrors_us
    index_stocks ||--o| index_charts : has_ohlc
    us_index_stocks ||--o| us_index_charts : has_ohlc
    intraday_candles ||--o{ intraday_trade_book : generates
```

### Complete 47-Table Schema Catalog (47 Secondary Indexes)

| Domain | Count | Tables |
| :--- | :---: | :--- |
| **1. Identity & Auth** | 3 | `users` (`settings_json` includes sanitized `hiddenIndicators`, `scoringProfile`, `priceIntervalMin`), `user_brokers`, `user_state` |
| **2. Portfolio & Watchlist** | 5 | `user_portfolios`, `holdings`, `broker_holdings`, `user_charts` (explicit `market` column + backfill/reconciliation), `watchlist_items` (dual PK `(sub, sym, market)`) |
| **3. Canonical Master, Indices, Intraday & Reference** | 16 | `market_instruments` (1,055 canonical IN/US master records with typed metrics & quality/quarantine flags), `intraday_candles` (50 Nifty 50 5m OHLCV series, <= 15 IST days), `intraday_trade_book` (per-user confirmed intraday BUY/SELL & `TARGET`/`TRAIL`/`STOP`/`15:20` records, auto-purged 08:30 IST), `index_benchmarks`, `index_stocks` (500 Nifty 500), `index_charts`, `us_index_stocks` (518 Nasdaq 100 + S&P 500), `us_index_charts`, `global_market_snapshots` (23 global + 3 Indian pre-open quotes), `instruments` (18,325+), `ipos`, `ipo_video_analyses` (YouTube IPO video summaries & ratings), `corporate_actions`, `enrichment_cache`, `meta` (incl. `usd_inr_rate`, `indicator_eod_sync_json`, `indicator_health_json`, `kite_connect_config_json` & `indmoney_api_config_json` encrypted secrets, Option Chain NFO master/snapshots/prevOi & Next-Day signals, and session revocation timestamps), `api_metrics` |
| **4. Analytics, Alerts & Risk** | 6 | `portfolio_snapshots`, `user_alerts`, `trailing_stops` (dual `UNIQUE(sub, sym, market)`), `rebalance_targets`, `saved_views` (`screen`, `watchlist`, `custom_screen`), `tax_lots` |
| **5. Research, Labs & Wealth Ledger** | 14 | `trade_journal`, `filing_notes`, `conviction_checklists`, `earnings_notes`, `other_assets` (with AMFI code, plan_type, expense_ratio, maturity_date, interest_rate, last_nav), `closed_trades`, `cashflows`, `financial_goals`, `sips`, `family_members`, `news_items`, `insider_deals`, `paper_portfolios`, `paper_trades` (incl. signal metadata & weekly/monthly check-ins) |
| **6. Sharing, Notifications & Automation** | 3 | `notification_channels` (HKDF+AAD AES-256-GCM encrypted Telegram, Webhook, WhatsApp Meta Cloud & Twilio secrets), `shared_snapshots`, `user_schedules` |

### Repository Layer Modularization (`db.mjs` -> 19 Modules in `db/`)

`db.mjs` acts as a barrel facade re-exporting all **19 repository modules**: `schema.mjs` (DDL definitions & idempotent migrations — zero dynamic SQL), `connection.mjs` (DB singleton, `getDbVersionToken` via `PRAGMA data_version`, `sanitizeSettings` with `hiddenIndicators` & `scoringProfile` allowlists, row mappers, `getIstDay()`), `helpers.mjs` (`ROW_CAP_TABLES` guard, `cleanSym`, `safeDate`, `safeNum`), `canonical.mjs` (`getCanonicalInstrumentMapRef`, `getCanonicalStats`, `hydrateWithCanonical`), `intraday.mjs` (`upsertIntradayCandlesBatch` with in-place 5m merge & 15-day pruning, `listIntradayTradeBook`, `clearIntradayTradeBook` with watermark, `purgeExpiredIntradayTradeBook`), `users.mjs`, `portfolio.mjs` (`reconcileUserChartsForSub`, `resolveUserChartForMarket`, dual-market `saveWatchlist`), `portfolioFx.mjs` (atomic `revalueAllPortfoliosForFx` preserving market-tagged IN charts), `instrumentsAndPurge.mjs`, `market.mjs`, `marketGlobal.mjs` (`global_market_snapshots`, Kite Connect, INDmoney API, Option Chain & FX/EOD sync meta), `indices.mjs`, `analytics.mjs`, `ledgerAssets.mjs`, `wealth.mjs`, `labs.mjs` (IST schedules + barrel over `labsPaper.mjs` & `labsResearch.mjs`), and `backup.mjs`.

### Currency & Timezone Normalization Rules

1. **Portfolio Holdings, Alerts & Trailing Stops:** Stored canonically in **INR** (`ltp`, `avg`, `cur`, `pnl`, `s1/s2/r1/r2/sl`, `atr`), with US equities also storing `ltpUsd` and `avgUsd`. Daily **08:00 IST** FX updates atomically revalue all US holdings, watchlists, US technical price levels (incl. signed MACD), and market-tagged `user_charts` via `db/portfolioFx.mjs` / `update_live_prices.py`.
2. **Canonical Master & US Index Universe (`market_instruments`, `us_index_stocks`, `us_index_charts`):** US rows are stored in native **USD** and dynamically scaled to INR on read in `db/indices.mjs` and `db/canonical.mjs` using `resolveFxRate(port)` (fallback `86`), scaling all USD price-level technicals (incl. signed MACD) while leaving dimensionless oscillators unscaled, and computing FX-converted `mcapCr` for unified cross-market screening.
3. **Ledgers & Intraday (`tax_lots`, `closed_trades`, `cashflows`, `paper_trades`, `intraday_candles`):** Ledgers store native trade currency tagged with `market: 'IN' | 'US'` and scale by live FX at aggregation, MTM, tax, and XIRR calculation time. All daily keys and intraday 5-minute buckets (`09:15–15:25`, purge at `08:30`) use **IST (UTC+5:30)**.

---

## 8. Security, Privacy & Threat Model

Meridian enforces defense-in-depth controls verified continuously by `eval/04-security-and-static.test.mjs` and consolidated security regression suites:

| Security Layer | Control & Implementation |
| :--- | :--- |
| **Authentication & OAuth** | Google Identity Services JWKS JWT verification (strict numeric `exp`/`nbf`); GitHub, LinkedIn, and Zerodha Kite Connect OAuth 2.0 with short-lived signed state cookies (`kitedesk_oauth`, 10m TTL) & validated callback redirects; timing-safe `crypto.timingSafeEqual` + `scrypt`-hashed admin login (`verifyScryptHash` strict salt/hex validation) + `ADMIN_EMAILS` allowlist (`server/auth.mjs`) |
| **Session Integrity & Proxy Hygiene** | HMAC-SHA256 signed `HttpOnly; SameSite=Lax` cookie (`kitedesk_session`, 14d TTL) backed by mode `0600` `data/.session-secret` or `SESSION_SECRET`; permanent per-account revocation timestamps on deletion (`session_revoked_at:<sub>`); admin sessions embed `pwv` password-version binding; client IP extraction only trusts `X-Forwarded-For` when `TRUST_PROXY=true` and peer matches `TRUSTED_PROXY_IPS` |
| **CSRF & Origin Hygiene** | Mutating API calls (`POST`, `PUT`, `PATCH`, `DELETE`) verify `Origin` (with `Referer` fallback), normalize `PUBLIC_ORIGIN` via `URL.origin`, enforce `Sec-Fetch-Site` (`same-origin` / `none`), and require `Content-Type: application/json` (`415` otherwise) |
| **Browser Sandbox, CSP & PWA** | Strict `Content-Security-Policy` (`default-src 'self'`, `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`), symlink-confined static file serving, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Permissions-Policy`, `Cross-Origin-Resource-Policy: same-origin`; `/share/*` adds `no-referrer`, `no-store`, and `noindex, nofollow`; BREACH defense skipping gzip on SSE/auth/share/backup/CSV endpoints; strict `https://` avatar URL validation; Service Worker `meridian-v11` caches static shell assets only (`SAFE_GET_APIS = []`, never caches any `/api/*`, `/auth/`, or `/share/` routes) |
| **Unified SSRF & Pinned HTTPS** | `server/utils/http.mjs` resolves DNS up front, blocks private/loopback/CGNAT/link-local/ULA/6to4/NAT64/Teredo/IPv4-mapped-IPv6 ranges, and pins the validated IP on every outbound request (`requestPinnedHttps`, `postPinnedHttpsJson`, `getPinnedHttpsText` for Kite API, INDmoney REST & TLS WebSockets, webhooks, WhatsApp Meta Cloud/Twilio, Global Cues, Intraday fallback, FX feeds, and AMFI hosts) with redirects blocked |
| **Dedicated Encryption at Rest** | Encrypted backups (`server/utils/backupCrypto.mjs`) use `scrypt` (`N=16384, r=8, p=1`) + **AES-256-GCM** with corruption handling; notification secrets (`telegram_bot_token`, `webhook_url`, WhatsApp Meta Cloud access token, Twilio Auth Token) and **Zerodha Kite Connect / INDmoney API credentials (`apiSecret`, daily `accessToken`)** use **HKDF-SHA256 + AAD AES-256-GCM (`enc:v2:`)** backed by a dedicated mode-`0600` `CHANNEL_ENCRYPTION_KEY` (`data/.channel-secret`), with automatic legacy migration and read-time masking |
| **Live Stream & Intraday Hardening** | SSE stream (`GET /api/kite/stream`) enforces authenticated session + per-user `allowedSyms` filtering, caps total clients (`12`), per-user clients (`4`), subscribed tokens (`2,500`, `200` extra per non-admin), and per-client write backpressure (`512 KiB`), and tears down automatically on idle (`15s`) or Kite session clear; intraday `force` bypass is strictly admin-gated with per-mode rate limits |
| **Injection & AI Isolation** | 100% parameterized SQL (verified by static scanner across `db/*.mjs`); `execFile` with `--flag=value` & exclusive `flag: 'wx'` temp CSV creation; CSV export formula sanitization guarding leading whitespace, `=+\-@`, pipe `|`, and `\t\r\n`; declarative zero-`eval` **53-factor** screener parser; Gemini requests isolate both user text and untrusted portfolio snapshots in randomized nonce-delimited XML blocks inside `contents` |
| **Tenant Isolation & DoS Caps** | Strict `sub` scoping across all user tables (including `intraday_trade_book`); cascade delete across all user-owned tables in `deleteUserAccount` + permanent cookie revocation; explicit byte caps on every `readBody(req, limit)`; per-user & global rate limits on outbound notifications, price/FX/indicator/intraday refreshes, and instrument search; AMFI query caps, CAS CSV column/row caps, server-bounded paper-trading cash, and row caps across user-writable tables |

---

## 9. Quality Assurance & Automated Eval Harness (`eval/`)

`eval/run.mjs` runs Node & Python syntax gates, a full Vite production build (`1,848` modules), and **131 automated tests across 17 suites** (covering Waves 1–58, E2E Dual-Market Audits, Consolidated Security Audit Regressions `H1–L11`, Indicator & 7-Gate Canonical Audits, Zerodha Kite Connect + INDmoney Broker-First REST & Dual-Market WebSockets, Live Option Chain & 16:00 IST Next-Day Signals, Intraday 5m Desk 10 v5 Strategies, Confirmed-Bar 1:1 Parity & 16:00 IST Post-Day Forensics, and Codebase Refactoring Passes):

| Suite File | Scope & Verified Invariants |
| :--- | :--- |
| `eval/01-domain-math.test.mjs` | `buildScopedPortfolio`, chart math, 16 chart patterns, XIRR, Style Box, dual-market isolated STCG/LTCG, LTCG harvest, dividend calendar & FX attribution, `safePrimitives`, 49-indicator catalog & derived fundamentals, 198 company profiles, Global Cues composite & gap math, **Intraday 5m indicators, 10 v5 strategies, confirmed-bar 1:1 parity, MIS brokerage/tax math, in-place 5m bar merge, zoom math, live Trade Book overlay & Post-Day Forensics**, **Live Option Chain IV/Greeks/GEX/Max Pain/Next-Day Signals & WS overlay**, **live Kite/INDmoney WebSocket portfolio/watchlist/intraday overlays**, Paper Signal follow-up P&L & accuracy, Market Breadth & **53-factor Screener**, Balanced `20/20/10/10 + 16/24` scoring profile continuity & `fundMax + techMax === 100`, DCF `"Neg (loss)"` / distorted-P/E EPS guard, US bank/NBFC & `$XXXM` factor parity, Ask Meridian dual-market disambiguation, Behavioral/Disposition Effect, Monte Carlo & FIRE, MF drag & FD ladder, India Schedule 112A & US Schedule FA/Form 67, CAS parser, Black-Scholes Beta Hedge, and security audit frontend regressions |
| `eval/02-assistant-eval.test.mjs` | Natural language intent routing, numeric grounding, canonical `IN:`/`US:` `syms` emission, Nifty 500 & Nasdaq 100 screening, and prompt-injection resilience in Ask Meridian |
| `eval/03-db-and-crypto.test.mjs` | **47-table schema verification**, multi-tenant isolation, **canonical `market_instruments` hydration & cache invalidation**, **`intraday_candles` in-place 5m merge / 15-day pruning, `intraday_trade_book` watermark / 08:30 IST purge & Post-Day Analysis morning-clear**, **Kite binary WebSocket packet decoding (`decodeKiteBinaryPacket`), `OC:*` isolation from `intradayWsEngine`, INDmoney historical daily candle parsing (`parseIndmoneyDailyCandles`), INDmoney subscribe/unsubscribe delta diffing (`computeIndmoneySubscriptionDiff`) & HKDF+AAD `enc:v2:` secret encryption**, `user_charts.market` reconciliation & `resolveUserChartForMarket`, `watchlist_items` dual PK & `trailing_stops` dual UNIQUE, `portfolioFx` FX revaluation & IN-chart protection, `alertEvaluator` `customSLs` key contract & frozen post-trigger `peakPrice`, `buildUserPatternsMap`, `global_market_snapshots`, WhatsApp encrypted credentials & retry backoff, `hiddenIndicators` & `scoringProfile` persistence, `conviction_checklists` CRUD, `riskEngine` & `overlapXray`, `patternsCache` invalidation, AMFI 8-col & 6-col parser, IST `h23` scheduler, paper-trading bounds & check-ins, filing red flags, atomic corporate-action lot splits, AES-256-GCM backup round-trip, `deleteUserAccount` cascade + permanent cookie revocation, and consolidated security backend/DB regressions |
| `eval/04-security-and-static.test.mjs` | SSRF IPv4/IPv6 CIDR & mapped-IP blocking, timing-safe admin auth, symlink confinement, OAuth/Kite redirects, `TRUST_PROXY` guards, CSV pipe/newline sanitization, avatar URLs, `PUBLIC_ORIGIN` normalization, AI snapshot nonce isolation, zero SQL interpolation, explicit `readBody()` byte caps, zero unsafe DOM/JS sinks, AST `no-undef` scan, **`KNOWN_API_PATHS` (125) sync**, prototype-safe map lookup scan (`Object.hasOwn`), dual-market UI/backend static invariants, landing page no-em-dash / no-jargon checks, sticky table CSS invariants, restructured `NAV_GROUPS` (25 tabs), **31-page + 32-sub-guide Guidebook & `PageGuideBanner` completeness**, CSS `var(--*)` token audit, 30-lesson Market Academy, 49-indicator InfoTip coverage, and PWA `meridian-v11` zero-API-cache enforcement |
| `eval/05-api-smoke.test.mjs` | Live HTTP checks against `127.0.0.1:5179`: `401` auth gates across all protected GET & POST endpoints (including `/api/kite/*`, `/api/indmoney/*`, `/api/market/intraday*`, `/api/market/option-chain*`, `/api/market/indicators/audit`), CSRF `403`, invalid `Content-Type` `415`, `/share/*` hardening, Brotli/gzip + ETag/304 asset delivery, `HEAD /`, and malformed URL `400` handling |
| `eval/06-python-pipeline.test.mjs` | Python 100-point scoring & all 29 OHLCV technical indicators (`metrics.py` / `metrics_indicators.py`), **Canonical store & all 4 Quarantine Guards (`canonical_indicators.py`)**, **all 7 Live DB Indicator Integrity Gates (`audit_indicators.py`)**, Largest Remainder `_cap_total`, negative-P/E `0`-pt parity, insolvent neg-NW guard, US bank/NBFC vs. AMC & `"Inst. ~XX%"` governance parity, `SMA50 == SMA200` `Neutral` cross, `ret1Y` 200-bar minimum & `sl < px` live sync guard, `BRK.B` sub-0.05 P/B & dual-class equity guard, `portfolio_rebuild.py` `orig_existing_charts` & 1-step/2-step `user_state` key migration, startup `user_charts` backfill `NOT EXISTS` guard, 8-broker CSV parsing, `save_watchlist_item.py`, `refresh_portfolio_indicators.py`, `update_live_prices.py` FX revaluation, `save_ipos.py` 14-day retention pruning, `save_ipo_video_analysis.py`, and outbound HTTPS allowlist guards |

---

## 10. Configuration, Operations & Repository Map

### Environment Variables (`.env` loaded by `server/config.mjs`)

| Variable | Purpose | Default / Notes |
| :--- | :--- | :--- |
| `PORT` | Local HTTP bind port (`127.0.0.1`) | `5179` |
| `PUBLIC_ORIGIN` | Optional reverse-proxy origin allowed by CSRF & OAuth (normalized via `URL.origin`) | Loopback origins only by default |
| `TRUST_PROXY`, `TRUSTED_PROXY_IPS` | Opt-in reverse-proxy `X-Forwarded-For` trust & peer IP allowlist | `false` / `127.0.0.1,::1,::ffff:127.0.0.1` |
| `MERIDIAN_DB` | Override SQLite database path | `./data/meridian.db` |
| `SESSION_SECRET` | HMAC-SHA256 cookie signing key (`>= 16` chars) | Auto-generated `data/.session-secret` (`0600`) |
| `CHANNEL_ENCRYPTION_KEY`, `CHANNEL_KEY_FILE` | Dedicated HKDF+AAD AES-256-GCM master key for Kite Connect & notification secrets | Auto-generated `data/.channel-secret` (`0600`) |
| `KITE_API_KEY`, `KITE_API_SECRET` | Optional Zerodha Kite Connect API v3 credentials (can also be configured encrypted via UI) | Redirect URL: `http://localhost:5179/auth/kite/callback` |
| `INDMONEY_API_TOKEN` | Optional INDmoney / INDstocks daily access token (IN/US quotes, Option Chain, dual-market WS, holdings sync) | Expires daily at `07:00 IST` (also configurable via UI) |
| `GOOGLE_CLIENT_ID` | Enables Google Identity Services sign-in | Optional |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | Enables GitHub OAuth 2.0 sign-in | Optional |
| `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` | Enables LinkedIn OAuth 2.0 sign-in | Optional |
| `ADMIN_EMAILS` | Comma-separated OAuth emails granted Admin role | Optional |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` / `ADMIN_PASSWORD_HASH` | Local admin login (`scrypt:<salt>:<hex>` preferred) | Rotating invalidates prior admin cookies |
| `GEMINI_API_KEY` | Optional Gemini 2.5 Flash grounded synthesis in Ask Meridian | Optional (local engine works offline) |
| `ANTIGRAVITY_LS_ADDRESS`, `ANTIGRAVITY_CSRF_TOKEN`, `ANTIGRAVITY_PROJECT_ID` | Admin-only Antigravity bridge for live MCP broker sync & deep analysis | Auto-injected in Antigravity sessions |

### Build, Run & Verification Commands

```bash
npm run dev                              # Vite HMR frontend dev server
npm run build                            # Compile React 19 SPA into dist/ (1,848 modules)
npm start                                # Start unified server + IST scheduler at http://127.0.0.1:5179
npm run eval                             # Offline eval harness (syntax + Vite build + math/DB/security/Python suites)
npm run eval:full                        # Full eval harness including live HTTP API smoke tests (131 tests)
python3 audit_indicators.py --strict     # Standalone 7-Gate Live DB Indicator Integrity Audit (exit 1 on any anomaly)
```

### Repository Map

```text
meridian/
├── server.mjs                       # Zero-dependency Node.js HTTP/SSE server entry, scheduler boot, KNOWN_API_PATHS (125) & router dispatch
├── db.mjs                           # Barrel facade re-exporting all 19 SQLite repository modules
├── db.py                            # Python SQLite WAL access layer, startup backfill & reconcile_user_charts
├── db_schema.py                     # Shared Python DDL schema definitions
├── canonical_indicators.py          # Canonical market_instruments master store, typed metrics & 4 bad-data quarantine guards
├── audit_indicators.py              # 7-Gate Live DB Indicator Integrity Auditor CLI & meta health updater
├── metrics.py                       # Core OHLCV technical indicators, 100-point scoring (60 Fund + 40 Tech), Hamilton _cap_total & compute_extra facade
├── metrics_indicators.py            # Extended technical indicator engine (ADX, Supertrend, PSAR, Ichimoku, Keltner/TTM, Aroon, Donchian, StochRSI, ROC, UO, HV20, CMF20)
├── portfolio_enrichment.py          # Shared OHLCV technical derivation, live LTP sync, ret1Y 200-bar guard & summary aggregation
├── portfolio_rebuild.py             # Multi-broker holding reconciliation, orig_existing_charts preservation & user_state key migration
├── refresh_portfolio_indicators.py  # Portfolio & watchlist full EOD indicator refresh + canonical master parity propagation
├── portfolio_indicator_feeds.py     # Modular Kite/Bhavcopy/Yahoo/Screener market feed fetchers for EOD indicator refresh
├── portfolio_indicator_merge.py     # Multi-source fundamental/technical reconciliation & quality-flag merger
├── screener_fundamentals.py         # Screener.in consolidated/standalone TTM fundamental parser + BSE search fallback
├── yahoo_market_data.py             # Yahoo Finance authenticated crumb/cookie session, split-adjusted 1Y OHLCV, batch quotes & quoteSummary TTM + ROCE
├── csv_import.py                    # Multi-broker CSV parser (8 broker formats + auto-detection)
├── sync_user_portfolio.py           # CLI entry for broker MCP/CSV sync & disconnect
├── update_live_prices.py            # Portfolio + watchlist live quote updater (Kite primary / Yahoo fallback), FX chart revaluation & index fast-refresh
├── index_sync_common.py             # Shared SSRF-safe HTTPS host allowlist, bounded streaming downloader & numeric parsers
├── index_sync_pipeline.py           # Shared Nifty/US index fundamental builder, scoring & benchmark upsert pipeline
├── sync_nifty_indices.py            # Nifty 50 / 100 / 500 ETL (Kite / NSE Bhavcopy + TickerTape + Screener.in anomaly tie-breaks)
├── nifty_sync_store.py              # Nifty 500 SQLite persistence & fast live-price sync
├── sync_us_indices.py               # Nasdaq 100 & S&P 500 ETL (518 US equities via Yahoo crumb + Nasdaq/S&P fallback)
├── us_sync_store.py                 # US indices SQLite persistence & fast USD live-price sync
├── save_ipos.py                     # IPO catalog ingestor with automatic 14-day closed-IPO pruning
├── save_ipo_video_analysis.py       # YouTube IPO video analysis persistence into ipo_video_analyses
├── save_corporate_actions.py        # Dividends, splits & bonus actions ingestor
├── save_watchlist_item.py           # Single-ticker dual-market watchlist enrichment worker
├── server/
│   ├── config.mjs                   # .env loader, broker catalog, resolveFxRate, session & channel keys, proxy trust & constants
│   ├── auth.mjs                     # Google JWKS, GitHub/LinkedIn/Kite OAuth, timing-safe admin scrypt & session cookies
│   ├── security.mjs                 # Rate limiter, strict sanitizers, body-size guard, prompt nonce guard, patternsCache
│   ├── middleware.mjs               # Security headers, CSP, CSRF, Brotli/gzip + ETag static host, BREACH-safe API gzip
│   ├── prompts.mjs                  # Admin MCP sync & deep-audit prompt templates
│   ├── routes/                      # 15 route modules (authRoutes, account, admin, analytics, assistant, brokers, globalCues, indices, intraday, labs, market, optionChain, portfolio, watchlist, wealth)
│   └── utils/                       # 37 engines (alertEvaluator, amfiSync, backupCrypto, channelDelivery, customScreener, fxRateSync, globalCuesFetcher, http, indexRefresher, indicatorSync, indmoneyApi, indmoneyTicker, intradayFetcher, intradayWsEngine, ipoVideoScanner, kiteConnect, kiteParsers, kiteTicker, marketBreadth, marketLabs, morningEventsRefresher, niftyAnalytics, niftyStrategy, niftyXray, optionChainFetcher, optionChainIndmoney, optionChainNextDay, overlapXray, paperMarketLookup, responseCache, riskEngine, scheduler, tradebookCsvParser, tradebookImport, userCacheCleanup, whatsappDelivery, yahooHosts)
├── db/                              # 19 modules (schema, connection, helpers, canonical, intraday, users, portfolio, portfolioFx, instrumentsAndPurge, market, marketGlobal, indices, analytics, ledgerAssets, wealth, labs, labsPaper, labsResearch, backup)
├── src/
│   ├── App.jsx                      # Root application shell, auth gate, unified Kite/INDmoney WS overlay, shortcuts (Cmd+K, /, Cmd+J, ?), PageGuideBanner, DataSourcesDrawer, TabRouter
│   ├── components/                  # 160 modular React 19 UI components (+ 8 learn/* components = 168 total): IntradayTab/Chart/ScannerPane/StrategyGrid/TradeBook/TradeBookKpis/PostDayAnalysis/AutoPullPill, OptionChainTab/Analysis/Charts/NextDaySignals, KiteConnectPanel, IndmoneyConnectPanel, DataSourcesDrawer/AuditTab, OverviewQuickLaunch, NavDropdownMenu, PageGuideBanner/Drawer, GlobalCues*, WhatsappChannelForm, PaperTradingPanel, IndicatorCustomizer, CompanyHoverCard, CommandPalette, StockDrawer*, DcfCalculatorPanel, TranchePlannerPanel, ConvictionChecklistPanel, FactorAndAttributionPanel, VarAndStressPanel, MonthlyReturnsMatrix, RelativeStrengthChart, DeployCashPanel, LtcgHarvestPanel, ScoringProfileBar, PortfolioTreemap, learn/*, etc.
│   ├── hooks/                       # 23 custom hooks (incl. useKiteStream, useLivePortfolioOverlay, useIndicatorAndFxRefresh, useChartZoom, useBusyKeys, useSessionAbort, useProgressiveSlice, useStockSelection, useMarketRefresh, useWatchlist, etc.)
│   ├── utils/                       # 62 utilities (incl. liveTickOverlay/portfolioLiveOverlay/intradayLiveOverlay, intradayConstants/Indicators/Strategies/PostDayAnalysis/ChartGeom, optionChainAnalytics/LiveOverlay/NextDaySignals/Format, chartZoom, safePrimitives, indicatorCatalog/Fundamentals/Technicals, companyProfiles, globalCuesModel/Sectors/AlertText, paperSignalAnalytics, tabPreloader, valuationAndFactors/*, planningAdvanced, taxCompliance/*, optionsMath, chartPatterns/*, compareBasics/Export/CanvasRenderer, portfolioBot/*, xirr, etc.)
│   ├── data/                        # 17 content modules (dataSourcesCatalog, globalCuesCatalog, intradayStrategyCatalog, landingData, screenerPresets, pageGuideMeta, pageGuidesLoader, pageGuides/*, learnContent + learn/*)
│   └── styles/                      # 21 modular CSS stylesheets (incl. features-intraday.css, features-option-chain.css, features-global-cues.css, guidebook-banner.css, tables.css, guidebook.css, themes.css)
├── public/
│   ├── sw.js                        # PWA service worker meridian-v11 (cache-first static shell assets only; SAFE_GET_APIS = [], never caches /api/*, /auth/, or /share/)
│   ├── manifest.webmanifest         # Installable PWA web manifest
│   └── logos/                       # Brand and broker visual assets
├── eval/                            # 6 automated eval test suites (131 tests across 17 suites) + orchestrator (run.mjs)
└── data/
    ├── meridian.db                  # Live SQLite WAL database (47 tables, 47 indexes, gitignored)
    ├── .session-secret              # Mode 0600 auto-generated HMAC cookie signing secret
    └── .channel-secret              # Mode 0600 auto-generated HKDF+AAD encryption key for Kite, INDmoney & notification secrets
```
