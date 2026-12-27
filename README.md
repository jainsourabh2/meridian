# Meridian — Dual-Market Portfolio & Intraday Workbench

**Meridian** is a local-first, dual-market (**India NSE/BSE + US NASDAQ/NYSE**) portfolio analytics, intraday trading desk, wealth planning, and tax compliance workbench built for individual and household investors.

It runs entirely on your local machine (`http://127.0.0.1:5179`) with a React 19 Progressive Web App frontend, a **zero-dependency Node.js backend** (`node:http`, `node:sqlite`, native `WebSocket`), an official **Zerodha Kite Connect API v3 + Binary WebSocket Ticker**, a Python 3 market-data & **7-Gate Canonical Indicator Integrity** pipeline, and a local SQLite WAL database (`data/meridian.db`).

> For deep-dive diagrams, database schema, API routes, and security controls, see [ARCHITECTURE.md](./ARCHITECTURE.md).

---

## Key Capabilities

### Portfolio & Official Broker Ingestion (Read-Only)
- **Dual-Market Holdings:** Unified INR/USD valuation across Indian (NSE/BSE) and US (NASDAQ/NYSE) equities with strict market isolation for colliding tickers (e.g., NSE `HAL` vs NYSE `HAL`).
- **Official Zerodha Kite Connect v3 + Binary WebSocket:** Official NSE/BSE live quotes, holdings sync, 5-minute intraday & 1-year daily OHLCV history, plus an opt-in binary WebSocket live-price ticker (`wss://ws.kite.trade`) multiplexed to the browser via SSE (`WS: Off` / `WS: Live`, respecting `Auto: Off`).
- **Multi-Broker Support:** 8 broker connectors across Kite Connect v3, hosted MCP servers, and CSV tradebook/holdings imports. Read-only posture — Meridian never places broker orders.
- **Overview Command Center:** Portfolio KPIs, Global Cues pre-open strip, proportional treemap heatmap, smart cash-deployment allocator, and 4-group Quick Launch hub.

### Intraday 5-Minute Nifty 50 Desk
- **Live 5-Minute OHLCV:** Tracks all 50 Nifty 50 constituents with a rolling 3-day IST history and **in-place 5-minute bar merging** during 2-minute refreshes and WebSocket ticks (no interim phantom candles).
- **Interactive Charts:** Mouse-wheel/button/pinch zoom & pan, OHLCV + IST datetime hover tooltips, and responsive mobile/tablet/desktop layout.
- **8 Tuned Intraday Strategies & Trade Book:** Generates Buy/Sell signals with entry/stop/target levels, automatically highlights **Target Met** closures in the Trade Book, and clears the intraday trade book every morning at **08:30 IST**.

### 49 Indicators, Canonical Store & 7-Gate Data Integrity
- **Customizable Indicator Registry:** 20 fundamental + 29 technical indicators with per-view keep/hide controls, 100-point scoring profiles (5 presets + 6-pillar sliders), and 198 curated India/US company business-profile hover cards.
- **Zero-Drift Single Source of Truth:** All portfolio, index, watchlist, and drawer views hydrate from the canonical `market_instruments` store protected by 4 bad-data quarantine guards and continuously audited by a **7-Gate Live Integrity Auditor** (`audit_indicators.py --strict`).
- **Built-in Transparency & Guidebooks:** 4-tab **Data Sources & Validation Drawer** (live 7-gate health, feed provenance, rules, formulas) and **62 contextual Guidebooks** (30 page guides + 32 sub-tab walkthroughs accessible via `?`).

### Research, Risk, Markets & Wealth/Tax
- **Research & Screening:** 5-stock canonical comparison (Rebased-100 & RS ratio charts), DCF / Reverse-DCF calculator, 3-tranche pyramid planner, 8-point conviction checklists, 53-factor custom screener, 16-pattern chart scanner, Sector RRG, and 1-year strategy backtester.
- **Global Cues (Pre-Open Impact):** Tracks 23 global feeds + 3 Indian benchmarks at **08:15 IST** with composite Nifty opening gap forecasts, sector heatmaps, and WhatsApp (Meta Cloud API / Twilio), Telegram, and webhook alerts.
- **Risk & Labs:** Portfolio VaR/CVaR & 6 historical crisis stress scenarios, Year × Month returns matrix, 5-factor & Brinson attribution, **Paper Trading Signal Follow-Up** (weekly/monthly P&L tracking), and Black-Scholes options & crash-hedge calculator.
- **Wealth, Mutual Funds & Tax:** Live AMFI India MF NAV sync, CAS import, Stock-Fund Overlap X-Ray, ₹1.25L LTCG Harvester, India ITR Schedule 112A & US Schedule FA / Form 67 reports, 12-month dividend calendar, 1,000-path Monte Carlo / FIRE planner, and 30-lesson interactive Market Academy.

