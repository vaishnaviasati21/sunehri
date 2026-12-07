"""
Idempotent, batched, transactional ingestion of Sunehri Part 2 satellite & weather
pipeline outputs into PostgreSQL/PostGIS.

Usage:
    python scripts/ingest_pipeline_data.py [--dry-run] [--skip-assert]
"""
from __future__ import annotations

import argparse
import csv
import json
import logging
import sys
from datetime import date, datetime, timezone
from pathlib import Path

_BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))

from sqlalchemy import text

from app.core.db import engine

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("ingest_pipeline")

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUTPUT_DIR = REPO_ROOT / "data_pipeline" / "output"
BATCH_SIZE = 5000


def _opt_float(val: str | None) -> float | None:
    if val is None:
        return None
    s = str(val).strip()
    if s in ("", "None", "null", "NA", "nan", "NaN"):
        return None
    return float(s)


def _parse_period_end(period_str: str) -> date:
    # e.g. "2025-11-01 to 2025-11-20"
    if " to " in period_str:
        return date.fromisoformat(period_str.split(" to ")[-1].strip())
    return date.fromisoformat(period_str.strip())


def _load_geojson_and_summary(output_dir: Path) -> tuple[list[dict], dict[str, dict]]:
    geo_path = output_dir / "villages.geojson"
    summary_path = output_dir / "village_master_summary.csv"
    if not geo_path.exists():
        raise FileNotFoundError(f"Missing villages GeoJSON: {geo_path}")

    summary_by_vid: dict[str, dict] = {}
    if summary_path.exists():
        with summary_path.open("r", encoding="utf-8") as f:
            for row in csv.DictReader(f):
                summary_by_vid[row["village_id"]] = row

    with geo_path.open("r", encoding="utf-8") as f:
        geo = json.load(f)

    features = geo.get("features", [])
    return features, summary_by_vid


