#!/usr/bin/env python3
"""Save or merge YouTube IPO video analyses into SQLite (data/meridian.db)."""
import argparse
import os
import re
import sys
from datetime import datetime, timezone

PROJ = os.path.dirname(os.path.abspath(__file__))
if PROJ not in sys.path:
    sys.path.insert(0, PROJ)
import db
from index_sync_common import load_json

VALID_VIDEO_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
VALID_VIDEO_TYPES = frozenset({"review", "comparison", "listing_strategy"})
VALID_VERDICT_CODES = frozenset({"APPLY_BOTH", "APPLY_LONG_TERM", "APPLY_LISTING", "WAIT_DAY3", "NEUTRAL", "AVOID"})
VALID_ANALYSIS_SOURCES = frozenset({"llm_transcript", "auto_transcript"})


def _opt_str(v, default=None, max_len=2000):
    if v is None or isinstance(v, (dict, list, bool)):
        return default
    s = re.sub(r"[\x00-\x1f\x7f]+", " ", str(v)).strip()
    return s[:max_len] if s else default


def _sanitize_str_list(raw_val, max_items=10, max_len=320):
    if not isinstance(raw_val, list):
        return []
    out = []
    for elem in raw_val:
        if not isinstance(elem, str):
            continue
        cleaned = re.sub(r"[\x00-\x1f\x7f]+", " ", elem).strip()
        if not cleaned:
            continue
        out.append(cleaned[:max_len])
        if len(out) >= max_items:
            break
    return out


def build_video_analysis_row(it, now_iso=None):
    if not isinstance(it, dict):
        return None
    ipo_id = _opt_str(it.get("ipoId") or it.get("ipo_id"), "", max_len=120)
    video_id = (_opt_str(it.get("videoId") or it.get("video_id"), "", max_len=20) or "").strip()
    if not ipo_id or not VALID_VIDEO_ID_RE.match(video_id):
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

    try:
        dur_raw = it.get("durationSec") if it.get("durationSec") is not None else it.get("duration_sec")
        duration_sec = max(0, min(86400, int(round(float(dur_raw))))) if dur_raw is not None and not isinstance(dur_raw, bool) else 0
    except (ValueError, TypeError):
        duration_sec = 0

    now = now_iso or datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    positives = _sanitize_str_list(it.get("keyPositives") if it.get("keyPositives") is not None else it.get("key_positives"))
    risks = _sanitize_str_list(it.get("keyRisks") if it.get("keyRisks") is not None else it.get("key_risks"))

    return (
        ipo_id,
        video_id,
        _opt_str(it.get("channelId") or it.get("channel_id"), "UCZ56bfzgD7hIYGZ2k5SEtbA", max_len=64),
        _opt_str(it.get("channelHandle") or it.get("channel_handle"), "@VibhorVarshney", max_len=64),
        _opt_str(it.get("channelName") or it.get("channel_name"), "Vibhor Varshney", max_len=80),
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
    conn.executemany(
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
             analyzed_at = excluded.analyzed_at""",
        rows,
    )
    return len(rows)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--file", required=True, help="Path to JSON file {items: [...], scanMeta?: {...}}")
    ap.add_argument("--db", default="", help="Optional path to meridian.db")
    args = ap.parse_args()

    try:
        payload = load_json(args.file, {}, missing_ok=False)
    except (FileNotFoundError, ValueError, OSError) as exc:
        raise SystemExit(f"Failed to read --file: {exc}") from exc

    if isinstance(payload, list):
        items = payload
        scan_meta = None
    elif isinstance(payload, dict):
        items = payload.get("items") if isinstance(payload.get("items"), list) else []
        scan_meta = payload.get("scanMeta") if isinstance(payload.get("scanMeta"), dict) else None
    else:
        items = []
        scan_meta = None

    now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    rows = [r for r in (build_video_analysis_row(it, now_iso) for it in items) if r is not None]

    conn = db.get_conn(args.db or None)
    try:
        with db.write_tx(conn):
            written = upsert_video_analyses(conn, rows)
            if scan_meta is not None:
                existing_raw = conn.execute("SELECT value FROM meta WHERE key = 'ipo_video_scan_json'").fetchone()
                cur = db.parse_json_safe(existing_raw["value"], {}) if existing_raw else {}
                if not isinstance(cur, dict):
                    cur = {}
                merged = {
                    **cur,
                    "channelId": _opt_str(scan_meta.get("channelId"), cur.get("channelId") or "UCZ56bfzgD7hIYGZ2k5SEtbA", 64),
                    "channelHandle": _opt_str(scan_meta.get("channelHandle"), cur.get("channelHandle") or "@VibhorVarshney", 64),
                    "channelName": _opt_str(scan_meta.get("channelName"), cur.get("channelName") or "Vibhor Varshney", 80),
                    "channelUrl": "https://www.youtube.com/@VibhorVarshney/videos",
                    "scheduleHhmm": "08:20",
                    "scheduleTz": "IST",
                    "lastScanAt": _opt_str(scan_meta.get("lastScanAt"), now_iso, 40),
                    "triggerSource": _opt_str(scan_meta.get("triggerSource"), cur.get("triggerSource") or "manual_analysis", 40),
                    "ok": True,
                    "error": None,
                }
                for int_k in ("videosChecked", "matchedIpos", "matchedVideos", "newVideosFound"):
                    if scan_meta.get(int_k) is not None:
                        try:
                            merged[int_k] = max(0, int(scan_meta[int_k]))
                        except (ValueError, TypeError):
                            pass
                if isinstance(scan_meta.get("unmatchedIndiaIpos"), list):
                    merged["unmatchedIndiaIpos"] = _sanitize_str_list(scan_meta["unmatchedIndiaIpos"], 40, 120)
                if isinstance(scan_meta.get("lastScheduledDay"), str) and re.match(r"^\d{4}-\d{2}-\d{2}$", scan_meta["lastScheduledDay"]):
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
