import { INTRADAY_STRATEGY_VERSION } from '../src/utils/intradayConstants.js';

/**
 * SQLite DDL Schema & Idempotent Column Migrations for Meridian (43 tables).
 * Invoked once during database initialization by db/connection.mjs.
 */
export function initSchema(db) {
  db.exec(`
    PRAGMA busy_timeout = 15000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA cache_size = -32000;
    PRAGMA temp_store = MEMORY;
    PRAGMA mmap_size = 134217728;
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
    CREATE TABLE IF NOT EXISTS api_metrics (
      day TEXT NOT NULL,
      method TEXT NOT NULL,
      endpoint TEXT NOT NULL,
      hits INTEGER NOT NULL DEFAULT 0,
      ok_count INTEGER NOT NULL DEFAULT 0,
      err_count INTEGER NOT NULL DEFAULT 0,
      last_hit_at TEXT NOT NULL,
      PRIMARY KEY (day, method, endpoint)
    );
    CREATE INDEX IF NOT EXISTS idx_api_metrics_day ON api_metrics(day DESC);
    CREATE TABLE IF NOT EXISTS portfolio_snapshots (
      sub TEXT NOT NULL,
      day TEXT NOT NULL,
      invested REAL NOT NULL DEFAULT 0,
      current REAL NOT NULL DEFAULT 0,
      pnl REAL NOT NULL DEFAULT 0,
      day_chg REAL NOT NULL DEFAULT 0,
      in_current REAL NOT NULL DEFAULT 0,
      us_current REAL NOT NULL DEFAULT 0,
      usd_inr REAL NOT NULL DEFAULT 86,
      nifty_close REAL,
      sp500_close REAL,
      PRIMARY KEY (sub, day)
    );
    CREATE TABLE IF NOT EXISTS user_alerts (
      id TEXT PRIMARY KEY,
      sub TEXT NOT NULL,
      sym TEXT NOT NULL,
      kind TEXT NOT NULL,
      threshold REAL,
      note TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      triggered_at TEXT,
      last_value REAL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_user_alerts_sub ON user_alerts(sub);
    CREATE TABLE IF NOT EXISTS trade_journal (
      id TEXT PRIMARY KEY,
      sub TEXT NOT NULL,
      sym TEXT NOT NULL,
      market TEXT NOT NULL DEFAULT '',
      entry_type TEXT NOT NULL DEFAULT 'thesis',
      title TEXT NOT NULL,
      body TEXT,
      conviction TEXT DEFAULT 'med',
      review_date TEXT,
      price_at_entry REAL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_trade_journal_sub ON trade_journal(sub, sym);
    CREATE TABLE IF NOT EXISTS earnings_notes (
      id TEXT PRIMARY KEY,
      sub TEXT NOT NULL,
      sym TEXT NOT NULL,
      market TEXT NOT NULL DEFAULT '',
      quarter TEXT NOT NULL,
      result_date TEXT,
      verdict TEXT NOT NULL DEFAULT 'upcoming',
      rev_yoy TEXT,
      pat_yoy TEXT,
      notes TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_earnings_notes_sub ON earnings_notes(sub);
    CREATE TABLE IF NOT EXISTS other_assets (
      id TEXT PRIMARY KEY,
      sub TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'mutual_fund',
      name TEXT NOT NULL,
      folio TEXT,
      invested REAL NOT NULL DEFAULT 0,
      current REAL NOT NULL DEFAULT 0,
      units REAL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_other_assets_sub ON other_assets(sub);
    CREATE TABLE IF NOT EXISTS saved_views (
      id TEXT PRIMARY KEY,
      sub TEXT NOT NULL,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      config_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_saved_views_sub ON saved_views(sub, kind);
    CREATE TABLE IF NOT EXISTS tax_lots (
      id TEXT PRIMARY KEY,
      sub TEXT NOT NULL,
      sym TEXT NOT NULL,
      market TEXT NOT NULL DEFAULT 'IN',
      buy_date TEXT NOT NULL,
      qty REAL NOT NULL,
      buy_price REAL NOT NULL,
      fx_rate_at_buy REAL,
      sold_date TEXT,
      sold_price REAL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tax_lots_sub ON tax_lots(sub, sym);
    CREATE TABLE IF NOT EXISTS rebalance_targets (
      sub TEXT PRIMARY KEY,
      targets_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS closed_trades (
      id TEXT PRIMARY KEY,
      sub TEXT NOT NULL,
      sym TEXT NOT NULL,
      market TEXT NOT NULL DEFAULT 'IN',
      buy_date TEXT NOT NULL,
      sell_date TEXT NOT NULL,
      qty REAL NOT NULL,
      buy_price REAL NOT NULL,
      sell_price REAL NOT NULL,
      charges REAL NOT NULL DEFAULT 0,
      setup TEXT,
      notes TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_closed_trades_sub ON closed_trades(sub);
    CREATE TABLE IF NOT EXISTS cashflows (
      id TEXT PRIMARY KEY,
      sub TEXT NOT NULL,
      flow_date TEXT NOT NULL,
      amount REAL NOT NULL,
      kind TEXT NOT NULL DEFAULT 'deposit',
      market TEXT NOT NULL DEFAULT 'IN',
      sym TEXT,
      note TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_cashflows_sub ON cashflows(sub);
    CREATE TABLE IF NOT EXISTS financial_goals (
      id TEXT PRIMARY KEY,
      sub TEXT NOT NULL,
      name TEXT NOT NULL,
      target_amount REAL NOT NULL,
      current_amount REAL NOT NULL DEFAULT 0,
      monthly_sip REAL NOT NULL DEFAULT 0,
      target_year INTEGER NOT NULL,
      expected_cagr REAL NOT NULL DEFAULT 12,
      linked_syms TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_financial_goals_sub ON financial_goals(sub);
    CREATE TABLE IF NOT EXISTS sips (
      id TEXT PRIMARY KEY,
      sub TEXT NOT NULL,
      name TEXT NOT NULL,
      sym TEXT,
      category TEXT NOT NULL DEFAULT 'mutual_fund',
      amount REAL NOT NULL,
      day_of_month INTEGER NOT NULL DEFAULT 5,
      frequency TEXT NOT NULL DEFAULT 'monthly',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sips_sub ON sips(sub);
    CREATE TABLE IF NOT EXISTS family_members (
      id TEXT PRIMARY KEY,
      sub TEXT NOT NULL,
      name TEXT NOT NULL,
      relation TEXT NOT NULL DEFAULT 'Spouse',
      equity_inr REAL NOT NULL DEFAULT 0,
      other_inr REAL NOT NULL DEFAULT 0,
      ltcg_used_inr REAL NOT NULL DEFAULT 0,
      notes TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_family_members_sub ON family_members(sub);
    CREATE TABLE IF NOT EXISTS news_items (
      id TEXT PRIMARY KEY,
      sub TEXT NOT NULL,
      sym TEXT NOT NULL,
      title TEXT NOT NULL,
      source TEXT,
      url TEXT,
      sentiment TEXT NOT NULL DEFAULT 'neutral',
      high_impact INTEGER NOT NULL DEFAULT 0,
      published_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_news_items_sub ON news_items(sub);
    CREATE TABLE IF NOT EXISTS insider_deals (
      id TEXT PRIMARY KEY,
      sub TEXT NOT NULL,
      sym TEXT NOT NULL,
      deal_type TEXT NOT NULL DEFAULT 'promoter_buy',
      actor TEXT,
      qty REAL,
      price REAL,
      value_inr REAL,
      pledge_pct REAL,
      deal_date TEXT,
      note TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_insider_deals_sub ON insider_deals(sub);
    CREATE TABLE IF NOT EXISTS notification_channels (
      sub TEXT PRIMARY KEY,
      config_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS shared_snapshots (
      token TEXT PRIMARY KEY,
      sub TEXT NOT NULL,
      title TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_shared_snapshots_sub ON shared_snapshots(sub);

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

    CREATE TABLE IF NOT EXISTS user_schedules (
      sub TEXT PRIMARY KEY,
      config_json TEXT NOT NULL,
      last_runs_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS paper_portfolios (
      id TEXT PRIMARY KEY,
      sub TEXT NOT NULL,
      name TEXT NOT NULL,
      strategy TEXT NOT NULL DEFAULT 'general',
      initial_cash REAL NOT NULL DEFAULT 1000000,
      cash REAL NOT NULL DEFAULT 1000000,
      notes TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_paper_portfolios_sub ON paper_portfolios(sub);

    CREATE TABLE IF NOT EXISTS paper_trades (
      id TEXT PRIMARY KEY,
      portfolio_id TEXT NOT NULL,
      sub TEXT NOT NULL,
      sym TEXT NOT NULL,
      market TEXT NOT NULL DEFAULT 'IN',
      side TEXT NOT NULL DEFAULT 'BUY',
      qty REAL NOT NULL,
      entry_price REAL NOT NULL,
      sl REAL,
      target REAL,
      status TEXT NOT NULL DEFAULT 'open',
      exit_price REAL,
      opened_at TEXT NOT NULL,
      closed_at TEXT,
      note TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_paper_trades_sub ON paper_trades(sub, portfolio_id);

    CREATE TABLE IF NOT EXISTS filing_notes (
      id TEXT PRIMARY KEY,
      sub TEXT NOT NULL,
      sym TEXT NOT NULL,
      market TEXT NOT NULL DEFAULT '',
      filing_type TEXT NOT NULL DEFAULT 'quarterly',
      period TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      summary TEXT,
      promoter_pct REAL,
      pledge_pct REAL,
      cfo_to_pat REAL,
      debt_to_equity REAL,
      guidance_status TEXT NOT NULL DEFAULT 'maintained',
      red_flags_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_filing_notes_sub ON filing_notes(sub, sym);

    CREATE TABLE IF NOT EXISTS conviction_checklists (
      id TEXT PRIMARY KEY,
      sub TEXT NOT NULL,
      sym TEXT NOT NULL,
      market TEXT NOT NULL DEFAULT 'IN',
      items_json TEXT NOT NULL DEFAULT '[]',
      score INTEGER NOT NULL DEFAULT 0,
      max_score INTEGER NOT NULL DEFAULT 8,
      verdict TEXT NOT NULL DEFAULT 'Needs Work',
      thesis_note TEXT NOT NULL DEFAULT '',
      invalidation TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      UNIQUE(sub, sym, market)
    );
    CREATE INDEX IF NOT EXISTS idx_checklists_sub ON conviction_checklists(sub, updated_at);

    CREATE TABLE IF NOT EXISTS global_market_snapshots (
      day TEXT PRIMARY KEY,
      slot TEXT NOT NULL DEFAULT 'live',
      fetched_at TEXT NOT NULL,
      trigger_source TEXT NOT NULL DEFAULT 'manual',
      score REAL NOT NULL DEFAULT 0,
      verdict TEXT NOT NULL DEFAULT '',
      est_gap_pct REAL NOT NULL DEFAULT 0,
      nifty_prev_close REAL,
      payload_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_global_market_snapshots_fetched ON global_market_snapshots(fetched_at DESC);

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
  `);

  // Safe idempotent column migrations
  const userCols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  if (!userCols.includes('settings_json')) {
    db.exec('ALTER TABLE users ADD COLUMN settings_json TEXT');
  }

  const assetCols = new Set(db.prepare('PRAGMA table_info(other_assets)').all().map((c) => c.name));
  if (!assetCols.has('amfi_code')) db.exec('ALTER TABLE other_assets ADD COLUMN amfi_code TEXT');
  if (!assetCols.has('plan_type')) db.exec("ALTER TABLE other_assets ADD COLUMN plan_type TEXT DEFAULT 'direct'");
  if (!assetCols.has('expense_ratio')) db.exec('ALTER TABLE other_assets ADD COLUMN expense_ratio REAL');
  if (!assetCols.has('maturity_date')) db.exec('ALTER TABLE other_assets ADD COLUMN maturity_date TEXT');
  if (!assetCols.has('interest_rate')) db.exec('ALTER TABLE other_assets ADD COLUMN interest_rate REAL');
  if (!assetCols.has('last_nav')) db.exec('ALTER TABLE other_assets ADD COLUMN last_nav REAL');
  if (!assetCols.has('nav_date')) db.exec('ALTER TABLE other_assets ADD COLUMN nav_date TEXT');

  const ptCols = new Set(db.prepare('PRAGMA table_info(paper_trades)').all().map((c) => c.name));
  if (!ptCols.has('entry_date')) db.exec('ALTER TABLE paper_trades ADD COLUMN entry_date TEXT');
  if (!ptCols.has('exit_date')) db.exec('ALTER TABLE paper_trades ADD COLUMN exit_date TEXT');
  if (!ptCols.has('signal_at_entry')) db.exec("ALTER TABLE paper_trades ADD COLUMN signal_at_entry TEXT DEFAULT 'Manual'");
  if (!ptCols.has('score_at_entry')) db.exec('ALTER TABLE paper_trades ADD COLUMN score_at_entry REAL');
  if (!ptCols.has('fund_score_at_entry')) db.exec('ALTER TABLE paper_trades ADD COLUMN fund_score_at_entry REAL');
  if (!ptCols.has('tech_score_at_entry')) db.exec('ALTER TABLE paper_trades ADD COLUMN tech_score_at_entry REAL');
  if (!ptCols.has('review_cadence')) db.exec("ALTER TABLE paper_trades ADD COLUMN review_cadence TEXT DEFAULT 'weekly'");
  if (!ptCols.has('checkins_json')) db.exec("ALTER TABLE paper_trades ADD COLUMN checkins_json TEXT NOT NULL DEFAULT '[]'");
  if (!ptCols.has('entry_fx_rate')) db.exec('ALTER TABLE paper_trades ADD COLUMN entry_fx_rate REAL');

  const alertCols = new Set(db.prepare('PRAGMA table_info(user_alerts)').all().map((c) => c.name));
  if (!alertCols.has('market')) db.exec("ALTER TABLE user_alerts ADD COLUMN market TEXT DEFAULT ''");

  const tsCols = new Set(db.prepare('PRAGMA table_info(trailing_stops)').all().map((c) => c.name));
  if (!tsCols.has('market')) db.exec("ALTER TABLE trailing_stops ADD COLUMN market TEXT NOT NULL DEFAULT ''");

  const enCols = new Set(db.prepare('PRAGMA table_info(earnings_notes)').all().map((c) => c.name));
  if (!enCols.has('market')) db.exec("ALTER TABLE earnings_notes ADD COLUMN market TEXT NOT NULL DEFAULT ''");

  const tjCols = new Set(db.prepare('PRAGMA table_info(trade_journal)').all().map((c) => c.name));
  if (!tjCols.has('market')) db.exec("ALTER TABLE trade_journal ADD COLUMN market TEXT NOT NULL DEFAULT ''");
  db.exec('CREATE INDEX IF NOT EXISTS idx_trade_journal_sub_mkt ON trade_journal(sub, sym, market)');

  const fnCols = new Set(db.prepare('PRAGMA table_info(filing_notes)').all().map((c) => c.name));
  if (!fnCols.has('market')) db.exec("ALTER TABLE filing_notes ADD COLUMN market TEXT NOT NULL DEFAULT ''");
  db.exec('CREATE INDEX IF NOT EXISTS idx_filing_notes_sub_mkt ON filing_notes(sub, sym, market)');

  // Migrate watchlist_items PRIMARY KEY (sub, sym) -> (sub, sym, market) BEFORE user_charts backfill
  const wlCols = new Set(db.prepare('PRAGMA table_info(watchlist_items)').all().map((c) => c.name));
  if (!wlCols.has('market')) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`
        CREATE TABLE watchlist_items_new (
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
        INSERT OR IGNORE INTO watchlist_items_new (sub, sym, market, exch, position, status, added_at, updated_at, data_json)
        SELECT sub,
          CASE
            WHEN UPPER(sym) LIKE '%.US' OR UPPER(sym) LIKE '%.IN' OR UPPER(sym) LIKE '%.NS' OR UPPER(sym) LIKE '%.BO'
            THEN UPPER(SUBSTR(sym, 1, LENGTH(sym) - 3))
            ELSE UPPER(sym)
          END,
          CASE
            WHEN UPPER(sym) LIKE '%.US' THEN 'US'
            WHEN UPPER(sym) LIKE '%.IN' OR UPPER(sym) LIKE '%.NS' OR UPPER(sym) LIKE '%.BO' THEN 'IN'
            WHEN UPPER(exch) IN ('NASDAQ','NYSE','AMEX','ARCA','BATS','US','OTC','NMS','NYQ') THEN 'US'
            ELSE 'IN'
          END,
          exch, position, status, added_at, updated_at, data_json
        FROM watchlist_items;
        DROP TABLE watchlist_items;
        ALTER TABLE watchlist_items_new RENAME TO watchlist_items;
      `);
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      throw err;
    }
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_watchlist_sub_pos ON watchlist_items(sub, position ASC, added_at DESC)');

  const ucCols = new Set(db.prepare('PRAGMA table_info(user_charts)').all().map((c) => c.name));
  if (!ucCols.has('market')) {
    db.exec("ALTER TABLE user_charts ADD COLUMN market TEXT NOT NULL DEFAULT ''");
  }
  // Idempotent backfill for any untagged user_charts rows (tagged suffix -> holdings -> unique single-market watchlist)
  if (db.prepare("SELECT 1 FROM user_charts WHERE market = '' LIMIT 1").get()) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`
        UPDATE user_charts SET market = 'US' WHERE market = '' AND UPPER(sym) LIKE '%.US';
        UPDATE user_charts SET market = 'IN' WHERE market = '' AND UPPER(sym) LIKE '%.IN';
        UPDATE user_charts
        SET market = COALESCE(
          (SELECT CASE WHEN h.market = 'US' OR UPPER(COALESCE(h.exch, '')) IN ('NASDAQ','NYSE','AMEX','ARCA','BATS','US','OTC','NMS','NYQ') THEN 'US' ELSE 'IN' END
           FROM holdings h
           WHERE h.sub = user_charts.sub AND UPPER(h.sym) = UPPER(user_charts.sym)
             AND NOT EXISTS (
               SELECT 1 FROM user_charts u2
               WHERE u2.sub = user_charts.sub
                 AND UPPER(u2.sym) = UPPER(user_charts.sym) || '.' || (
                   CASE WHEN h.market = 'US' OR UPPER(COALESCE(h.exch, '')) IN ('NASDAQ','NYSE','AMEX','ARCA','BATS','US','OTC','NMS','NYQ') THEN 'US' ELSE 'IN' END
                 )
             )
           LIMIT 1),
          (SELECT CASE
             WHEN COUNT(DISTINCT w.market) = 1 AND NOT EXISTS (
               SELECT 1 FROM user_charts u2
               WHERE u2.sub = user_charts.sub
                 AND UPPER(u2.sym) = UPPER(user_charts.sym) || '.' || (
                   SELECT w2.market FROM watchlist_items w2
                   WHERE w2.sub = user_charts.sub AND UPPER(w2.sym) = UPPER(user_charts.sym)
                   LIMIT 1
                 )
             ) THEN MIN(w.market)
             ELSE ''
           END
           FROM watchlist_items w WHERE w.sub = user_charts.sub AND UPPER(w.sym) = UPPER(user_charts.sym)),
          ''
        )
        WHERE market = ''
      `);
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      throw err;
    }
  }

  // Migrate trailing_stops UNIQUE(sub, sym) -> UNIQUE(sub, sym, market) for dual-market ticker support
  const tsSchemaRow = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'trailing_stops'").get();
  if (tsSchemaRow?.sql && !/UNIQUE\s*\(\s*sub\s*,\s*sym\s*,\s*market\s*\)/i.test(tsSchemaRow.sql)) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`
        CREATE TABLE trailing_stops_new (
          id TEXT PRIMARY KEY,
          sub TEXT NOT NULL,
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
        INSERT OR IGNORE INTO trailing_stops_new (id, sub, sym, market, mode, param, peak_price, peak_date, active, triggered_at, note, updated_at, created_at)
        SELECT id, sub, sym, COALESCE(market, ''), mode, param, peak_price, peak_date, active, triggered_at, note, updated_at, created_at
        FROM trailing_stops;
        DROP TABLE trailing_stops;
        ALTER TABLE trailing_stops_new RENAME TO trailing_stops;
        CREATE INDEX IF NOT EXISTS idx_trailing_stops_sub ON trailing_stops(sub);
      `);
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      throw err;
    }
  }

  // Atomically backfill & deduplicate legacy trailing_stops rows with market = '', mixed case, or suffixes (.US/.IN/.NS/.BO)
  if (
    db.prepare(
      "SELECT 1 FROM trailing_stops WHERE market = '' OR sym != UPPER(sym) OR UPPER(sym) LIKE '%.US' OR UPPER(sym) LIKE '%.IN' OR UPPER(sym) LIKE '%.NS' OR UPPER(sym) LIKE '%.BO' LIMIT 1"
    ).get()
  ) {
    const US_EXCH_SET = new Set(['NASDAQ', 'NYSE', 'AMEX', 'ARCA', 'BATS', 'US', 'OTC', 'NMS', 'NYQ']);
    db.exec('BEGIN IMMEDIATE');
    try {
      const allTs = db.prepare('SELECT rowid, id, sub, sym, market, updated_at, created_at FROM trailing_stops').all();
      const holdLookup = db.prepare(
        `SELECT market, exch FROM holdings
         WHERE sub = ? AND UPPER(sym) IN (?, ?, ?, ?, ?)
         ORDER BY CASE WHEN UPPER(sym) = ? THEN 0 ELSE 1 END
         LIMIT 1`
      );
      const wlLookup = db.prepare('SELECT DISTINCT market FROM watchlist_items WHERE sub = ? AND UPPER(sym) IN (?, ?, ?, ?, ?)');
      const usIdxLookup = db.prepare('SELECT 1 FROM us_index_stocks WHERE UPPER(sym) = ? LIMIT 1');
      const inIdxLookup = db.prepare('SELECT 1 FROM index_stocks WHERE UPPER(sym) = ? LIMIT 1');
      const groups = new Map();
      for (const r of allTs) {
        const rawU = String(r.sym || '').trim().toUpperCase();
        if (!rawU) continue;
        const hasUs = /\.US$/i.test(rawU);
        const hasIn = /\.(?:IN|NS|BO)$/i.test(rawU);
        let normSym = rawU;
        while (normSym.length > 3 && /\.(?:US|IN|NS|BO)$/i.test(normSym)) {
          normSym = normSym.slice(0, -3);
        }
        const curMkt = String(r.market || '').trim().toUpperCase();
        let normMkt = '';
        if (hasUs) normMkt = 'US';
        else if (hasIn) normMkt = 'IN';
        else if (curMkt === 'US' || curMkt === 'IN') normMkt = curMkt;
        else {
          const hRow = holdLookup.get(r.sub, normSym, `${normSym}.US`, `${normSym}.IN`, `${normSym}.NS`, `${normSym}.BO`, normSym);
          if (hRow) {
            normMkt = (hRow.market === 'US' || US_EXCH_SET.has(String(hRow.exch || '').trim().toUpperCase())) ? 'US' : 'IN';
          } else {
            const wRows = wlLookup.all(r.sub, normSym, `${normSym}.US`, `${normSym}.IN`, `${normSym}.NS`, `${normSym}.BO`);
            if (wRows.length === 1 && (wRows[0].market === 'US' || wRows[0].market === 'IN')) {
              normMkt = wRows[0].market;
            } else {
              normMkt = (usIdxLookup.get(normSym) && !inIdxLookup.get(normSym)) ? 'US' : 'IN';
            }
          }
        }
        const key = `${r.sub}|${normMkt}|${normSym}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push({
          ...r,
          normSym,
          normMkt,
          canonical: r.sym === normSym && r.market === normMkt ? 1 : 0,
        });
      }
      const delTs = db.prepare('DELETE FROM trailing_stops WHERE id = ?');
      const updTs = db.prepare('UPDATE trailing_stops SET sym = ?, market = ? WHERE id = ?');
      const toUpdate = [];
      for (const rows of groups.values()) {
        rows.sort((a, b) => {
          const uCmp = String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
          if (uCmp !== 0) return uCmp;
          if (b.canonical !== a.canonical) return b.canonical - a.canonical;
          const cCmp = String(b.created_at || '').localeCompare(String(a.created_at || ''));
          if (cCmp !== 0) return cCmp;
          return Number(b.rowid || 0) - Number(a.rowid || 0);
        });
        const [winner, ...losers] = rows;
        for (const loser of losers) delTs.run(loser.id);
        if (winner.sym !== winner.normSym || winner.market !== winner.normMkt) {
          toUpdate.push(winner);
        }
      }
      for (const w of toUpdate) {
        updTs.run(w.normSym, w.normMkt, w.id);
      }
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      throw err;
    }
  }

  // Backfill legacy untagged (market = '') rows in trade_journal & filing_notes using holdings -> watchlist -> index inference
  const hasUntaggedJn = db.prepare("SELECT 1 FROM trade_journal WHERE market = '' LIMIT 1").get();
  const hasUntaggedFl = db.prepare("SELECT 1 FROM filing_notes WHERE market = '' LIMIT 1").get();
  if (hasUntaggedJn || hasUntaggedFl) {
    const US_EXCH_SET = new Set(['NASDAQ', 'NYSE', 'AMEX', 'ARCA', 'BATS', 'US', 'OTC', 'NMS', 'NYQ']);
    const holdLookup = db.prepare(
      `SELECT market, exch FROM holdings
       WHERE sub = ? AND UPPER(sym) IN (?, ?, ?, ?, ?)
       ORDER BY CASE WHEN UPPER(sym) = ? THEN 0 ELSE 1 END
       LIMIT 1`
    );
    const wlLookup = db.prepare('SELECT DISTINCT market FROM watchlist_items WHERE sub = ? AND UPPER(sym) IN (?, ?, ?, ?, ?)');
    const usIdxLookup = db.prepare('SELECT 1 FROM us_index_stocks WHERE UPPER(sym) = ? LIMIT 1');
    const inIdxLookup = db.prepare('SELECT 1 FROM index_stocks WHERE UPPER(sym) = ? LIMIT 1');
    const inferMkt = (sub, rawSym) => {
      const rawU = String(rawSym || '').trim().toUpperCase();
      if (/\.US$/i.test(rawU)) return 'US';
      if (/\.(?:IN|NS|BO)$/i.test(rawU)) return 'IN';
      let normSym = rawU;
      while (normSym.length > 3 && /\.(?:US|IN|NS|BO)$/i.test(normSym)) normSym = normSym.slice(0, -3);
      if (!normSym) return 'IN';
      const hRow = holdLookup.get(sub, normSym, `${normSym}.US`, `${normSym}.IN`, `${normSym}.NS`, `${normSym}.BO`, normSym);
      if (hRow) return (hRow.market === 'US' || US_EXCH_SET.has(String(hRow.exch || '').trim().toUpperCase())) ? 'US' : 'IN';
      const wRows = wlLookup.all(sub, normSym, `${normSym}.US`, `${normSym}.IN`, `${normSym}.NS`, `${normSym}.BO`);
      if (wRows.length === 1 && (wRows[0].market === 'US' || wRows[0].market === 'IN')) return wRows[0].market;
      return (usIdxLookup.get(normSym) && !inIdxLookup.get(normSym)) ? 'US' : 'IN';
    };
    db.exec('BEGIN IMMEDIATE');
    try {
      if (hasUntaggedJn) {
        const updJn = db.prepare('UPDATE trade_journal SET market = ? WHERE id = ?');
        for (const r of db.prepare("SELECT id, sub, sym FROM trade_journal WHERE market = ''").all()) {
          updJn.run(inferMkt(r.sub, r.sym), r.id);
        }
      }
      if (hasUntaggedFl) {
        const updFl = db.prepare('UPDATE filing_notes SET market = ? WHERE id = ?');
        for (const r of db.prepare("SELECT id, sub, sym FROM filing_notes WHERE market = ''").all()) {
          updFl.run(inferMkt(r.sub, r.sym), r.id);
        }
      }
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      throw err;
    }
  }

  // One-time startup migration when intraday strategy engine version upgrades (never during per-user GET requests)
  const curStratVer = db.prepare("SELECT value FROM meta WHERE key = 'intraday_strategy_version'").get();
  if (curStratVer?.value !== INTRADAY_STRATEGY_VERSION) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('DELETE FROM intraday_trade_book').run();
      db.prepare("DELETE FROM meta WHERE key LIKE 'intraday_tb_cleared:%'").run();
      db.prepare(
        "INSERT INTO meta (key, value) VALUES ('intraday_strategy_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      ).run(INTRADAY_STRATEGY_VERSION);
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      throw err;
    }
  }
}