---

## Tech Stack & Project Structure

| Layer | Technology | Location |
| :--- | :--- | :--- |
| **Frontend SPA / PWA** | React 19, Vite 6, `lucide-react`, responsive CSS, Service Worker (`meridian-v6`) | `src/`, `public/` |
| **HTTP, SSE & Auth Server** | Node.js ESM (`>=22.5` / `24 LTS`) — **zero third-party runtime npm packages** | `server.mjs`, `server/` |
| **Database Layer** | SQLite WAL via `node:sqlite` + Python `sqlite3` (46 tables, 46 indexes) | `db.mjs`, `db/`, `db.py`, `db_schema.py` |
| **Market ETL & Audit Workers** | Python 3 (`sqlite3`, `requests`) — Kite/NSE/Screener/Yahoo feeds & 7-gate audit | `*.py` (25 scripts) |
| **Verification Suite** | 6 automated eval suites (124 tests) + live 7-gate DB audit CLI | `eval/`, `audit_indicators.py` |

```text
.
├── server.mjs                    # Node.js HTTP/SSE gateway (binds 127.0.0.1:5179)
├── server/                       # Auth, middleware, security, 14 route modules, 28 engines
├── db.mjs & db/                  # SQLite WAL schema, migrations & 19 repository modules
├── src/                          # React 19 UI (156 components, 23 hooks, 53 utils, 20 CSS files)
├── public/                       # PWA manifest, icons, broker logos & Service Worker
├── *.py                          # Python ETL, canonical indicator merge, scoring & 7-gate audit
├── eval/                         # Automated unit, security, DB, API & pipeline eval runner
├── ARCHITECTURE.md               # Full system architecture, diagrams & module inventory
└── .env.example                  # Optional OAuth, Kite Connect, Admin & server env template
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
   Edit `.env` to enable any optional integrations (see [Configuration](#configuration) below). Meridian runs out of the box locally without any paid keys; connecting Zerodha Kite Connect unlocks official NSE/BSE live quotes, holdings sync, 5m/1D OHLCV, and live WebSocket streaming.

3. **Build the frontend and start the local server:**
   ```bash
   npm run build
   npm start
   ```

4. **Open Meridian in your browser:**
   ```text
   http://127.0.0.1:5179
   ```
   *(For hot-reloading UI development against the running backend, you can also use `npm run dev`.)*

---

## Configuration (`.env`)

All keys in `.env.example` are optional; never commit `.env` or `data/`.

| Variable | Purpose |
| :--- | :--- |
| `PORT` | Server port override (default: `5179`, bound strictly to `127.0.0.1`) |
| `SESSION_SECRET` | Optional 32+ byte hex secret for signing `HttpOnly` session cookies (auto-generated at `data/.session-secret` with mode `0600` if omitted) |
| `KITE_API_KEY`, `KITE_API_SECRET` | Zerodha Kite Connect v3 credentials (Redirect URL: `http://localhost:5179/auth/kite/callback`) |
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
| `08:00` | Daily | USD/INR FX rate sync & atomic US portfolio revaluation |
| `08:15` | Mon–Fri | Global Cues pre-open fetch (23 global + 3 Indian feeds) & morning alert dispatch |
| `08:30` | Daily | Automatic Intraday Trade Book morning purge |
| `09:15–15:35` | Mon–Fri (every 2m) | Nifty 50 5-minute OHLCV pull & in-place bar merge |
| `19:30` | Mon–Fri | India EOD indicator refresh, 7-Gate audit & India post-close summary |

---

## Testing & Verification

Run the automated evaluation suite (domain math, assistant checks, SQLite/crypto invariants, static security checks, API smoke tests, and Python pipeline tests):

```bash
# Fast core evaluation suite (124 tests)
npm run eval

# Full verification including Vite production build and live server checks
npm run eval:full
```

Run the standalone **7-Gate Live Indicator Integrity Audit** against `data/meridian.db`:

```bash
python3 audit_indicators.py --strict
```

---

## Security & Privacy Highlights

- **Loopback Only:** `server.mjs` binds exclusively to `127.0.0.1`, keeping all portfolio and financial records local.
- **Encryption at Rest:** Broker tokens and notification channel secrets are encrypted using HKDF-SHA256 + AAD **AES-256-GCM (`enc:v2:`)** backed by a dedicated `0600` key (`data/.channel-secret`).
- **SSRF & Web Hardening:** DNS-pinned HTTPS outbound transport (`server/utils/http.mjs`), strict CSP, CSRF validation, symlink-confined static serving, and zero dynamic SQL interpolation.
- **Git Hygiene:** `.gitignore` excludes `.env`, `.env.*`, `data/`, `dist/`, `node_modules/`, and `__pycache__/`.
