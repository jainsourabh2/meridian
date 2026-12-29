#!/usr/bin/env python3
"""SQLite DDL schema for Meridian Python scripts (data/meridian.db)."""

SCHEMA_SQL = """
PRAGMA busy_timeout = 15000;
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS users (
  sub TEXT PRIMARY KEY,
  provider TEXT NOT NULL DEFAULT 'google',
  email TEXT,
  name TEXT,
  picture TEXT,
  created_at TEXT,
  last_login_at TEXT,
  prices_status_json TEXT,
  settings_json TEXT
);

CREATE TABLE IF NOT EXISTS user_brokers (
  sub TEXT NOT NULL REFERENCES users(sub) ON DELETE CASCADE,
  broker_id TEXT NOT NULL,
  label TEXT,
  connected INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'disconnected',
  method TEXT,
  user_id TEXT,
  user_name TEXT,
  file_name TEXT,
  cash REAL NOT NULL DEFAULT 0,
  usd_inr REAL,
  holdings_count INTEGER NOT NULL DEFAULT 0,
  login_url TEXT,
  error TEXT,
  conversation_id TEXT,
  last_synced_at TEXT,
  sync_requested_at TEXT,
  updated_at TEXT,
  PRIMARY KEY (sub, broker_id)
);

CREATE TABLE IF NOT EXISTS broker_holdings (
  sub TEXT NOT NULL REFERENCES users(sub) ON DELETE CASCADE,
  broker_id TEXT NOT NULL,
  market TEXT NOT NULL DEFAULT 'IN',
  sym TEXT NOT NULL,
  name TEXT,
  exch TEXT,
  token INTEGER NOT NULL DEFAULT 0,
  isin TEXT,
  currency TEXT NOT NULL DEFAULT 'INR',
  qty REAL NOT NULL,
  avg REAL NOT NULL,
  ltp REAL NOT NULL,
  close REAL NOT NULL,
  pnl REAL NOT NULL DEFAULT 0,
  avg_usd REAL,
  ltp_usd REAL,
  usd_inr REAL,
  sector TEXT,
  PRIMARY KEY (sub, broker_id, market, sym)
);

CREATE TABLE IF NOT EXISTS user_portfolios (
  sub TEXT PRIMARY KEY REFERENCES users(sub) ON DELETE CASCADE,
  as_of TEXT,
  cash REAL NOT NULL DEFAULT 0,
  prices_updated_at TEXT,
  summary_json TEXT NOT NULL,
  sectors_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS holdings (
  sub TEXT NOT NULL REFERENCES users(sub) ON DELETE CASCADE,
  sym TEXT NOT NULL,
  market TEXT NOT NULL DEFAULT 'IN',
  exch TEXT,
  currency TEXT NOT NULL DEFAULT 'INR',
  token INTEGER NOT NULL DEFAULT 0,
  isin TEXT,
  name TEXT,
  sector TEXT,
  tier TEXT,
  is_psu INTEGER NOT NULL DEFAULT 0,
  is_loser INTEGER NOT NULL DEFAULT 0,
  is_stub INTEGER NOT NULL DEFAULT 0,
  qty REAL NOT NULL,
  avg REAL NOT NULL,
  ltp REAL NOT NULL,
  close REAL NOT NULL,
  avg_usd REAL,
  ltp_usd REAL,
  inv REAL NOT NULL,
  cur REAL NOT NULL,
  pnl REAL NOT NULL,
  pnl_pct REAL NOT NULL,
  day_chg REAL NOT NULL,
  day_pct REAL NOT NULL,
  wt REAL NOT NULL DEFAULT 0,
  brokers_json TEXT,
  fund_score REAL,
  tech_score REAL,
  score REAL,
  signal TEXT,
  signal_reason TEXT,
  score_breakdown_json TEXT,
  fundamentals_json TEXT,
  tech_json TEXT,
  PRIMARY KEY (sub, sym)
);

CREATE INDEX IF NOT EXISTS idx_holdings_sub_loser ON holdings(sub, is_loser);
CREATE INDEX IF NOT EXISTS idx_holdings_sub_market ON holdings(sub, market);

CREATE TABLE IF NOT EXISTS user_charts (
  sub TEXT NOT NULL REFERENCES users(sub) ON DELETE CASCADE,
  sym TEXT NOT NULL,
  market TEXT NOT NULL DEFAULT '',
  series_json TEXT NOT NULL,
  PRIMARY KEY (sub, sym)
);

CREATE TABLE IF NOT EXISTS user_state (
  sub TEXT PRIMARY KEY REFERENCES users(sub) ON DELETE CASCADE,
  updated_at TEXT,
  custom_sls_json TEXT NOT NULL DEFAULT '{}',
  notes_json TEXT NOT NULL DEFAULT '{}',
  ipo_stubs_json TEXT NOT NULL DEFAULT '[]',
  queue_json TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS watchlist_items (
  sub TEXT NOT NULL REFERENCES users(sub) ON DELETE CASCADE,
  sym TEXT NOT NULL,
  market TEXT NOT NULL DEFAULT 'IN',
  exch TEXT NOT NULL DEFAULT 'NSE',
  position INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending_fetch',
  added_at TEXT,
  updated_at TEXT,
  data_json TEXT NOT NULL,
  PRIMARY KEY (sub, sym, market)
);

CREATE INDEX IF NOT EXISTS idx_watchlist_sub_pos ON watchlist_items(sub, position ASC, added_at DESC);

CREATE TABLE IF NOT EXISTS instruments (
  sym TEXT NOT NULL,
  exch TEXT NOT NULL,
  name TEXT NOT NULL,
  token INTEGER NOT NULL,
  sym_u TEXT NOT NULL,
  name_u TEXT NOT NULL,
  clean INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (exch, sym)
);

CREATE INDEX IF NOT EXISTS idx_inst_sym_u ON instruments(sym_u);
CREATE INDEX IF NOT EXISTS idx_inst_name_u ON instruments(name_u);

CREATE TABLE IF NOT EXISTS enrichment_cache (
  cache_key TEXT PRIMARY KEY,
  data_json TEXT NOT NULL,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS corporate_actions (
  id TEXT PRIMARY KEY,
  sym TEXT NOT NULL,
  market TEXT NOT NULL DEFAULT 'IN',
  exch TEXT,
  type TEXT NOT NULL,
  title TEXT,
  detail TEXT,
  amount_per_share REAL,
  currency TEXT NOT NULL DEFAULT 'INR',
  ex_date TEXT,
  record_date TEXT,
  pay_date TEXT,
  status TEXT NOT NULL DEFAULT 'confirmed'
);

CREATE INDEX IF NOT EXISTS idx_ca_sym ON corporate_actions(sym);

CREATE TABLE IF NOT EXISTS ipos (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sym TEXT,
  market TEXT NOT NULL DEFAULT 'IN',
  exch TEXT,
  board TEXT,
  sector TEXT,
  status TEXT NOT NULL DEFAULT 'upcoming',
  currency TEXT NOT NULL DEFAULT 'INR',
  price_band TEXT,
  price_low REAL,
  price_high REAL,
  face_value TEXT,
  lot_size INTEGER,
  min_investment TEXT,
  issue_size TEXT,
  fresh_issue TEXT,
  ofs_issue TEXT,
  open_date TEXT,
  close_date TEXT,
  allotment_date TEXT,
  refund_date TEXT,
  listing_date TEXT,
  gmp TEXT,
  subscription_json TEXT,
  registrar TEXT,
  lead_managers TEXT,
  valuation TEXT,
  about TEXT,
  objectives TEXT,
  strengths_json TEXT,
  risks_json TEXT,
  apply_url TEXT
);

CREATE INDEX IF NOT EXISTS idx_ipos_market_status ON ipos(market, status);

CREATE TABLE IF NOT EXISTS ipo_video_analyses (
  ipo_id TEXT NOT NULL,
  video_id TEXT NOT NULL,
  channel_id TEXT NOT NULL DEFAULT 'UCZ56bfzgD7hIYGZ2k5SEtbA',
  channel_handle TEXT NOT NULL DEFAULT '@VibhorVarshney',
  channel_name TEXT NOT NULL DEFAULT 'Vibhor Varshney',
  video_title TEXT NOT NULL,
  video_url TEXT NOT NULL,
  video_type TEXT NOT NULL DEFAULT 'review',
  published_at TEXT,
  duration_sec INTEGER NOT NULL DEFAULT 0,
  verdict_code TEXT NOT NULL DEFAULT 'NEUTRAL',
  verdict_label TEXT NOT NULL DEFAULT '',
  expected_listing_gain TEXT,
  expected_subscription TEXT,
  gmp_mentioned TEXT,
  summary TEXT NOT NULL DEFAULT '',
  listing_strategy TEXT,
  key_positives_json TEXT NOT NULL DEFAULT '[]',
  key_risks_json TEXT NOT NULL DEFAULT '[]',
  analysis_source TEXT NOT NULL DEFAULT 'llm_transcript',
  analyzed_at TEXT NOT NULL,
  PRIMARY KEY (ipo_id, video_id)
);

CREATE INDEX IF NOT EXISTS idx_ipo_video_ipo_id ON ipo_video_analyses(ipo_id);

CREATE TABLE IF NOT EXISTS index_benchmarks (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  last_value REAL NOT NULL DEFAULT 0,
  prev_close REAL NOT NULL DEFAULT 0,
  points_change REAL NOT NULL DEFAULT 0,
  pct_change REAL NOT NULL DEFAULT 0,
  open REAL,
  high REAL,
  low REAL,
  pe REAL,
  pb REAL,
  div_yield REAL,
  turnover_cr REAL,
  constituent_count INTEGER NOT NULL DEFAULT 0,
  as_of TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS index_stocks (
  sym TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  isin TEXT,
  exch TEXT NOT NULL DEFAULT 'NSE',
  sector TEXT NOT NULL DEFAULT 'Other',
  in_nifty50 INTEGER NOT NULL DEFAULT 0,
  in_nifty100 INTEGER NOT NULL DEFAULT 0,
  in_nifty500 INTEGER NOT NULL DEFAULT 0,
  ltp REAL NOT NULL DEFAULT 0,
  close REAL NOT NULL DEFAULT 0,
  day_chg REAL NOT NULL DEFAULT 0,
  day_pct REAL NOT NULL DEFAULT 0,
  open REAL,
  high REAL,
  low REAL,
  volume REAL,
  mcap_cr REAL,
  fund_score REAL,
  tech_score REAL,
  score REAL,
  signal TEXT,
  signal_reason TEXT,
  score_breakdown_json TEXT,
  fundamentals_json TEXT,
  tech_json TEXT,
  patterns_json TEXT,
  updated_at TEXT,
  prices_updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_index_stocks_n50 ON index_stocks(in_nifty50);
CREATE INDEX IF NOT EXISTS idx_index_stocks_n100 ON index_stocks(in_nifty100);
CREATE INDEX IF NOT EXISTS idx_index_stocks_n500 ON index_stocks(in_nifty500);
CREATE INDEX IF NOT EXISTS idx_index_stocks_sector ON index_stocks(sector);

CREATE TABLE IF NOT EXISTS index_charts (
  sym TEXT PRIMARY KEY,
  series_json TEXT NOT NULL,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS us_index_stocks (
  sym TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  exch TEXT NOT NULL DEFAULT 'NASDAQ',
  sector TEXT NOT NULL DEFAULT 'Other',
  industry TEXT,
  in_nasdaq100 INTEGER NOT NULL DEFAULT 0,
  in_sp500 INTEGER NOT NULL DEFAULT 0,
  ltp_usd REAL NOT NULL DEFAULT 0,
  close_usd REAL NOT NULL DEFAULT 0,
  day_chg_usd REAL NOT NULL DEFAULT 0,
  day_pct REAL NOT NULL DEFAULT 0,
  volume REAL,
  mcap_usd REAL,
  fund_score REAL,
  tech_score REAL,
  score REAL,
  signal TEXT,
  signal_reason TEXT,
  score_breakdown_json TEXT,
  fundamentals_json TEXT,
  tech_json TEXT,
  updated_at TEXT,
  prices_updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_us_index_stocks_n100 ON us_index_stocks(in_nasdaq100);
CREATE INDEX IF NOT EXISTS idx_us_index_stocks_sp500 ON us_index_stocks(in_sp500);

CREATE TABLE IF NOT EXISTS us_index_charts (
  sym TEXT PRIMARY KEY,
  series_json TEXT NOT NULL,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS market_instruments (
  market TEXT NOT NULL,
  sym TEXT NOT NULL,
  exch TEXT NOT NULL DEFAULT 'NSE',
  name TEXT NOT NULL DEFAULT '',
  sector TEXT NOT NULL DEFAULT 'Other',
  tier TEXT NOT NULL DEFAULT 'B',
  ltp REAL NOT NULL DEFAULT 0,
  close REAL NOT NULL DEFAULT 0,
  day_chg REAL NOT NULL DEFAULT 0,
  day_pct REAL NOT NULL DEFAULT 0,
  as_of_date TEXT NOT NULL DEFAULT '',
  fund_source TEXT NOT NULL DEFAULT '',
  tech_source TEXT NOT NULL DEFAULT '',
  fund_score REAL,
  tech_score REAL,
  score REAL,
  signal TEXT,
  signal_reason TEXT,
  score_breakdown_json TEXT NOT NULL DEFAULT '{}',
  fundamentals_json TEXT NOT NULL DEFAULT '{}',
  typed_metrics_json TEXT NOT NULL DEFAULT '{}',
  tech_json TEXT NOT NULL DEFAULT '{}',
  quality_flags_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL,
  prices_updated_at TEXT,
  PRIMARY KEY (market, sym)
);
CREATE INDEX IF NOT EXISTS idx_market_instruments_market_asof ON market_instruments(market, as_of_date);

CREATE TABLE IF NOT EXISTS trailing_stops (
  id TEXT PRIMARY KEY,
  sub TEXT NOT NULL REFERENCES users(sub) ON DELETE CASCADE,
  sym TEXT NOT NULL,
  market TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL DEFAULT 'pct',
  param REAL NOT NULL DEFAULT 10,
  peak_price REAL NOT NULL DEFAULT 0,
  peak_date TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  triggered_at TEXT,
  note TEXT,
  updated_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(sub, sym, market)
);
CREATE INDEX IF NOT EXISTS idx_trailing_stops_sub ON trailing_stops(sub);

CREATE TABLE IF NOT EXISTS intraday_candles (
  sym TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  sector TEXT NOT NULL DEFAULT 'Other',
  candles_json TEXT NOT NULL,
  days_json TEXT NOT NULL DEFAULT '[]',
  candle_count INTEGER NOT NULL DEFAULT 0,
  last_ts INTEGER,
  ltp REAL NOT NULL DEFAULT 0,
  prev_close REAL NOT NULL DEFAULT 0,
  day_chg REAL NOT NULL DEFAULT 0,
  day_pct REAL NOT NULL DEFAULT 0,
  session_open REAL,
  session_high REAL,
  session_low REAL,
  volume REAL NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS intraday_trade_book (
  id TEXT PRIMARY KEY,
  sub TEXT NOT NULL REFERENCES users(sub) ON DELETE CASCADE,
  trade_date TEXT NOT NULL,
  symbol TEXT NOT NULL,
  strategy_id TEXT NOT NULL,
  strategy_name TEXT NOT NULL,
  signal TEXT NOT NULL,
  is_reversal INTEGER NOT NULL DEFAULT 0,
  candle_ts INTEGER NOT NULL,
  candle_time_ist TEXT NOT NULL,
  price REAL NOT NULL,
  stop_loss REAL,
  target REAL,
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'OPEN',
  exit_price REAL,
  exit_ts INTEGER,
  exit_time_ist TEXT,
  pnl_pct REAL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(sub, trade_date, symbol, strategy_id, candle_ts, signal)
);
CREATE INDEX IF NOT EXISTS idx_intraday_tb_sub_date ON intraday_trade_book(sub, trade_date, candle_ts DESC);
CREATE INDEX IF NOT EXISTS idx_intraday_tb_sub_date_desc ON intraday_trade_book(sub, trade_date DESC, candle_ts DESC, symbol ASC);
CREATE INDEX IF NOT EXISTS idx_intraday_tb_date ON intraday_trade_book(trade_date);
CREATE INDEX IF NOT EXISTS idx_holdings_sub_loser_pnl ON holdings(sub, is_loser, pnl ASC);
CREATE INDEX IF NOT EXISTS idx_index_stocks_n50_mcap ON index_stocks(in_nifty50, mcap_cr DESC, sym ASC);
CREATE INDEX IF NOT EXISTS idx_index_stocks_n100_mcap ON index_stocks(in_nifty100, mcap_cr DESC, sym ASC);
CREATE INDEX IF NOT EXISTS idx_index_stocks_n500_mcap ON index_stocks(in_nifty500, mcap_cr DESC, sym ASC);
CREATE INDEX IF NOT EXISTS idx_us_index_stocks_n100_mcap ON us_index_stocks(in_nasdaq100, mcap_usd DESC, sym ASC);
CREATE INDEX IF NOT EXISTS idx_us_index_stocks_sp500_mcap ON us_index_stocks(in_sp500, mcap_usd DESC, sym ASC);
"""
