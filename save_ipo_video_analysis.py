#!/usr/bin/env python3
"""Save or merge YouTube IPO video analyses into SQLite (data/meridian.db)."""
import argparse
import os
import re
import sys
from datetime import datetime

PROJ = os.path.dirname(os.path.abspath(__file__))
if PROJ not in sys.path:
    sys.path.insert(0, PROJ)
import db
from index_sync_common import clean_str, load_json, safe_float, sanitize_str_list

VALID_VIDEO_ID_RE = re.compile(r"[A-Za-z0-9_-]{11}")
VALID_VIDEO_TYPES = frozenset({"review", "comparison", "listing_strategy"})
VALID_VERDICT_CODES = frozenset({"APPLY_BOTH", "APPLY_LONG_TERM", "APPLY_LISTING", "WAIT_DAY3", "NEUTRAL", "AVOID"})
VALID_ANALYSIS_SOURCES = frozenset({"llm_transcript", "auto_transcript"})
MAX_VIDEO_ITEMS = 500


def _is_valid_iso_date(val):
    if not isinstance(val, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", val):
        return False
    try:
        datetime.strptime(val, "%Y-%m-%d")
        return True
    except ValueError:
        return False


def _opt_str(v, default=None, max_len=2000):
    return clean_str(v, default=default, max_len=max_len)


def _sanitize_str_list(raw_val, max_items=10, max_len=320):
    return sanitize_str_list(raw_val, max_items=max_items, max_len=max_len)


def _clamp_nonneg_int(v, max_val=10**9):
    n = safe_float(v)
    if n is None:
        return None
    if n <= 0:
        return 0
    return int(round(min(float(max_val), n)))


def build_video_analysis_row(it, now_iso=None):
    if not isinstance(it, dict):
        return None
    ipo_id = _opt_str(it.get("ipoId") or it.get("ipo_id"), "", max_len=120)
    video_id = (_opt_str(it.get("videoId") or it.get("video_id"), "", max_len=20) or "").strip()
    if not ipo_id or not VALID_VIDEO_ID_RE.fullmatch(video_id):
        return None

    video_type = (_opt_str(it.get("videoType") or it.get("video_type"), "review", max_len=32) or "review").lower()
    if video_type not in VALID_VIDEO_TYPES:
        video_type = "review"

    verdict_code = (_opt_str(it.get("verdictCode") or it.get("verdict_code"), "NEUTRAL", max_len=32) or "NEUTRAL").upper()
    if verdict_code not in VALID_VERDICT_CODES:
        verdict_code = "NEUTRAL"

    analysis_source = (_opt_str(it.get("analysisSource") or it.get("analysis_source"), "llm_transcript", max_len=32) or "llm_transcript").lower()
    if analysis_source not in VALID_ANALYSIS_SOURCES:
        analysis_source = "llm_transcript"

    dur_raw = it.get("durationSec") if it.get("durationSec") is not None else it.get("duration_sec")
    dur_val = _clamp_nonneg_int(dur_raw, max_val=86400)
    duration_sec = dur_val if dur_val is not None else 0

    now = now_iso or db.utc_now_iso()
    positives = _sanitize_str_list(it.get("keyPositives") if it.get("keyPositives") is not None else it.get("key_positives"))
    risks = _sanitize_str_list(it.get("keyRisks") if it.get("keyRisks") is not None else it.get("key_risks"))

    return (
        ipo_id,
        video_id,
        "UCZ56bfzgD7hIYGZ2k5SEtbA",
        "@VibhorVarshney",
        "Vibhor Varshney",
        _opt_str(it.get("videoTitle") or it.get("video_title"), f"IPO Review ({video_id})", max_len=260),
        f"https://www.youtube.com/watch?v={video_id}",
        video_type,
        _opt_str(it.get("publishedAt") or it.get("published_at"), None, max_len=40),
        duration_sec,
        verdict_code,
        _opt_str(it.get("verdictLabel") or it.get("verdict_label"), verdict_code, max_len=120),
        _opt_str(it.get("expectedListingGain") or it.get("expected_listing_gain"), None, max_len=80),
        _opt_str(it.get("expectedSubscription") or it.get("expected_subscription"), None, max_len=120),
        _opt_str(it.get("gmpMentioned") or it.get("gmp_mentioned"), None, max_len=100),
        _opt_str(it.get("summary"), "", max_len=2000),
        _opt_str(it.get("listingStrategy") or it.get("listing_strategy"), None, max_len=1800),
        db.safe_json_dumps(positives),
        db.safe_json_dumps(risks),
        analysis_source,
        _opt_str(it.get("analyzedAt") or it.get("analyzed_at"), now, max_len=40),
    )


def upsert_video_analyses(conn, rows):
    if not rows:
        return 0
    cur = conn.executemany(
        """INSERT INTO ipo_video_analyses (
             ipo_id, video_id, channel_id, channel_handle, channel_name,
             video_title, video_url, video_type, published_at, duration_sec,
             verdict_code, verdict_label, expected_listing_gain, expected_subscription,
             gmp_mentioned, summary, listing_strategy, key_positives_json, key_risks_json,
             analysis_source, analyzed_at
           ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(ipo_id, video_id) DO UPDATE SET
             channel_id = excluded.channel_id,
             channel_handle = excluded.channel_handle,
             channel_name = excluded.channel_name,
             video_title = excluded.video_title,
             video_url = excluded.video_url,
             video_type = excluded.video_type,
             published_at = COALESCE(excluded.published_at, ipo_video_analyses.published_at),
             duration_sec = CASE WHEN excluded.duration_sec > 0 THEN excluded.duration_sec ELSE ipo_video_analyses.duration_sec END,
             verdict_code = excluded.verdict_code,
             verdict_label = excluded.verdict_label,
             expected_listing_gain = excluded.expected_listing_gain,
             expected_subscription = excluded.expected_subscription,
             gmp_mentioned = excluded.gmp_mentioned,
             summary = excluded.summary,
             listing_strategy = excluded.listing_strategy,
             key_positives_json = excluded.key_positives_json,
             key_risks_json = excluded.key_risks_json,
             analysis_source = excluded.analysis_source,
             analyzed_at = excluded.analyzed_at
           WHERE excluded.analysis_source = 'llm_transcript'
              OR ipo_video_analyses.analysis_source != 'llm_transcript'""",
        rows,
    )
    return max(0, int(cur.rowcount)) if cur.rowcount is not None and cur.rowcount >= 0 else len(rows)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--file", required=True, help="Path to JSON file {items: [...], scanMeta?: {...}}")
    ap.add_argument("--allow-pairs-file", default="", help="Optional input batch JSON restricting allowed (ipoId, videoId) pairs")
    ap.add_argument("--allow-scan-meta", action="store_true", help="Explicitly allow updating scanMeta from --file")
    ap.add_argument("--db", default="", help="Optional path to meridian.db")
    args = ap.parse_args()

    try:
        payload = load_json(args.file, {}, missing_ok=False)
    except (FileNotFoundError, ValueError, OSError) as exc:
        raise SystemExit(f"Failed to read --file: {exc}") from exc

    allowed_pairs = None
    if args.allow_pairs_file:
        try:
            allow_payload = load_json(args.allow_pairs_file, {}, missing_ok=False)
            allow_items = allow_payload.get("items") if isinstance(allow_payload, dict) else (allow_payload if isinstance(allow_payload, list) else [])
            allowed_pairs = {
                (str(x.get("ipoId") or x.get("ipo_id") or "").strip(), str(x.get("videoId") or x.get("video_id") or "").strip())
                for x in (allow_items or [])
                if isinstance(x, dict)
            }
        except (FileNotFoundError, ValueError, OSError) as exc:
            raise SystemExit(f"Failed to read --allow-pairs-file: {exc}") from exc

    if isinstance(payload, list):
        items = payload[:MAX_VIDEO_ITEMS]
        scan_meta = None
    elif isinstance(payload, dict):
        raw_items = payload.get("items")
        items = raw_items[:MAX_VIDEO_ITEMS] if isinstance(raw_items, list) else []
        scan_meta = payload.get("scanMeta") if (args.allow_scan_meta and isinstance(payload.get("scanMeta"), dict)) else None
    else:
        items = []
        scan_meta = None

    now_iso = db.utc_now_iso()
    rows = [r for r in (build_video_analysis_row(it, now_iso) for it in items) if r is not None]
    if allowed_pairs is not None:
        rows = [r for r in rows if (r[0], r[1]) in allowed_pairs]

    conn = db.get_conn(args.db or None)
    try:
        valid_ipo_ids = {r["id"] for r in conn.execute("SELECT id FROM ipos").fetchall()}
        if valid_ipo_ids:
            rows = [r for r in rows if r[0] in valid_ipo_ids]
        with db.write_tx(conn):
            written = upsert_video_analyses(conn, rows)
            if scan_meta is not None:
                existing_raw = conn.execute("SELECT value FROM meta WHERE key = 'ipo_video_scan_json'").fetchone()
                cur = db._safe_json(existing_raw["value"], {}) if existing_raw else {}
                if not isinstance(cur, dict):
                    cur = {}
                merged = {
                    **cur,
                    "channelId": "UCZ56bfzgD7hIYGZ2k5SEtbA",
                    "channelHandle": "@VibhorVarshney",
                    "channelName": "Vibhor Varshney",
                    "channelUrl": "https://www.youtube.com/@VibhorVarshney/videos",
                    "scheduleHhmm": "08:20",
                    "scheduleTz": "IST",
                    "lastScanAt": _opt_str(scan_meta.get("lastScanAt"), now_iso, 40),
                    "triggerSource": _opt_str(scan_meta.get("triggerSource"), cur.get("triggerSource") or "manual_analysis", 40),
                    "ok": True,
                    "error": None,
                }
                for int_k in ("videosChecked", "matchedIpos", "matchedVideos", "newVideosFound"):
                    clamped = _clamp_nonneg_int(scan_meta.get(int_k))
                    if clamped is not None:
                        merged[int_k] = clamped
                if isinstance(scan_meta.get("unmatchedIndiaIpos"), list):
                    merged["unmatchedIndiaIpos"] = _sanitize_str_list(scan_meta["unmatchedIndiaIpos"], 40, 120)
                if _is_valid_iso_date(scan_meta.get("lastScheduledDay")):
                    merged["lastScheduledDay"] = scan_meta["lastScheduledDay"]
                conn.execute(
                    "INSERT INTO meta (key, value) VALUES ('ipo_video_scan_json', ?) "
                    "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    (db.safe_json_dumps(merged),),
                )
        total = conn.execute("SELECT COUNT(*) FROM ipo_video_analyses").fetchone()[0]
        print(db.safe_json_dumps({"ok": True, "written": written, "total": total, "analyzedAt": now_iso}))
    finally:
        conn.close()


if __name__ == "__main__":
    main()
