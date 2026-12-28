#!/usr/bin/env python3
"""Shared SQLite helper for Meridian Python scripts (data/meridian.db)."""
from contextlib import contextmanager
import json
import math
import os
import re
import sqlite3
from datetime import datetime, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30))
US_EXCH = frozenset({"NASDAQ", "NYSE", "AMEX", "ARCA", "BATS", "US", "OTC", "NMS", "NYQ"})


def ist_now():
    return datetime.now(IST)


def utc_now_iso():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _safe_float(v, default=0.0):
    if v is None or isinstance(v, bool):
        return float(default)
    try:
        n = float(v)
        return n if math.isfinite(n) else float(default)
    except (TypeError, ValueError):
        return float(default)


def _safe_opt_float(v):
    if v is None or isinstance(v, bool):
        return None
    try:
        n = float(v)
        return n if math.isfinite(n) else None
    except (TypeError, ValueError):
        return None


def sanitize_for_json(obj):
    """Recursively replace non-finite floats (NaN/Inf) with None for strict RFC 8259 JSON serialization."""
    if obj is None or isinstance(obj, (bool, int, str)):
        return obj
    if isinstance(obj, float):
        return (0.0 if obj == 0 else obj) if math.isfinite(obj) else None
    if isinstance(obj, dict):
        return {str(k): sanitize_for_json(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [sanitize_for_json(v) for v in obj]
    return obj


def safe_json_dumps(obj, **kwargs):
    """Serialize obj to strict JSON with allow_nan=False so NaN/Infinity tokens can never enter SQLite or stdout."""
    kwargs["allow_nan"] = False
    return json.dumps(sanitize_for_json(obj), **kwargs)


def _safe_json(raw, default):
    if not raw:
        return default
    try:
        val = json.loads(raw)
        if isinstance(default, list):
            return val if isinstance(val, list) else default
        if isinstance(default, dict):
            return val if isinstance(val, dict) else default
        return val if val is not None else default
    except (TypeError, ValueError):
        return default

PROJ = os.path.dirname(os.path.abspath(__file__))
DEFAULT_DB = os.path.join(PROJ, "data", "meridian.db")

from db_schema import SCHEMA_SQL  # noqa: E402,F401


DB_MIGRATION_VERSION = 2


def _tighten_db_perms(path):
    for suf in ("", "-wal", "-shm"):
        p_sib = path + suf
        if os.path.exists(p_sib) and not os.path.islink(p_sib):
            try:
                os.chmod(p_sib, 0o600)
            except OSError:
                pass


def get_conn(db_path=None):
    path = os.path.abspath(db_path or os.environ.get("MERIDIAN_DB") or DEFAULT_DB)
    db_dir = os.path.dirname(path)
    os.makedirs(db_dir, mode=0o700, exist_ok=True)
    try:
        os.chmod(db_dir, 0o700)
    except OSError:
        pass
    for suf in ("", "-wal", "-shm"):
        p_sib = path + suf
        if os.path.islink(p_sib):
            raise RuntimeError(f"Refusing to open symlinked SQLite file: {p_sib}")
    if not os.path.exists(path):
        try:
            fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_RDWR, 0o600)
            os.close(fd)
        except FileExistsError:
            pass
    conn = sqlite3.connect(path, timeout=15.0)
    conn.row_factory = sqlite3.Row
    try:
        conn.executescript(SCHEMA_SQL)
        cur_ver = int(conn.execute("PRAGMA user_version").fetchone()[0] or 0)
        wl_cols = {r["name"] for r in conn.execute("PRAGMA table_info(watchlist_items)").fetchall()}
        if "market" not in wl_cols:
            with write_tx(conn):
                conn.execute(
                    """CREATE TABLE watchlist_items_new (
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
                    )"""
                )
                conn.execute(
                    """INSERT OR IGNORE INTO watchlist_items_new (sub, sym, market, exch, position, status, added_at, updated_at, data_json)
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
                    FROM watchlist_items"""
                )
                conn.execute("DROP TABLE watchlist_items")
                conn.execute("ALTER TABLE watchlist_items_new RENAME TO watchlist_items")
                conn.execute("CREATE INDEX IF NOT EXISTS idx_watchlist_sub_pos ON watchlist_items(sub, position ASC, added_at DESC)")
        ts_cols = {r["name"] for r in conn.execute("PRAGMA table_info(trailing_stops)").fetchall()}
        if "market" not in ts_cols:
            with write_tx(conn):
                conn.execute("ALTER TABLE trailing_stops ADD COLUMN market TEXT NOT NULL DEFAULT ''")
        ts_row = conn.execute("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'trailing_stops'").fetchone()
        if ts_row and ts_row["sql"] and not re.search(r"UNIQUE\s*\(\s*sub\s*,\s*sym\s*,\s*market\s*\)", ts_row["sql"], re.I):
            with write_tx(conn):
                has_orphan_ts = conn.execute(
                    "SELECT 1 FROM trailing_stops WHERE sub NOT IN (SELECT sub FROM users) LIMIT 1"
                ).fetchone() is not None
                sub_col_def = "sub TEXT NOT NULL," if has_orphan_ts else "sub TEXT NOT NULL REFERENCES users(sub) ON DELETE CASCADE,"
                conn.execute(
                    f"""CREATE TABLE trailing_stops_new (
                      id TEXT PRIMARY KEY,
                      {sub_col_def}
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
                    )"""
                )
                conn.execute(
                    """INSERT OR IGNORE INTO trailing_stops_new (id, sub, sym, market, mode, param, peak_price, peak_date, active, triggered_at, note, updated_at, created_at)
                    SELECT id, sub, sym, COALESCE(market, ''), mode, param, peak_price, peak_date, active, triggered_at, note, updated_at, created_at
                    FROM trailing_stops"""
                )
                conn.execute("DROP TABLE trailing_stops")
                conn.execute("ALTER TABLE trailing_stops_new RENAME TO trailing_stops")
                conn.execute("CREATE INDEX IF NOT EXISTS idx_trailing_stops_sub ON trailing_stops(sub)")
        if conn.execute(
            """SELECT 1 FROM trailing_stops
               WHERE TRIM(sym) != '' AND (
                 market = ''
                 OR sym != UPPER(sym)
                 OR (LENGTH(sym) > 3 AND (UPPER(sym) LIKE '%.US' OR UPPER(sym) LIKE '%.IN' OR UPPER(sym) LIKE '%.NS' OR UPPER(sym) LIKE '%.BO'))
               ) LIMIT 1"""
        ).fetchone():
            with write_tx(conn):
                all_ts = conn.execute("SELECT rowid, id, sub, sym, market, updated_at, created_at FROM trailing_stops").fetchall()
                groups = {}
                for r in all_ts:
                    raw_u = str(r["sym"] or "").strip().upper()
                    if not raw_u:
                        continue
                    has_us = raw_u.endswith(".US")
                    has_in = raw_u.endswith((".IN", ".NS", ".BO"))
                    norm_sym = raw_u
                    while len(norm_sym) > 3 and norm_sym.endswith((".US", ".IN", ".NS", ".BO")):
                        norm_sym = norm_sym[:-3]
                    cur_mkt = str(r["market"] or "").strip().upper()
                    if has_us:
                        norm_mkt = "US"
                    elif has_in:
                        norm_mkt = "IN"
                    elif cur_mkt in ("US", "IN"):
                        norm_mkt = cur_mkt
                    else:
                        h_row = conn.execute(
                            """SELECT market, exch FROM holdings
                               WHERE sub = ? AND UPPER(sym) IN (?, ?, ?, ?, ?)
                               ORDER BY CASE WHEN UPPER(sym) = ? THEN 0 ELSE 1 END
                               LIMIT 1""",
                            (r["sub"], norm_sym, f"{norm_sym}.US", f"{norm_sym}.IN", f"{norm_sym}.NS", f"{norm_sym}.BO", norm_sym),
                        ).fetchone()
                        if h_row:
                            norm_mkt = "US" if (h_row["market"] == "US" or str(h_row["exch"] or "").strip().upper() in US_EXCH) else "IN"
                        else:
                            w_rows = conn.execute(
                                "SELECT DISTINCT market FROM watchlist_items WHERE sub = ? AND UPPER(sym) IN (?, ?, ?, ?, ?)",
                                (r["sub"], norm_sym, f"{norm_sym}.US", f"{norm_sym}.IN", f"{norm_sym}.NS", f"{norm_sym}.BO"),
                            ).fetchall()
                            if len(w_rows) == 1 and w_rows[0]["market"] in ("US", "IN"):
                                norm_mkt = w_rows[0]["market"]
                            else:
                                in_us_idx = conn.execute("SELECT 1 FROM us_index_stocks WHERE UPPER(sym) = ? LIMIT 1", (norm_sym,)).fetchone()
                                in_in_idx = conn.execute("SELECT 1 FROM index_stocks WHERE UPPER(sym) = ? LIMIT 1", (norm_sym,)).fetchone()
                                norm_mkt = "US" if (in_us_idx and not in_in_idx) else "IN"
                    key = (r["sub"], norm_mkt, norm_sym)
                    groups.setdefault(key, []).append({
                        "rowid": r["rowid"],
                        "id": r["id"],
                        "sym": r["sym"],
                        "market": r["market"],
                        "updated_at": str(r["updated_at"] or ""),
                        "created_at": str(r["created_at"] or ""),
                        "norm_sym": norm_sym,
                        "norm_mkt": norm_mkt,
                        "canonical": 1 if (r["sym"] == norm_sym and r["market"] == norm_mkt) else 0,
                    })
                to_update = []
                for rows in groups.values():
                    rows.sort(
                        key=lambda x: (x["updated_at"], x["canonical"], x["created_at"], int(x["rowid"] or 0)),
                        reverse=True,
                    )
                    winner, losers = rows[0], rows[1:]
                    for loser in losers:
                        conn.execute("DELETE FROM trailing_stops WHERE id = ?", (loser["id"],))
                    if winner["sym"] != winner["norm_sym"] or winner["market"] != winner["norm_mkt"]:
                        to_update.append(winner)
                for w in to_update:
                    conn.execute("UPDATE trailing_stops SET sym = ?, market = ? WHERE id = ?", (w["norm_sym"], w["norm_mkt"], w["id"]))
        uc_cols = {r["name"] for r in conn.execute("PRAGMA table_info(user_charts)").fetchall()}
        if "market" not in uc_cols:
            with write_tx(conn):
                conn.execute("ALTER TABLE user_charts ADD COLUMN market TEXT NOT NULL DEFAULT ''")
        if conn.execute(
            """SELECT 1 FROM user_charts uc
               WHERE uc.market = '' AND (
                 UPPER(uc.sym) LIKE '%.US' OR UPPER(uc.sym) LIKE '%.IN'
                 OR EXISTS (
                   SELECT 1 FROM holdings h
                   WHERE h.sub = uc.sub AND UPPER(h.sym) = UPPER(uc.sym)
                     AND NOT EXISTS (
                       SELECT 1 FROM user_charts u2
                       WHERE u2.sub = uc.sub
                         AND UPPER(u2.sym) = UPPER(uc.sym) || '.' || (
                           CASE WHEN h.market = 'US' OR UPPER(COALESCE(h.exch, '')) IN ('NASDAQ','NYSE','AMEX','ARCA','BATS','US','OTC','NMS','NYQ') THEN 'US' ELSE 'IN' END
                         )
                     )
                 )
                 OR (
                   (SELECT COUNT(DISTINCT w.market) FROM watchlist_items w WHERE w.sub = uc.sub AND UPPER(w.sym) = UPPER(uc.sym)) = 1
                   AND NOT EXISTS (
                     SELECT 1 FROM user_charts u2
                     WHERE u2.sub = uc.sub
                       AND UPPER(u2.sym) = UPPER(uc.sym) || '.' || (
                         SELECT w2.market FROM watchlist_items w2
                         WHERE w2.sub = uc.sub AND UPPER(w2.sym) = UPPER(uc.sym)
                         LIMIT 1
                       )
                   )
                 )
               )
               LIMIT 1"""
        ).fetchone():
            with write_tx(conn):
                conn.execute("UPDATE user_charts SET market = 'US' WHERE market = '' AND UPPER(sym) LIKE '%.US'")
                conn.execute("UPDATE user_charts SET market = 'IN' WHERE market = '' AND UPPER(sym) LIKE '%.IN'")
                conn.execute(
                    """UPDATE user_charts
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
                       WHERE market = ''"""
                )
        if cur_ver < DB_MIGRATION_VERSION:
            with write_tx(conn):
                conn.execute(f"PRAGMA user_version = {DB_MIGRATION_VERSION}")
    except Exception:
        conn.close()
        _tighten_db_perms(path)
        raise
    _tighten_db_perms(path)
    return conn


@contextmanager
def write_tx(conn):
    """Run a SQLite write transaction under BEGIN IMMEDIATE (or SAVEPOINT when nested)."""
    if conn.in_transaction:
        conn.execute("SAVEPOINT meridian_nested_tx")
        try:
            yield conn
        except BaseException:
            try:
                conn.execute("ROLLBACK TO SAVEPOINT meridian_nested_tx")
                conn.execute("RELEASE SAVEPOINT meridian_nested_tx")
            except sqlite3.Error:
                pass
            raise
        else:
            conn.execute("RELEASE SAVEPOINT meridian_nested_tx")
        return
    conn.execute("BEGIN IMMEDIATE")
    try:
        yield conn
    except BaseException:
        try:
            if conn.in_transaction:
                conn.rollback()
        except sqlite3.Error:
            pass
        raise
    else:
        conn.commit()


def load_admin_emails():
    """Return lowercase ADMIN_EMAILS set from os.environ, falling back to project .env only when unset."""
    if "ADMIN_EMAILS" in os.environ:
        raw_emails = os.environ.get("ADMIN_EMAILS") or ""
    else:
        raw_emails = ""
        env_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env")
        if os.path.isfile(env_path):
            try:
                with open(env_path, "r", encoding="utf-8") as fh:
                    for line in fh:
                        ln = line.strip()
                        if not ln or ln.startswith("#") or "=" not in ln:
                            continue
                        k, v = ln.split("=", 1)
                        key_clean = re.sub(r"^export\s+", "", k.strip()).strip()
                        if key_clean == "ADMIN_EMAILS":
                            val_clean = v.strip()
                            if val_clean and val_clean[0] in ('"', "'"):
                                q = val_clean[0]
                                end_q = val_clean.find(q, 1)
                                raw_emails = val_clean[1:end_q] if end_q > 0 else val_clean[1:]
                            else:
                                raw_emails = val_clean.split("#", 1)[0].strip()
                            break
            except OSError:
                pass
    return {e.strip().lower() for e in raw_emails.split(",") if e.strip()}


def is_admin_sub(conn, sub):
    """Return True only for authoritative admin accounts; non-admin users never write shared index/cache tables."""
    s = str(sub or "").strip()
    if not s:
        return False
    if s == "admin_local":
        return True
    admin_emails = load_admin_emails()
    if not admin_emails:
        return False
    row = conn.execute("SELECT email FROM users WHERE sub = ?", (s,)).fetchone()
    email = str((row["email"] if row else "") or "").strip().lower()
    return bool(email and email in admin_emails)


def reconcile_user_charts(conn, sub):
    """Promote/clean user_charts keys for sub so colliding .IN/.US charts never leave zombies or cross-market orphans."""
    h_rows = conn.execute("SELECT sym, market, exch FROM holdings WHERE sub = ?", (sub,)).fetchall()
    w_rows = conn.execute("SELECT sym, market, exch FROM watchlist_items WHERE sub = ?", (sub,)).fetchall()
    held_in = set()
    held_us = set()
    held_bare_us = set()
    for h in h_rows:
        sym = str(h["sym"] or "").upper().strip()
        if not sym:
            continue
        is_us = True if sym.endswith(".US") else (
            False if sym.endswith((".IN", ".NS", ".BO")) else (h["market"] == "US" or str(h["exch"] or "").upper().strip() in US_EXCH)
        )
        bare_h = sym[:-3] if sym.endswith((".US", ".IN", ".NS", ".BO")) else sym
        if not bare_h:
            continue
        if is_us:
            held_us.add(bare_h)
            if sym == bare_h:
                held_bare_us.add(bare_h)
        else:
            held_in.add(bare_h)
    wl_in = set()
    wl_us = set()
    for w in w_rows:
        sym = str(w["sym"] or "").upper().strip()
        if not sym:
            continue
        is_us = True if sym.endswith(".US") else (
            False if sym.endswith((".IN", ".NS", ".BO")) else (w["market"] == "US" or str(w["exch"] or "").upper().strip() in US_EXCH)
        )
        bare_w = sym[:-3] if sym.endswith((".US", ".IN", ".NS", ".BO")) else sym
        if not bare_w:
            continue
        if is_us:
            wl_us.add(bare_w)
        else:
            wl_in.add(bare_w)

    c_rows = conn.execute("SELECT sym, market, series_json FROM user_charts WHERE sub = ?", (sub,)).fetchall()
    by_bare = {}
    for r in c_rows:
        sym = str(r["sym"] or "").upper()
        if sym.endswith(".US"):
            bare, slot = sym[:-3], "us"
        elif sym.endswith(".IN"):
            bare, slot = sym[:-3], "in"
        else:
            bare, slot = sym, "bare"
        if not bare:
            continue
        by_bare.setdefault(bare, {})[slot] = r

    for bare, b in by_bare.items():
        has_in = (bare in held_in) or (bare in wl_in)
        has_us = (bare in held_us) or (bare in wl_us)
        if not has_in and not has_us:
            for slot in ("bare", "in", "us"):
                if slot in b:
                    conn.execute("DELETE FROM user_charts WHERE sub = ? AND sym = ?", (sub, b[slot]["sym"]))
        elif has_in and not has_us:
            if "us" in b:
                conn.execute("DELETE FROM user_charts WHERE sub = ? AND sym = ?", (sub, b["us"]["sym"]))
            if "in" in b:
                conn.execute(
                    """INSERT INTO user_charts (sub, sym, market, series_json) VALUES (?, ?, 'IN', ?)
                       ON CONFLICT(sub, sym) DO UPDATE SET market = 'IN', series_json = excluded.series_json""",
                    (sub, bare, b["in"]["series_json"]),
                )
                conn.execute("DELETE FROM user_charts WHERE sub = ? AND sym = ?", (sub, b["in"]["sym"]))
            elif "bare" in b and b["bare"]["market"] == "US":
                conn.execute("DELETE FROM user_charts WHERE sub = ? AND sym = ?", (sub, b["bare"]["sym"]))
        elif has_us and not has_in:
            if "in" in b:
                conn.execute("DELETE FROM user_charts WHERE sub = ? AND sym = ?", (sub, b["in"]["sym"]))
            if "us" in b:
                conn.execute(
                    """INSERT INTO user_charts (sub, sym, market, series_json) VALUES (?, ?, 'US', ?)
                       ON CONFLICT(sub, sym) DO UPDATE SET market = 'US', series_json = excluded.series_json""",
                    (sub, bare, b["us"]["series_json"]),
                )
                conn.execute("DELETE FROM user_charts WHERE sub = ? AND sym = ?", (sub, b["us"]["sym"]))
            elif "bare" in b and b["bare"]["market"] == "IN":
                conn.execute("DELETE FROM user_charts WHERE sub = ? AND sym = ?", (sub, b["bare"]["sym"]))
        else:
            # Both IN and US exist: relocate bare charts to match active holding owner & eliminate duplicate tagged shadows
            if bare in held_in:
                bare_occupied_by_in = "bare" in b and b["bare"]["market"] == "IN"
                if "bare" in b and (b["bare"]["market"] == "US" or (not b["bare"]["market"] and "in" in b and "us" not in b)):
                    if "us" not in b:
                        conn.execute(
                            """INSERT INTO user_charts (sub, sym, market, series_json) VALUES (?, ?, 'US', ?)
                               ON CONFLICT(sub, sym) DO UPDATE SET market = 'US', series_json = excluded.series_json""",
                            (sub, f"{bare}.US", b["bare"]["series_json"]),
                        )
                    conn.execute("DELETE FROM user_charts WHERE sub = ? AND sym = ?", (sub, b["bare"]["sym"]))
                    bare_occupied_by_in = False
                if "in" in b:
                    if not bare_occupied_by_in:
                        conn.execute(
                            """INSERT INTO user_charts (sub, sym, market, series_json) VALUES (?, ?, 'IN', ?)
                               ON CONFLICT(sub, sym) DO UPDATE SET market = 'IN', series_json = excluded.series_json""",
                            (sub, bare, b["in"]["series_json"]),
                        )
                        bare_occupied_by_in = True
                    conn.execute("DELETE FROM user_charts WHERE sub = ? AND sym = ?", (sub, b["in"]["sym"]))
                if "bare" in b and not b["bare"]["market"] and "us" in b and "in" not in b:
                    conn.execute("UPDATE user_charts SET market = 'IN' WHERE sub = ? AND sym = ?", (sub, b["bare"]["sym"]))
            elif bare in held_bare_us or bare in held_us:
                promote_to_bare = bare in held_bare_us
                bare_occupied_by_us = "bare" in b and b["bare"]["market"] == "US"
                if "bare" in b and (b["bare"]["market"] == "IN" or (not b["bare"]["market"] and "us" in b and "in" not in b)):
                    if "in" not in b:
                        conn.execute(
                            """INSERT INTO user_charts (sub, sym, market, series_json) VALUES (?, ?, 'IN', ?)
                               ON CONFLICT(sub, sym) DO UPDATE SET market = 'IN', series_json = excluded.series_json""",
                            (sub, f"{bare}.IN", b["bare"]["series_json"]),
                        )
                    conn.execute("DELETE FROM user_charts WHERE sub = ? AND sym = ?", (sub, b["bare"]["sym"]))
                    bare_occupied_by_us = False
                if promote_to_bare and "us" in b:
                    if not bare_occupied_by_us:
                        conn.execute(
                            """INSERT INTO user_charts (sub, sym, market, series_json) VALUES (?, ?, 'US', ?)
                               ON CONFLICT(sub, sym) DO UPDATE SET market = 'US', series_json = excluded.series_json""",
                            (sub, bare, b["us"]["series_json"]),
                        )
                        bare_occupied_by_us = True
                    conn.execute("DELETE FROM user_charts WHERE sub = ? AND sym = ?", (sub, b["us"]["sym"]))
                elif (not promote_to_bare) and "us" in b and "bare" in b and (b["bare"]["market"] == "US" or (not b["bare"]["market"] and "in" in b)):
                    conn.execute("DELETE FROM user_charts WHERE sub = ? AND sym = ?", (sub, b["bare"]["sym"]))
                if promote_to_bare and "bare" in b and not b["bare"]["market"] and "in" in b and "us" not in b:
                    conn.execute("UPDATE user_charts SET market = 'US' WHERE sub = ? AND sym = ?", (sub, b["bare"]["sym"]))
            else:
                if "bare" in b and (
                    ("in" in b and b["bare"]["market"] == "IN")
                    or ("us" in b and b["bare"]["market"] == "US")
                    or ("in" in b and "us" in b and not b["bare"]["market"])
                ):
                    conn.execute("DELETE FROM user_charts WHERE sub = ? AND sym = ?", (sub, b["bare"]["sym"]))


def ensure_user(conn, sub, profile=None):
    row = conn.execute("SELECT sub FROM users WHERE sub = ?", (sub,)).fetchone()
    if not row:
        p = profile or {}
        conn.execute(
            """INSERT INTO users (sub, provider, email, name, picture, created_at, last_login_at, prices_status_json)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                sub,
                p.get("provider") or "google",
                p.get("email") or "",
                p.get("name") or sub,
                p.get("picture") or "",
                p.get("createdAt") or "",
                p.get("lastLoginAt") or "",
                safe_json_dumps(p.get("pricesStatus")) if p.get("pricesStatus") else None,
            ),
        )
    elif profile:
        conn.execute(
            """UPDATE users SET
                 provider = COALESCE(NULLIF(?, ''), provider),
                 email = COALESCE(NULLIF(?, ''), email),
                 name = COALESCE(NULLIF(?, ''), name),
                 picture = COALESCE(NULLIF(?, ''), picture),
                 last_login_at = COALESCE(NULLIF(?, ''), last_login_at)
               WHERE sub = ?""",
            (
                profile.get("provider") or "",
                profile.get("email") or "",
                profile.get("name") or "",
                profile.get("picture") or "",
                profile.get("lastLoginAt") or "",
                sub,
            ),
        )


def holding_to_row(sub, h):
    sym_u = str(h.get("sym") or "").strip().upper()
    exch = str(h.get("exch") or "NSE").strip().upper()
    raw_mkt = str(h.get("market") or "").strip().upper()
    if sym_u.endswith(".US"):
        market = "US"
    elif sym_u.endswith((".IN", ".NS", ".BO")):
        market = "IN"
    elif raw_mkt == "US" or exch in US_EXCH:
        market = "US"
    elif raw_mkt == "IN":
        market = "IN"
    else:
        market = "IN"
    tok_f = _safe_float(h.get("token"), 0)
    tok_i = int(tok_f) if (0 <= tok_f <= (2**63 - 1)) else 0
    return (
        sub,
        h["sym"],
        market,
        exch,
        h.get("currency") or ("USD" if market == "US" else "INR"),
        tok_i,
        h.get("isin") or "",
        h.get("name") or h["sym"],
        h.get("sector") or "Other",
        h.get("tier") or "B",
        1 if h.get("isPsu") else 0,
        1 if h.get("isLoser") else 0,
        1 if h.get("isStub") else 0,
        _safe_float(h.get("qty")),
        _safe_float(h.get("avg")),
        _safe_float(h.get("ltp")),
        _safe_float(h.get("close")),
        _safe_opt_float(h.get("avgUsd")),
        _safe_opt_float(h.get("ltpUsd")),
        _safe_float(h.get("inv")),
        _safe_float(h.get("cur")),
        _safe_float(h.get("pnl")),
        _safe_float(h.get("pnlPct")),
        _safe_float(h.get("dayChg")),
        _safe_float(h.get("dayPct")),
        _safe_float(h.get("wt")),
        safe_json_dumps(h.get("brokers") or []),
        _safe_opt_float(h.get("fundScore")),
        _safe_opt_float(h.get("techScore")),
        _safe_opt_float(h.get("score")),
        h.get("signal") or "Hold",
        h.get("signalReason") or "",
        safe_json_dumps(h.get("scoreBreakdown") or {}),
        safe_json_dumps(h.get("fundamentals") or {}),
        safe_json_dumps(h.get("tech") or {}),
    )


def row_to_holding(r):
    qty = _safe_float(r["qty"])
    return {
        "sym": r["sym"],
        "market": r["market"],
        "exch": r["exch"],
        "currency": r["currency"],
        "token": r["token"],
        "isin": r["isin"],
        "name": r["name"],
        "sector": r["sector"],
        "tier": r["tier"],
        "isPsu": bool(r["is_psu"]),
        "isLoser": bool(r["is_loser"]),
        "isStub": bool(r["is_stub"]),
        "qty": int(qty) if qty.is_integer() else qty,
        "avg": r["avg"],
        "ltp": r["ltp"],
        "close": r["close"],
        "avgUsd": r["avg_usd"],
        "ltpUsd": r["ltp_usd"],
        "inv": r["inv"],
        "cur": r["cur"],
        "pnl": r["pnl"],
        "pnlPct": r["pnl_pct"],
        "dayChg": r["day_chg"],
        "dayPct": r["day_pct"],
        "wt": r["wt"],
        "brokers": _safe_json(r["brokers_json"], []),
        "fundScore": r["fund_score"],
        "techScore": r["tech_score"],
        "score": r["score"],
        "signal": r["signal"],
        "signalReason": r["signal_reason"],
        "scoreBreakdown": _safe_json(r["score_breakdown_json"], {}),
        "fundamentals": _safe_json(r["fundamentals_json"], {}),
        "tech": _safe_json(r["tech_json"], {}),
    }


def save_portfolio(conn, sub, port):
    ensure_user(conn, sub)
    conn.execute(
        """INSERT INTO user_portfolios (sub, as_of, cash, prices_updated_at, summary_json, sectors_json)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(sub) DO UPDATE SET
             as_of = excluded.as_of,
             cash = excluded.cash,
             prices_updated_at = COALESCE(excluded.prices_updated_at, user_portfolios.prices_updated_at),
             summary_json = excluded.summary_json,
             sectors_json = excluded.sectors_json""",
        (
            sub,
            port.get("asOf") or "",
            _safe_float(port.get("cash")),
            port.get("pricesUpdatedAt"),
            safe_json_dumps(port.get("summary") or {}),
            safe_json_dumps(port.get("sectors") or []),
        ),
    )
    conn.execute("DELETE FROM holdings WHERE sub = ?", (sub,))
    rows = [holding_to_row(sub, h) for h in port.get("holdings") or []]
    if rows:
        conn.executemany(
            """INSERT INTO holdings (
                 sub, sym, market, exch, currency, token, isin, name, sector, tier,
                 is_psu, is_loser, is_stub, qty, avg, ltp, close, avg_usd, ltp_usd,
                 inv, cur, pnl, pnl_pct, day_chg, day_pct, wt, brokers_json,
                 fund_score, tech_score, score, signal, signal_reason,
                 score_breakdown_json, fundamentals_json, tech_json
               ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            rows,
        )


def load_portfolio(conn, sub):
    pr = conn.execute("SELECT * FROM user_portfolios WHERE sub = ?", (sub,)).fetchone()
    if not pr:
        return None
    hrows = conn.execute("SELECT * FROM holdings WHERE sub = ? ORDER BY sym", (sub,)).fetchall()
    return {
        "asOf": pr["as_of"],
        "cash": pr["cash"],
        "pricesUpdatedAt": pr["prices_updated_at"],
        "summary": _safe_json(pr["summary_json"], {}),
        "sectors": _safe_json(pr["sectors_json"], []),
        "holdings": [row_to_holding(r) for r in hrows],
    }


def get_saved_usd_inr(conn, fallback=86.0):
    """Return latest daily USD/INR rate persisted in meta table, or fallback."""
    try:
        row = conn.execute("SELECT value FROM meta WHERE key = 'fx_usd_inr_json'").fetchone()
        data = _safe_json(row["value"], {}) if (row and row["value"]) else {}
        rate = _safe_opt_float(data.get("rate")) if isinstance(data, dict) else None
        if rate is not None and 40.0 <= rate <= 200.0:
            return rate
    except Exception:
        pass
    return float(fallback)


def load_instrument_index(conn):
    import re
    by_sym = {}
    by_name = {}
    for r in conn.execute("SELECT sym, name, exch, token FROM instruments"):
        sym, name, exch, token = r["sym"], r["name"], r["exch"], r["token"]
        rec = {"sym": sym, "name": name, "exch": exch, "token": token}
        if sym not in by_sym or (exch == "NSE" and by_sym[sym]["exch"] != "NSE"):
            by_sym[sym] = rec
        nn = re.sub(r"[^a-z0-9]+", "", (name or "").lower())
        if nn and (nn not in by_name or (exch == "NSE" and by_name[nn]["exch"] != "NSE")):
            by_name[nn] = rec
    return by_sym, by_name
