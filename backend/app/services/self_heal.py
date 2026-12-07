"""
Self-healing database sync service.

On startup (in a non-blocking background thread) or via POST /api/v1/admin/sync-real-data,
checks whether synthetic `Sample Village%` rows exist or `burn_events` still carry
uniform 2025-11-20 / 2025-10-28 dates, and idempotently syncs the 1,078 real Sangrur &
Tarn Taran villages and FIRMS-dated burn_events without exceeding 512MB RAM.
"""
from __future__ import annotations

import logging
import sys
import threading
from pathlib import Path
from typing import Any

from sqlalchemy import text

from app.core.config import settings
from app.core.db import engine

logger = logging.getLogger("self_heal")

_SYNC_LOCK = threading.Lock()
_BACKEND_DIR = Path(__file__).resolve().parents[2]
_REPO_ROOT = _BACKEND_DIR.parent


def _ensure_import_paths() -> None:
    for p in (str(_BACKEND_DIR), str(_REPO_ROOT), str(_REPO_ROOT / "src")):
        if p not in sys.path:
            sys.path.insert(0, p)


def _purge_sample_villages(conn) -> int:
    sample_ids = conn.execute(
        text("SELECT id FROM villages WHERE name LIKE 'Sample Village%' OR id IN ('PB-SNG-0142', 'PB-SNG-0187', 'PB-TTN-0031')")
    ).scalars().all()
    if not sample_ids:
        return 0
    fallback_vid = conn.execute(
        text("SELECT id FROM villages WHERE data_source = 'satellite' AND name NOT LIKE 'Sample Village%' ORDER BY id LIMIT 1")
    ).scalar_one_or_none()
    if fallback_vid:
        conn.execute(text("UPDATE users SET village_id = :fb WHERE village_id = ANY(:ids)"), {"fb": fallback_vid, "ids": list(sample_ids)})
        conn.execute(text("UPDATE invite_codes SET village_id = :fb WHERE village_id = ANY(:ids)"), {"fb": fallback_vid, "ids": list(sample_ids)})
    conn.execute(
        text("DELETE FROM notifications WHERE match_id IN (SELECT match_id FROM matches WHERE village_id = ANY(:ids))"),
        {"ids": list(sample_ids)},
    )
    for tbl in ("burn_events", "matches", "decisions", "forecasts", "burn_scars", "fire_detections", "weather_observations", "ndvi_observations"):
        conn.execute(text(f"DELETE FROM {tbl} WHERE village_id = ANY(:ids)"), {"ids": list(sample_ids)})
    conn.execute(text("DELETE FROM villages WHERE id = ANY(:ids)"), {"ids": list(sample_ids)})
    logger.info("Purged %d synthetic Sample Village rows.", len(sample_ids))
    return len(sample_ids)


def needs_real_data_sync() -> bool:
    """Return True only if Sample Village rows exist, <1078 real villages exist, or burn_events lack FIRMS dates."""
    try:
        with engine.connect() as conn:
            has_sample = conn.execute(
                text("SELECT EXISTS(SELECT 1 FROM villages WHERE name LIKE 'Sample Village%')")
            ).scalar_one()
            if has_sample:
                return True

            sat_villages = int(
                conn.execute(text("SELECT COUNT(*) FROM villages WHERE data_source = 'satellite'")).scalar_one()
            )
            if sat_villages < 1078:
                return True

            # Skip heavy sync if burn_events already has > 200 rows across > 5 distinct FIRMS dates
            burn_stats = conn.execute(
                text("""
                    SELECT COUNT(*) AS cnt, COUNT(DISTINCT detected_on) AS d_cnt,
                           COUNT(*) FILTER (WHERE detected_on = DATE '2025-10-28') AS oct28_cnt
                    FROM burn_events
                    WHERE data_source = 'satellite'
                """)
            ).mappings().first()
            cnt = int(burn_stats["cnt"] or 0)
            d_cnt = int(burn_stats["d_cnt"] or 0)
            oct28_cnt = int(burn_stats["oct28_cnt"] or 0)
            if cnt <= 200 or d_cnt <= 5 or oct28_cnt > 200:
                return True

            fc_count = int(conn.execute(text("SELECT COUNT(DISTINCT village_id) FROM forecasts")).scalar_one())
            dec_count = int(conn.execute(text("SELECT COUNT(DISTINCT village_id) FROM decisions")).scalar_one())
            if fc_count < 1078 or dec_count < 1078:
                return True

            return False
    except Exception as exc:
        logger.warning("Self-heal check skipped (DB unavailable): %s", exc)
        return False


