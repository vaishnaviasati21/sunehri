"""
Self-healing database sync service.

On startup (in a non-blocking background thread) or via POST /api/v1/admin/sync-real-data,
checks whether synthetic `Sample Village%` rows exist or `burn_events` still carry
uniform 2025-11-20 dates, and idempotently ingests the 1,078 real Sangrur & Tarn Taran
villages, Sentinel-2 NDVI, NASA FIRMS detections, and ML predictions.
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


def needs_real_data_sync() -> bool:
    """Return True if Sample Village rows exist, <1078 real villages exist, or burn_events lack FIRMS dates."""
    try:
        with engine.connect() as conn:
            has_sample = conn.execute(
                text("SELECT EXISTS(SELECT 1 FROM villages WHERE name LIKE 'Sample Village%')")
            ).scalar_one()
            if has_sample:
                return True

            sat_villages = conn.execute(
                text("SELECT COUNT(*) FROM villages WHERE data_source = 'satellite'")
            ).scalar_one()
            if int(sat_villages) < 1078:
                return True

            distinct_burn_dates = conn.execute(
                text("SELECT COUNT(DISTINCT detected_on) FROM burn_events WHERE data_source = 'satellite'")
            ).scalar_one()
            if int(distinct_burn_dates) <= 2:
                return True

            legacy_oct28 = conn.execute(
                text("SELECT COUNT(*) FROM burn_events WHERE detected_on = DATE '2025-10-28' AND data_source = 'satellite'")
            ).scalar_one()
            if int(legacy_oct28) > 200:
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
    """Run full ingestion + cleanup + ML forecast/burn pipeline sync idempotently."""
    with _SYNC_LOCK:
        _ensure_import_paths()
        from scripts.ingest_pipeline_data import ingest
        from app.workers.task_runner import run_daily_pipeline_sync

        ingest_counts = ingest(skip_assert=True)

        # Clear stale uniform burn_events (2025-11-20 / 2025-10-28) so per-village FIRMS dates regenerate cleanly
        with engine.begin() as conn:
            distinct_dates = int(
                conn.execute(
                    text("SELECT COUNT(DISTINCT detected_on) FROM burn_events WHERE data_source = 'satellite'")
                ).scalar_one()
            )
            legacy_oct28 = int(
                conn.execute(
                    text("SELECT COUNT(*) FROM burn_events WHERE detected_on = DATE '2025-10-28' AND data_source = 'satellite'")
                ).scalar_one()
            )
            if distinct_dates <= 2 or legacy_oct28 > 200:
                conn.execute(text("DELETE FROM burn_events WHERE data_source = 'satellite'"))

        repair_demo_user_hashes()

        orig_demo = settings.DEMO_MODE
        try:
            settings.DEMO_MODE = False
            pipeline_res = run_daily_pipeline_sync()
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
                logger.info("Detected placeholder/stale rows; starting background real-data sync...")
                sync_real_data()
            else:
                logger.info("Self-heal check passed: 1,078 real villages & FIRMS burn dates already synced.")
        except Exception as exc:
            logger.exception("Background self-heal failed: %s", exc)

    t = threading.Thread(target=_worker, name="sunehri-self-heal", daemon=True)
    t.start()