def _load_ndvi(output_dir: Path) -> tuple[list[dict], int]:
    path = output_dir / "ndvi_observations.csv"
    if not path.exists():
        raise FileNotFoundError(f"Missing NDVI CSV: {path}")
    rows: list[dict] = []
    non_null = 0
    with path.open("r", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            ndvi_mean = _opt_float(r.get("ndvi_mean"))
            if ndvi_mean is not None:
                non_null += 1
            rows.append({
                "village_id": r["village_id"],
                "obs_date": date.fromisoformat(r["period_start"]),
                "ndvi_mean": ndvi_mean,
                "ndvi_median": _opt_float(r.get("ndvi_median")),
                "quality_flag": r.get("quality_flag") or None,
            })
    return rows, non_null


def _load_weather(output_dir: Path) -> list[dict]:
    path = output_dir / "weather_observations.csv"
    if not path.exists():
        raise FileNotFoundError(f"Missing weather CSV: {path}")
    rows: list[dict] = []
    with path.open("r", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            rows.append({
                "village_id": r["village_id"],
                "obs_date": date.fromisoformat(r["obs_date"]),
                "rain_mm": _opt_float(r.get("rain_mm")),
                "temp_max_c": _opt_float(r.get("temp_max_c")),
                "temp_min_c": _opt_float(r.get("temp_min_c")),
                "source": r.get("source") or "ECMWF_ERA5_LAND",
            })
    return rows


def _load_firms(output_dir: Path) -> list[dict]:
    path = output_dir / "firms_fire_observations.csv"
    if not path.exists():
        raise FileNotFoundError(f"Missing FIRMS CSV: {path}")
    rows: list[dict] = []
    with path.open("r", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            d = date.fromisoformat(r["acq_date"])
            acq_dt = datetime(d.year, d.month, d.day, tzinfo=timezone.utc)
            rows.append({
                "detection_id": r["detection_id"],
                "village_id": r.get("village_id") or None,
                "lat": float(r["latitude"]),
                "lon": float(r["longitude"]),
                "acq_datetime": acq_dt,
                "brightness": _opt_float(r.get("brightness_kelvin")),
                "frp": _opt_float(r.get("frp_mw")),
                "sat_confidence": r.get("confidence_tier") or None,
            })
    return rows


def _load_burn_scars(
    output_dir: Path,
    summary_by_vid: dict[str, dict],
    firms_rows: list[dict] | None = None,
) -> list[dict]:
    path = output_dir / "burn_evidence.csv"
    if not path.exists():
        raise FileNotFoundError(f"Missing burn evidence CSV: {path}")

    firms_date_by_vid: dict[str, date] = {}
    for fr in firms_rows or []:
        vid = fr.get("village_id")
        acq = fr.get("acq_datetime")
        if vid and acq:
            d = acq.date()
            if vid not in firms_date_by_vid or d > firms_date_by_vid[vid]:
                firms_date_by_vid[vid] = d

    rows: list[dict] = []
    with path.open("r", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            vid = r["village_id"]
            cov_pct = _opt_float(r.get("burn_coverage_pct"))
            total_ha = _opt_float(summary_by_vid.get(vid, {}).get("total_area_ha"))
            area_ha = round((cov_pct / 100.0) * total_ha, 2) if (cov_pct is not None and total_ha is not None) else None
            detected_on = firms_date_by_vid.get(vid) or _parse_period_end(r["post_event_period"])
            rows.append({
                "village_id": vid,
                "detected_on": detected_on,
                "area_ha": area_ha,
                "pre_nbr_mean": _opt_float(r.get("pre_nbr_mean")),
                "post_nbr_mean": _opt_float(r.get("post_nbr_mean")),
                "dnbr_mean": _opt_float(r.get("dnbr_mean")),
                "burn_coverage_pct": cov_pct,
                "evidence_tier": r.get("evidence_tier") or None,
                "observation_type": r.get("observation_type") or None,
            })
    return rows


def ingest(output_dir: Path = DEFAULT_OUTPUT_DIR, dry_run: bool = False, skip_assert: bool = False) -> dict:
    logger.info("Reading pipeline data from %s (dry_run=%s)", output_dir, dry_run)

    features, summary_by_vid = _load_geojson_and_summary(output_dir)
    district_counts: dict[str, int] = {}
    village_rows: list[dict] = []
    for ft in features:
        props = ft["properties"]
        vid = props["village_id"]
        dist = props["district"]
        district_counts[dist] = district_counts.get(dist, 0) + 1
        summary = summary_by_vid.get(vid, {})
        village_rows.append({
            "id": vid,
            "name": props["village_name"],
            "district": dist,
            "geojson": json.dumps(ft["geometry"]),
            "paddy_area_ha": _opt_float(props.get("paddy_area_ha")) or _opt_float(summary.get("paddy_area_ha")),
            "total_area_ha": _opt_float(summary.get("total_area_ha")),
        })

    ndvi_rows, ndvi_non_null = _load_ndvi(output_dir)
    weather_rows = _load_weather(output_dir)
    firms_rows = _load_firms(output_dir)
    burn_scar_rows = _load_burn_scars(output_dir, summary_by_vid, firms_rows=firms_rows)

    firms_linked = sum(1 for r in firms_rows if r["village_id"])
    firms_villages = len({r["village_id"] for r in firms_rows if r["village_id"]})

    counts = {
        "villages_total": len(village_rows),
        "districts": district_counts,
        "ndvi_total": len(ndvi_rows),
        "ndvi_non_null": ndvi_non_null,
        "weather_total": len(weather_rows),
        "firms_total": len(firms_rows),
        "firms_linked": firms_linked,
        "firms_villages": firms_villages,
        "burn_scars_total": len(burn_scar_rows),
    }
    logger.info("Parsed pipeline counts: %s", counts)

    if not skip_assert:
        assert counts["villages_total"] == 1078, f"Expected 1078 villages, got {counts['villages_total']}"
        assert district_counts.get("Sangrur") == 585, f"Expected 585 Sangrur villages, got {district_counts.get('Sangrur')}"
        assert district_counts.get("Tarn Taran") == 493, f"Expected 493 Tarn Taran villages, got {district_counts.get('Tarn Taran')}"
        assert counts["ndvi_total"] == 19404, f"Expected 19404 NDVI records, got {counts['ndvi_total']}"
        assert counts["ndvi_non_null"] == 17331, f"Expected 17331 non-null NDVI records, got {counts['ndvi_non_null']}"
        assert counts["firms_linked"] == 1550, f"Expected 1550 linked FIRMS detections, got {counts['firms_linked']}"
        assert counts["firms_villages"] == 536, f"Expected 536 villages with FIRMS detections, got {counts['firms_villages']}"

    if dry_run:
        logger.info("Dry run complete. No database changes made.")
        return counts

    with engine.begin() as conn:
        # 1. Districts
        for dist_name in sorted(district_counts):
            conn.execute(
                text(
                    "INSERT INTO districts (name, state) VALUES (:name, 'Punjab') "
                    "ON CONFLICT (name) DO NOTHING"
                ),
                {"name": dist_name},
            )
        dist_id_map = {
            row[0]: row[1]
            for row in conn.execute(text("SELECT name, id FROM districts")).fetchall()
        }

        # 2. Villages
        logger.info("Upserting %d villages...", len(village_rows))
        for r in village_rows:
            r["district_id"] = dist_id_map[r["district"]]
        for i in range(0, len(village_rows), BATCH_SIZE):
            batch = village_rows[i : i + BATCH_SIZE]
            conn.execute(
                text("""
                    INSERT INTO villages (id, name, district_id, geom, centroid, paddy_area_ha, total_area_ha, data_source)
                    VALUES (
                        :id, :name, :district_id,
                        ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(:geojson), 4326)),
                        ST_Centroid(ST_SetSRID(ST_GeomFromGeoJSON(:geojson), 4326)),
                        :paddy_area_ha, :total_area_ha, 'satellite'
                    )
                    ON CONFLICT (id) DO UPDATE SET
                        name = EXCLUDED.name,
                        district_id = EXCLUDED.district_id,
                        geom = EXCLUDED.geom,
                        centroid = EXCLUDED.centroid,
                        paddy_area_ha = EXCLUDED.paddy_area_ha,
                        total_area_ha = EXCLUDED.total_area_ha,
                        data_source = 'satellite'
                """),
                batch,
            )

        # 3. NDVI observations
        logger.info("Upserting %d NDVI observations...", len(ndvi_rows))
        for i in range(0, len(ndvi_rows), BATCH_SIZE):
            batch = ndvi_rows[i : i + BATCH_SIZE]
            conn.execute(
                text("""
                    INSERT INTO ndvi_observations (village_id, obs_date, ndvi_mean, ndvi_median, quality_flag)
                    VALUES (:village_id, :obs_date, :ndvi_mean, :ndvi_median, :quality_flag)
                    ON CONFLICT (village_id, obs_date) DO UPDATE SET
                        ndvi_mean = EXCLUDED.ndvi_mean,
                        ndvi_median = EXCLUDED.ndvi_median,
                        quality_flag = EXCLUDED.quality_flag
                """),
                batch,
            )

        # 4. Weather observations
        logger.info("Upserting %d weather observations in batches of %d...", len(weather_rows), BATCH_SIZE)
        for i in range(0, len(weather_rows), BATCH_SIZE):
            batch = weather_rows[i : i + BATCH_SIZE]
            conn.execute(
                text("""
                    INSERT INTO weather_observations (village_id, obs_date, rain_mm, temp_max_c, temp_min_c, source)
                    VALUES (:village_id, :obs_date, :rain_mm, :temp_max_c, :temp_min_c, :source)
                    ON CONFLICT (village_id, obs_date) DO UPDATE SET
                        rain_mm = EXCLUDED.rain_mm,
                        temp_max_c = EXCLUDED.temp_max_c,
                        temp_min_c = EXCLUDED.temp_min_c,
                        source = EXCLUDED.source
                """),
                batch,
            )
            if (i + BATCH_SIZE) % 50000 == 0:
                logger.info("  weather progress: %d / %d", min(i + BATCH_SIZE, len(weather_rows)), len(weather_rows))

        # 5. FIRMS fire detections
        logger.info("Upserting %d FIRMS fire detections...", len(firms_rows))
        for i in range(0, len(firms_rows), BATCH_SIZE):
            batch = firms_rows[i : i + BATCH_SIZE]
            conn.execute(
                text("""
                    INSERT INTO fire_detections (detection_id, village_id, geom, acq_datetime, brightness, frp, sat_confidence)
                    VALUES (
                        :detection_id, :village_id,
                        ST_SetSRID(ST_MakePoint(:lon, :lat), 4326),
                        :acq_datetime, :brightness, :frp, :sat_confidence
                    )
                    ON CONFLICT (detection_id) WHERE detection_id IS NOT NULL DO UPDATE SET
                        village_id = EXCLUDED.village_id,
                        geom = EXCLUDED.geom,
                        acq_datetime = EXCLUDED.acq_datetime,
                        brightness = EXCLUDED.brightness,
                        frp = EXCLUDED.frp,
                        sat_confidence = EXCLUDED.sat_confidence
                """),
                batch,
            )

        # 6. Burn scars / evidence
        logger.info("Upserting %d burn scar evidence records...", len(burn_scar_rows))
        for i in range(0, len(burn_scar_rows), BATCH_SIZE):
            batch = burn_scar_rows[i : i + BATCH_SIZE]
            conn.execute(
                text("""
                    INSERT INTO burn_scars (
                        village_id, detected_on, area_ha,
                        pre_nbr_mean, post_nbr_mean, dnbr_mean,
                        burn_coverage_pct, evidence_tier, observation_type, data_source
                    )
                    VALUES (
                        :village_id, :detected_on, :area_ha,
                        :pre_nbr_mean, :post_nbr_mean, :dnbr_mean,
                        :burn_coverage_pct, :evidence_tier, :observation_type, 'satellite'
                    )
                    ON CONFLICT (village_id, detected_on) DO UPDATE SET
                        area_ha = EXCLUDED.area_ha,
                        pre_nbr_mean = EXCLUDED.pre_nbr_mean,
                        post_nbr_mean = EXCLUDED.post_nbr_mean,
                        dnbr_mean = EXCLUDED.dnbr_mean,
                        burn_coverage_pct = EXCLUDED.burn_coverage_pct,
                        evidence_tier = EXCLUDED.evidence_tier,
                        observation_type = EXCLUDED.observation_type,
                        data_source = 'satellite'
                """),
                batch,
            )

        # Remove synthetic Sample Village seed rows once real satellite villages are loaded
        db_villages = conn.execute(text("SELECT COUNT(*) FROM villages WHERE data_source = 'satellite'")).scalar_one()
        if db_villages >= 1078:
            sample_ids = conn.execute(
                text("SELECT id FROM villages WHERE name LIKE 'Sample Village%' OR id IN ('PB-SNG-0142', 'PB-SNG-0187', 'PB-TTN-0031')")
            ).scalars().all()
            if sample_ids:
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
                logger.info("Removed %d synthetic Sample Village seed rows.", len(sample_ids))

        db_ndvi = conn.execute(text("SELECT COUNT(*) FROM ndvi_observations")).scalar_one()
        db_ndvi_nn = conn.execute(text("SELECT COUNT(*) FROM ndvi_observations WHERE ndvi_mean IS NOT NULL")).scalar_one()
        db_weather = conn.execute(text("SELECT COUNT(*) FROM weather_observations")).scalar_one()
        db_firms = conn.execute(text("SELECT COUNT(*) FROM fire_detections WHERE village_id IS NOT NULL")).scalar_one()
        db_firms_v = conn.execute(text("SELECT COUNT(DISTINCT village_id) FROM fire_detections WHERE village_id IS NOT NULL")).scalar_one()
        db_scars = conn.execute(text("SELECT COUNT(*) FROM burn_scars WHERE data_source = 'satellite'")).scalar_one()

    logger.info(
        "DB verification -> villages=%d, ndvi=%d (non-null=%d), weather=%d, firms_linked=%d (villages=%d), burn_scars=%d",
        db_villages, db_ndvi, db_ndvi_nn, db_weather, db_firms, db_firms_v, db_scars,
    )
    return counts


def main() -> None:
    parser = argparse.ArgumentParser(description="Ingest Sunehri Part 2 pipeline outputs into PostGIS.")
    parser.add_argument("--dry-run", action="store_true", help="Validate files and print counts without writing to DB.")
    parser.add_argument("--skip-assert", action="store_true", help="Skip pilot count assertions.")
    parser.add_argument("--data-dir", type=Path, default=DEFAULT_OUTPUT_DIR, help="Path to data_pipeline/output directory.")
    args = parser.parse_args()
    ingest(output_dir=args.data_dir, dry_run=args.dry_run, skip_assert=args.skip_assert)


if __name__ == "__main__":
    main()