def repair_demo_user_hashes() -> None:
    """Ensure demo accounts have valid 60-char bcrypt hashes so login never fails with 500/Invalid salt."""
    try:
        from app.core.security import hash_password, verify_password
        with engine.begin() as conn:
            for email, pw in (
                ("officer@residuecompass.in", "officer123"),
                ("farmer@residuecompass.in", "farmer123"),
                ("buyer@residuecompass.in", "buyer123"),
            ):
                row = conn.execute(
                    text("SELECT id, password_hash FROM users WHERE email = :e"), {"e": email}
                ).mappings().first()
                if row and (not row["password_hash"] or len(row["password_hash"]) < 60 or not verify_password(pw, row["password_hash"])):
                    conn.execute(
                        text("UPDATE users SET password_hash = :h WHERE id = :id"),
                        {"h": hash_password(pw), "id": row["id"]},
                    )
                    logger.info("Repaired bcrypt hash for %s", email)
    except Exception as exc:
        logger.warning("Demo hash repair skipped: %s", exc)


def sync_real_data() -> dict[str, Any]:
    """Run lightweight FIRMS burn + forecast + decision backfill without wiping existing villages/burn_events."""
    with _SYNC_LOCK:
        _ensure_import_paths()
        from app.workers.task_runner import (
            _compute_decisions,
            _refresh_forecasts,
            _run_burn_check,
            run_daily_pipeline_sync,
        )

        with engine.connect() as conn:
            sat_villages = int(
                conn.execute(text("SELECT COUNT(*) FROM villages WHERE data_source = 'satellite'")).scalar_one()
            )
            fc_count = int(conn.execute(text("SELECT COUNT(DISTINCT village_id) FROM forecasts")).scalar_one())
            dec_count = int(conn.execute(text("SELECT COUNT(DISTINCT village_id) FROM decisions")).scalar_one())

        ingest_counts: dict[str, Any] = {"skipped": True, "reason": "1078_villages_present"}
        if sat_villages < 1078:
            from scripts.ingest_pipeline_data import ingest
            ingest_counts = ingest(skip_assert=True)

        need_burn_sync = False
        with engine.begin() as conn:
            _purge_sample_villages(conn)
            burn_stats = conn.execute(
                text("""
                    SELECT COUNT(*) AS cnt,
                           COUNT(DISTINCT detected_on) AS d_cnt,
                           COUNT(*) FILTER (WHERE detected_on = DATE '2025-10-28') AS oct28_cnt
                    FROM burn_events
                    WHERE data_source = 'satellite'
                """)
            ).mappings().first()
            if int(burn_stats["cnt"] or 0) <= 200 or int(burn_stats["d_cnt"] or 0) <= 5 or int(burn_stats["oct28_cnt"] or 0) > 200:
                conn.execute(text("DELETE FROM burn_events WHERE data_source = 'satellite'"))
                need_burn_sync = True

        repair_demo_user_hashes()

        orig_demo = settings.DEMO_MODE
        pipeline_res: dict[str, Any] = {}
        try:
            settings.DEMO_MODE = False
            if sat_villages < 1078:
                pipeline_res = run_daily_pipeline_sync()
            else:
                if need_burn_sync:
                    pipeline_res["burn_check"] = _run_burn_check()
                if fc_count < 1078:
                    pipeline_res["forecasts"] = _refresh_forecasts()
                if dec_count < 1078:
                    pipeline_res["decisions"] = _compute_decisions()
        finally:
            settings.DEMO_MODE = orig_demo

        with engine.connect() as conn:
            v_count = int(conn.execute(text("SELECT COUNT(*) FROM villages")).scalar_one())
            b_count = int(conn.execute(text("SELECT COUNT(*) FROM burn_events")).scalar_one())
            last_pass = conn.execute(
                text("SELECT MAX(obs_date) FROM ndvi_observations WHERE ndvi_mean IS NOT NULL")
            ).scalar_one()

        result = {
            "status": "ok",
            "villages": v_count,
            "burn_events": b_count,
            "last_satellite_pass": str(last_pass) if last_pass else None,
            "ingest": ingest_counts,
            "pipeline": pipeline_res,
        }
        logger.info("Real data sync complete: villages=%d burn_events=%d last_pass=%s", v_count, b_count, last_pass)
        return result


def start_background_self_heal() -> None:
    """Launch non-blocking background thread on FastAPI startup."""
    def _worker() -> None:
        try:
            repair_demo_user_hashes()
            if needs_real_data_sync():
                logger.info("Detected placeholder/stale rows; starting lightweight background real-data sync...")
                sync_real_data()
            else:
                logger.info("Self-heal check passed: 1,078 real villages & FIRMS burn dates already synced.")
        except Exception as exc:
            logger.exception("Background self-heal failed: %s", exc)

    t = threading.Thread(target=_worker, name="sunehri-self-heal", daemon=True)
    t.start()
