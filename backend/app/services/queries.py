"""
Database query service for Sunehri API.
Every function returns plain dicts (no ORM objects) so routers can pass them
directly to Pydantic response_model serialisation.
"""
from __future__ import annotations

import json
from datetime import date
from typing import Any, Optional

from sqlalchemy import text

from app.core.db import engine
from app.services.observation_window import compute_dynamic_harvest_status, compute_observation_window


def _parse_bbox(bbox: Optional[str]) -> Optional[tuple[float, float, float, float]]:
    if not bbox:
        return None
    parts = [float(x.strip()) for x in bbox.split(",")]
    if len(parts) != 4:
        raise ValueError("bbox must be 'min_lon,min_lat,max_lon,max_lat'")
    return parts[0], parts[1], parts[2], parts[3]


# ── Villages ──────────────────────────────────────────────────────────────

def _village_row_to_dict(
    r: Any,
    as_of: Optional[date] = None,
    obs_window: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    ref_date = as_of or date.today()
    exp_date = r["harvest_expected"]
    earl_date = r.get("harvest_earliest") if hasattr(r, "get") else r["harvest_earliest"]
    lat_date = r.get("harvest_latest") if hasattr(r, "get") else r["harvest_latest"]

    ndvi_val = r["ndvi_mean"] if "ndvi_mean" in r and r["ndvi_mean"] is not None else None
    ndvi_dt = r["ndvi_obs_date"] if "ndvi_obs_date" in r else None
    ndvi_float = float(ndvi_val) if ndvi_val is not None else None

    dyn_status, days_to_harvest, days_left_to_sow = compute_dynamic_harvest_status(
        exp_date, earl_date, lat_date, ref_date, ndvi_mean=ndvi_float
    )
    final_status = dyn_status if as_of is not None else (r["harvest_status"] or dyn_status)

    return {
        "village_id": r["village_id"],
        "village_name": r["village_name"],
        "district": r["district"],
        "centroid": {"type": "Point", "coordinates": [r["lon"], r["lat"]]},
        "paddy_area_ha": float(r["paddy_area_ha"] or 0.0),
        "harvest_status": final_status,
        "expected_harvest_date": exp_date,
        "expected_straw_tonnes": float(r["straw_expected"]) if r["straw_expected"] is not None else None,
        "confidence": r["confidence_tag"],
        "as_of": ref_date,
        "days_to_harvest": days_to_harvest,
        "days_left_to_sow": days_left_to_sow,
        "ndvi_mean": ndvi_float,
        "ndvi_obs_date": ndvi_dt,
        "observation_window": obs_window or compute_observation_window(ref_date),
    }


_VILLAGE_SORT_COLS = {
    "village_id": "sub.village_id",
    "village_name": "sub.village_name",
    "paddy_area_ha": "sub.paddy_area_ha",
    "expected_harvest_date": "sub.harvest_expected",
    "expected_straw_tonnes": "sub.straw_expected",
}


def list_villages(
    district: Optional[str] = None,
    status: Optional[str] = None,
    confidence: Optional[str] = None,
    bbox: Optional[str] = None,
    search: Optional[str] = None,
    sort_by: str = "village_id",
    sort_dir: str = "asc",
    limit: int = 100,
    offset: int = 0,
    village_id: Optional[str] = None,
    as_of: Optional[date] = None,
) -> list[dict[str, Any]]:
    box = _parse_bbox(bbox)
    sort_col = _VILLAGE_SORT_COLS.get(sort_by, "sub.village_id")
    direction = "DESC" if sort_dir.lower() == "desc" else "ASC"
    search_pat = f"%{search.strip()}%" if search and search.strip() else None
    ref_date = as_of or date.today()
    obs_window = compute_observation_window(ref_date)

    # When as_of is provided, status is computed dynamically in Python; fetch all matching other filters
    # before applying status filter + pagination so limit/offset remain exact.
    status_upper = status.upper() if status else None
    sql_status = None if as_of is not None else status_upper
    sql_limit = 5000 if (as_of is not None and status_upper is not None) else limit
    sql_offset = 0 if (as_of is not None and status_upper is not None) else offset

    sql = text(f"""
        SELECT * FROM (
            SELECT DISTINCT ON (v.id)
                   v.id AS village_id, v.name AS village_name, d.name AS district,
                   ST_X(v.centroid) AS lon, ST_Y(v.centroid) AS lat,
                   v.paddy_area_ha, f.harvest_status, f.harvest_expected,
                   f.harvest_earliest, f.harvest_latest,
                   f.straw_expected, f.confidence_tag,
                   nd.ndvi_mean, nd.obs_date AS ndvi_obs_date
            FROM villages v
            JOIN districts d ON d.id = v.district_id
            LEFT JOIN forecasts f ON f.village_id = v.id
            LEFT JOIN LATERAL (
                SELECT n.ndvi_mean, n.obs_date
                FROM ndvi_observations n
                WHERE n.village_id = v.id
                  AND n.ndvi_mean IS NOT NULL
                  AND (CAST(:ndvi_cutoff AS date) IS NULL OR n.obs_date <= CAST(:ndvi_cutoff AS date))
                ORDER BY n.obs_date DESC
                LIMIT 1
            ) nd ON TRUE
            WHERE (CAST(:vid      AS text) IS NULL OR v.id = CAST(:vid AS text))
              AND (CAST(:district AS text) IS NULL OR lower(d.name) = lower(CAST(:district AS text)))
              AND (CAST(:search   AS text) IS NULL OR v.name ILIKE CAST(:search AS text) OR v.id ILIKE CAST(:search AS text))
              AND (:has_bbox IS FALSE OR ST_Intersects(v.geom, ST_MakeEnvelope(:minx, :miny, :maxx, :maxy, 4326)))
            ORDER BY v.id, f.generated_at DESC, f.id DESC NULLS LAST
        ) sub
        WHERE (CAST(:status AS text) IS NULL OR sub.harvest_status = CAST(:status AS text))
          AND (CAST(:conf   AS text) IS NULL OR sub.confidence_tag = CAST(:conf AS text))
        ORDER BY {sort_col} {direction} NULLS LAST
        LIMIT :limit OFFSET :offset
    """)
    params = {
        "vid": village_id,
        "district": district,
        "status": sql_status,
        "conf": confidence.upper() if confidence else None,
        "search": search_pat,
        "has_bbox": box is not None,
        "minx": box[0] if box else 0.0,
        "miny": box[1] if box else 0.0,
        "maxx": box[2] if box else 0.0,
        "maxy": box[3] if box else 0.0,
        "ndvi_cutoff": obs_window["window_end"] if as_of is not None else None,
        "limit": sql_limit,
        "offset": sql_offset,
    }
    with engine.connect() as conn:
        rows = conn.execute(sql, params).mappings().all()

    out = [_village_row_to_dict(r, as_of=as_of, obs_window=obs_window) for r in rows]
    if as_of is not None and status_upper is not None:
        out = [item for item in out if item["harvest_status"] == status_upper]
        out = out[offset : offset + limit]
    return out


def get_village(village_id: str, as_of: Optional[date] = None) -> Optional[dict[str, Any]]:
    ref_date = as_of or date.today()
    obs_window = compute_observation_window(ref_date)
    sql = text("""
        SELECT DISTINCT ON (v.id)
               v.id AS village_id, v.name AS village_name, d.name AS district,
               ST_X(v.centroid) AS lon, ST_Y(v.centroid) AS lat,
               v.paddy_area_ha, f.harvest_status, f.harvest_expected,
               f.harvest_earliest, f.harvest_latest,
               f.straw_expected, f.confidence_tag,
               nd.ndvi_mean, nd.obs_date AS ndvi_obs_date
        FROM villages v
        JOIN districts d ON d.id = v.district_id
        LEFT JOIN forecasts f ON f.village_id = v.id
        LEFT JOIN LATERAL (
            SELECT n.ndvi_mean, n.obs_date
            FROM ndvi_observations n
            WHERE n.village_id = v.id
              AND n.ndvi_mean IS NOT NULL
              AND (CAST(:ndvi_cutoff AS date) IS NULL OR n.obs_date <= CAST(:ndvi_cutoff AS date))
            ORDER BY n.obs_date DESC
            LIMIT 1
        ) nd ON TRUE
        WHERE v.id = :vid
        ORDER BY v.id, f.generated_at DESC, f.id DESC NULLS LAST
    """)
    with engine.connect() as conn:
        r = conn.execute(
            sql,
            {"vid": village_id, "ndvi_cutoff": obs_window["window_end"] if as_of is not None else None},
        ).mappings().first()
    return _village_row_to_dict(r, as_of=as_of, obs_window=obs_window) if r else None


def get_villages_geojson(
    district: Optional[str] = None,
    bbox: Optional[str] = None,
    village_id: Optional[str] = None,
    as_of: Optional[date] = None,
) -> dict[str, Any]:
    box = _parse_bbox(bbox)
    ref_date = as_of or date.today()
    obs_window = compute_observation_window(ref_date)

    sql = text("""
        SELECT DISTINCT ON (v.id)
               v.id AS village_id, v.name AS village_name, d.name AS district,
               v.paddy_area_ha,
               ST_AsGeoJSON(ST_SimplifyPreserveTopology(v.geom, 0.0005)) AS geom_json,
               f.harvest_status, f.harvest_expected, f.harvest_earliest, f.harvest_latest,
               f.straw_expected, f.confidence_tag,
               nd.ndvi_mean, nd.obs_date AS ndvi_obs_date,
               COALESCE(be.burn_count, 0) AS burn_count,
               COALESCE(be.burn_status, 'NONE') AS burn_status,
               be.latest_burn_date
        FROM villages v
        JOIN districts d ON d.id = v.district_id
        LEFT JOIN forecasts f ON f.village_id = v.id
        LEFT JOIN LATERAL (
            SELECT n.ndvi_mean, n.obs_date
            FROM ndvi_observations n
            WHERE n.village_id = v.id
              AND n.ndvi_mean IS NOT NULL
              AND (CAST(:ndvi_cutoff AS date) IS NULL OR n.obs_date <= CAST(:ndvi_cutoff AS date))
            ORDER BY n.obs_date DESC
            LIMIT 1
        ) nd ON TRUE
        LEFT JOIN LATERAL (
            SELECT
                COUNT(*) AS burn_count,
                MAX(b.detected_on) AS latest_burn_date,
                CASE
                    WHEN BOOL_OR(b.confidence_tag = 'HIGH') THEN 'HIGH'
                    WHEN BOOL_OR(b.confidence_tag = 'MEDIUM') THEN 'MEDIUM'
                    WHEN COUNT(*) > 0 THEN 'LOW'
                    ELSE 'NONE'
                END AS burn_status
            FROM burn_events b
            WHERE b.village_id = v.id
              AND (CAST(:burn_cutoff AS date) IS NULL OR b.detected_on <= CAST(:burn_cutoff AS date))
        ) be ON TRUE
        WHERE (CAST(:vid      AS text) IS NULL OR v.id = CAST(:vid AS text))
          AND (CAST(:district AS text) IS NULL OR lower(d.name) = lower(CAST(:district AS text)))
          AND (:has_bbox IS FALSE OR ST_Intersects(v.geom, ST_MakeEnvelope(:minx, :miny, :maxx, :maxy, 4326)))
        ORDER BY v.id, f.generated_at DESC, f.id DESC NULLS LAST
    """)
    params = {
        "vid": village_id,
        "district": district,
        "has_bbox": box is not None,
        "minx": box[0] if box else 0.0,
        "miny": box[1] if box else 0.0,
        "maxx": box[2] if box else 0.0,
        "maxy": box[3] if box else 0.0,
        "ndvi_cutoff": obs_window["window_end"] if as_of is not None else None,
        "burn_cutoff": ref_date if as_of is not None else None,
    }
    with engine.connect() as conn:
        rows = conn.execute(sql, params).mappings().all()

    features = []
    for r in rows:
        geom = json.loads(r["geom_json"]) if r["geom_json"] else None
        ndvi_float = float(r["ndvi_mean"]) if r["ndvi_mean"] is not None else None
        dyn_status, days_to_harvest, days_left_to_sow = compute_dynamic_harvest_status(
            r["harvest_expected"], r["harvest_earliest"], r["harvest_latest"], ref_date, ndvi_mean=ndvi_float
        )
        final_status = dyn_status if as_of is not None else (r["harvest_status"] or dyn_status)
        features.append({
            "type": "Feature",
            "geometry": geom,
            "properties": {
                "village_id": r["village_id"],
                "village_name": r["village_name"],
                "district": r["district"],
                "paddy_area_ha": float(r["paddy_area_ha"] or 0.0),
                "harvest_status": final_status,
                "expected_harvest_date": str(r["harvest_expected"]) if r["harvest_expected"] else None,
                "expected_straw_tonnes": float(r["straw_expected"]) if r["straw_expected"] is not None else None,
                "confidence": r["confidence_tag"],
                "days_to_harvest": days_to_harvest,
                "days_left_to_sow": days_left_to_sow,
                "ndvi_mean": ndvi_float,
                "ndvi_obs_date": str(r["ndvi_obs_date"]) if r["ndvi_obs_date"] else None,
                "burn_count": int(r["burn_count"] or 0),
                "burn_status": r["burn_status"] or "NONE",
                "latest_burn_date": str(r["latest_burn_date"]) if r["latest_burn_date"] else None,
            },
        })
    return {
        "type": "FeatureCollection",
        "features": features,
        "as_of": ref_date,
        "observation_window": obs_window,
    }


def get_ndvi_series(village_id: str) -> list[dict[str, Any]]:
    sql = text("""
        SELECT obs_date, ndvi_mean, ndvi_median, quality_flag
        FROM ndvi_observations
        WHERE village_id = :vid
        ORDER BY obs_date ASC
    """)
    with engine.connect() as conn:
        rows = conn.execute(sql, {"vid": village_id}).mappings().all()
    return [
        {
            "obs_date": r["obs_date"],
            "ndvi_mean": float(r["ndvi_mean"]) if r["ndvi_mean"] is not None else None,
            "ndvi_median": float(r["ndvi_median"]) if r["ndvi_median"] is not None else None,
            "quality_flag": r["quality_flag"],
        }
        for r in rows
    ]


def get_weather_series(village_id: str) -> list[dict[str, Any]]:
    sql = text("""
        SELECT obs_date, rain_mm, temp_max_c, temp_min_c, source
        FROM weather_observations
        WHERE village_id = :vid
        ORDER BY obs_date ASC
    """)
    with engine.connect() as conn:
        rows = conn.execute(sql, {"vid": village_id}).mappings().all()
    return [
        {
            "obs_date": r["obs_date"],
            "rain_mm": float(r["rain_mm"]) if r["rain_mm"] is not None else None,
            "temp_max_c": float(r["temp_max_c"]) if r["temp_max_c"] is not None else None,
            "temp_min_c": float(r["temp_min_c"]) if r["temp_min_c"] is not None else None,
            "source": r["source"],
        }
        for r in rows
    ]


# ── Forecasts ─────────────────────────────────────────────────────────────

def get_forecast(village_id: str, as_of: Optional[date] = None) -> Optional[dict[str, Any]]:
    ref_date = as_of or date.today()
    obs_window = compute_observation_window(ref_date)

    sql = text("""
        SELECT f.*, v.name AS village_name, d.name AS district
        FROM forecasts f
        JOIN villages v ON v.id = f.village_id
        JOIN districts d ON d.id = v.district_id
        WHERE f.village_id = :vid
        ORDER BY f.generated_at DESC, f.id DESC
        LIMIT 1
    """)
    with engine.connect() as conn:
        r = conn.execute(sql, {"vid": village_id}).mappings().first()
        if r is None:
            return None

        ndvi_row = conn.execute(
            text("""
                SELECT obs_date, ndvi_mean, ndvi_median, quality_flag
                FROM ndvi_observations
                WHERE village_id = :vid
                  AND ndvi_mean IS NOT NULL
                  AND obs_date <= :cutoff
                ORDER BY obs_date DESC
                LIMIT 1
            """),
            {"vid": village_id, "cutoff": obs_window["window_end"]},
        ).mappings().first()

        weather_row = conn.execute(
            text("""
                SELECT obs_date, rain_mm, temp_max_c, temp_min_c, source
                FROM weather_observations
                WHERE village_id = :vid
                  AND obs_date <= :as_of
                ORDER BY obs_date DESC
                LIMIT 1
            """),
            {"vid": village_id, "as_of": ref_date},
        ).mappings().first()

    reasons = r["reasons"]
    if isinstance(reasons, str):
        reasons = json.loads(reasons)

    dyn_status, days_to_harvest, days_left_to_sow = compute_dynamic_harvest_status(
        r["harvest_expected"], r["harvest_earliest"], r["harvest_latest"], ref_date
    )
    final_status = dyn_status if as_of is not None else (r.get("harvest_status") or dyn_status)

    return {
        "village_id": r["village_id"],
        "village_name": r["village_name"],
        "district": r["district"],
        "season": r["season"],
        "harvest": {
            "expected_date": r["harvest_expected"],
            "earliest_date": r["harvest_earliest"],
            "latest_date": r["harvest_latest"],
        },
        "straw": {
            "paddy_area_ha": float(r["paddy_area_ha"] or 0.0),
            "expected_tonnes": float(r["straw_expected"]),
            "low_tonnes": float(r["straw_low"]) if r["straw_low"] is not None else float(r["straw_expected"]),
            "high_tonnes": float(r["straw_high"]) if r["straw_high"] is not None else float(r["straw_expected"]),
        },
        "confidence": {"tag": r["confidence_tag"], "reasons": reasons or []},
        "model_version": r["model_version"],
        "data_source": r.get("data_source", "model"),
        "generated_at": r["generated_at"],
        "as_of": ref_date,
        "harvest_status": final_status,
        "days_to_harvest": days_to_harvest,
        "days_left_to_sow": days_left_to_sow,
        "active_ndvi": {
            "obs_date": str(ndvi_row["obs_date"]),
            "ndvi_mean": float(ndvi_row["ndvi_mean"]) if ndvi_row["ndvi_mean"] is not None else None,
            "ndvi_median": float(ndvi_row["ndvi_median"]) if ndvi_row["ndvi_median"] is not None else None,
            "quality_flag": ndvi_row["quality_flag"],
        } if ndvi_row else None,
        "daily_weather": {
            "obs_date": str(weather_row["obs_date"]),
            "rain_mm": float(weather_row["rain_mm"]) if weather_row["rain_mm"] is not None else None,
            "temp_max_c": float(weather_row["temp_max_c"]) if weather_row["temp_max_c"] is not None else None,
            "temp_min_c": float(weather_row["temp_min_c"]) if weather_row["temp_min_c"] is not None else None,
            "source": weather_row["source"],
        } if weather_row else None,
        "observation_window": obs_window,
    }


# ── Decisions ─────────────────────────────────────────────────────────────

def get_decision(village_id: str) -> Optional[dict[str, Any]]:
    sql = text("""
        SELECT * FROM decisions
        WHERE village_id = :vid
        ORDER BY generated_at DESC, id DESC
        LIMIT 1
    """)
    with engine.connect() as conn:
        r = conn.execute(sql, {"vid": village_id}).mappings().first()
    if r is None:
        return None

    def _j(v: Any) -> Any:
        return json.loads(v) if isinstance(v, str) else (v or {})

    return {
        "village_id": r["village_id"],
        "per_tonne_inr": _j(r["per_tonne"]),
        "best_option": r["best_option"],
        "break_even_price_per_tonne_inr": float(r["break_even_price"]),
        "price_range_inr": {"low": float(r["price_low"] or 0.0), "high": float(r["price_high"] or 0.0)},
        "assumptions": _j(r["assumptions"]),
        "confidence": {"tag": r["confidence_tag"], "reasons": _j(r["confidence_reasons"]) or []},
        "data_source": r.get("data_source", "model"),
        "generated_at": r["generated_at"],
    }


# ── Matches ───────────────────────────────────────────────────────────────

def list_matches(
    status: Optional[str] = None,
    village_id: Optional[str] = None,
    buyer_id: Optional[str] = None,
    match_id: Optional[str] = None,
    limit: int = 100,
    offset: int = 0,
    as_of: Optional[date] = None,
) -> list[dict[str, Any]]:
    sql = text("""
        SELECT m.match_id, m.village_id, m.status, m.fulfilment_stage,
               m.tonnes, m.pickup_date,
               m.price_per_tonne_inr, m.net_to_farmers_inr, m.created_at,
               m.baler_id, m.truck_id, m.data_source,
               b.id AS buyer_id, b.name AS buyer_name, b.type AS buyer_type,
               round((ST_Distance(b.geom::geography, v.centroid::geography) / 1000)::numeric, 1)
                 AS distance_km
        FROM matches m
        JOIN buyers b ON b.id = m.buyer_id
        JOIN villages v ON v.id = m.village_id
        WHERE (CAST(:status   AS text) IS NULL OR m.status     = CAST(:status   AS text))
          AND (CAST(:vid      AS text) IS NULL OR m.village_id = CAST(:vid      AS text))
          AND (CAST(:bid      AS text) IS NULL OR m.buyer_id   = CAST(:bid      AS text))
          AND (CAST(:mid      AS text) IS NULL OR m.match_id   = CAST(:mid      AS text))
          AND (CAST(:as_of    AS date) IS NULL OR COALESCE(m.pickup_date, m.created_at::date) <= CAST(:as_of AS date))
        ORDER BY m.created_at DESC, m.match_id
        LIMIT :limit OFFSET :offset
    """)
    with engine.connect() as conn:
        rows = conn.execute(sql, {
            "status": status, "vid": village_id,
            "bid": buyer_id, "mid": match_id,
            "as_of": as_of,
            "limit": limit, "offset": offset,
        }).mappings().all()
    return [
        {
            "match_id": r["match_id"],
            "village_id": r["village_id"],
            "status": r["status"],
            "fulfilment_stage": r.get("fulfilment_stage") or "assigned",
            "tonnes": float(r["tonnes"]),
            "buyer": {
                "id": r["buyer_id"], "name": r["buyer_name"],
                "type": r["buyer_type"], "distance_km": float(r["distance_km"] or 0.0),
            },
            "baler": {"id": r["baler_id"]},
            "truck": {"id": r["truck_id"]},
            "pickup_date": r["pickup_date"],
            "price_per_tonne_inr": float(r["price_per_tonne_inr"]),
            "net_to_farmers_inr": float(r["net_to_farmers_inr"] or 0.0),
            "saving_vs_burning_note": "Estimate, to be measured in the pilot",
            "data_source": r.get("data_source", "simulated"),
            "created_at": r["created_at"],
        }
        for r in rows
    ]


def get_match_summary(village_id: Optional[str] = None, buyer_id: Optional[str] = None) -> dict[str, Any]:
    sql = text("""
        SELECT status, fulfilment_stage, COUNT(*) AS cnt, COALESCE(SUM(tonnes), 0) AS tonnes
        FROM matches
        WHERE (CAST(:vid AS text) IS NULL OR village_id = CAST(:vid AS text))
          AND (CAST(:bid AS text) IS NULL OR buyer_id   = CAST(:bid AS text))
        GROUP BY status, fulfilment_stage
    """)
    with engine.connect() as conn:
        rows = conn.execute(sql, {"vid": village_id, "bid": buyer_id}).mappings().all()
    by_status: dict[str, int] = {}
    by_stage: dict[str, int] = {}
    total_matches = 0
    total_tonnes = 0.0
    for r in rows:
        cnt = int(r["cnt"])
        total_matches += cnt
        total_tonnes += float(r["tonnes"])
        by_status[r["status"]] = by_status.get(r["status"], 0) + cnt
        stg = r["fulfilment_stage"] or "assigned"
        by_stage[stg] = by_stage.get(stg, 0) + cnt
    return {
        "total_matches": total_matches,
        "total_tonnes": round(total_tonnes, 2),
        "by_status": by_status,
        "by_stage": by_stage,
    }


def get_buyer_capacity(buyer_id: Optional[str] = None) -> list[dict[str, Any]]:
    sql = text("""
        SELECT b.id AS buyer_id, b.name, b.type,
               COALESCE(b.capacity_t_per_day, 0) AS capacity_t_per_day,
               b.data_source,
               COALESCE(SUM(CASE WHEN m.status != 'CANCELLED' THEN m.tonnes ELSE 0 END), 0) AS matched_tonnes,
               COALESCE(SUM(CASE WHEN m.status IN ('CONFIRMED', 'COMPLETED') THEN m.tonnes ELSE 0 END), 0) AS confirmed_tonnes
        FROM buyers b
        LEFT JOIN matches m ON m.buyer_id = b.id
        WHERE (CAST(:bid AS text) IS NULL OR b.id = CAST(:bid AS text))
        GROUP BY b.id, b.name, b.type, b.capacity_t_per_day, b.data_source
        ORDER BY b.name
    """)
    with engine.connect() as conn:
        rows = conn.execute(sql, {"bid": buyer_id}).mappings().all()
    out = []
    for r in rows:
        cap = float(r["capacity_t_per_day"])
        matched = float(r["matched_tonnes"])
        util = round((matched / cap) * 100.0, 1) if cap > 0 else 0.0
        out.append({
            "buyer_id": r["buyer_id"],
            "name": r["name"],
            "type": r["type"],
            "capacity_t_per_day": cap,
            "matched_tonnes": round(matched, 2),
            "confirmed_tonnes": round(float(r["confirmed_tonnes"]), 2),
            "utilisation_pct": util,
            "data_source": r.get("data_source", "simulated"),
        })
    return out


# ── Burn events ───────────────────────────────────────────────────────────

def list_burn_events(
    village_id: Optional[str] = None,
    confidence: Optional[str] = None,
    review_status: Optional[str] = None,
    limit: int = 100,
    offset: int = 0,
    as_of: Optional[date] = None,
) -> list[dict[str, Any]]:
    ref_date = as_of or date.today()
    obs_window = compute_observation_window(ref_date)
    w_start = obs_window["window_start"]
    w_end = obs_window["window_end"]

    sql = text("""
        SELECT event_id, village_id, ST_X(geom) AS lon, ST_Y(geom) AS lat,
               detected_on, confidence_tag, evidence, source, data_source,
               review_status, reviewed_by, reviewed_at, review_notes
        FROM burn_events
        WHERE (CAST(:vid   AS text) IS NULL OR village_id     = CAST(:vid  AS text))
          AND (CAST(:conf  AS text) IS NULL OR confidence_tag = CAST(:conf AS text))
          AND (CAST(:rst   AS text) IS NULL OR review_status  = CAST(:rst  AS text))
          AND (CAST(:as_of AS date) IS NULL OR detected_on   <= CAST(:as_of AS date))
        ORDER BY detected_on DESC, event_id
        LIMIT :limit OFFSET :offset
    """)
    with engine.connect() as conn:
        rows = conn.execute(sql, {
            "vid": village_id,
            "conf": confidence,
            "rst": review_status,
            "as_of": as_of,
            "limit": limit,
            "offset": offset,
        }).mappings().all()
    return [
        {
            "event_id": r["event_id"],
            "village_id": r["village_id"],
            "location": {"type": "Point", "coordinates": [r["lon"], r["lat"]]},
            "detected_on": r["detected_on"],
            "confidence": r["confidence_tag"],
            "evidence": json.loads(r["evidence"]) if isinstance(r["evidence"], str) else (r["evidence"] or {}),
            "source": r["source"],
            "data_source": r.get("data_source", "satellite"),
            "review_status": r.get("review_status") or "pending",
            "reviewed_by": r.get("reviewed_by"),
            "reviewed_at": r.get("reviewed_at"),
            "review_notes": r.get("review_notes"),
            "in_active_window": bool(r["detected_on"] is not None and w_start <= r["detected_on"] <= w_end),
        }
        for r in rows
    ]


def get_burn_summary(village_id: Optional[str] = None, as_of: Optional[date] = None) -> dict[str, Any]:
    ref_date = as_of or date.today()
    obs_window = compute_observation_window(ref_date)
    w_start = obs_window["window_start"]
    w_end = obs_window["window_end"]

    sql = text("""
        SELECT confidence_tag, review_status,
               COUNT(*) AS cnt,
               COUNT(*) FILTER (WHERE detected_on >= :w_start AND detected_on <= :w_end) AS active_cnt,
               COUNT(*) FILTER (WHERE detected_on < :w_start) AS earlier_cnt
        FROM burn_events
        WHERE (CAST(:vid   AS text) IS NULL OR village_id  = CAST(:vid   AS text))
          AND (CAST(:as_of AS date) IS NULL OR detected_on <= CAST(:as_of AS date))
        GROUP BY confidence_tag, review_status
    """)
    with engine.connect() as conn:
        rows = conn.execute(
            sql,
            {"vid": village_id, "as_of": as_of, "w_start": w_start, "w_end": w_end},
        ).mappings().all()
    by_conf: dict[str, int] = {}
    by_rev: dict[str, int] = {}
    total = 0
    active_window_events = 0
    earlier_season_events = 0
    for r in rows:
        cnt = int(r["cnt"])
        total += cnt
        active_window_events += int(r["active_cnt"])
        earlier_season_events += int(r["earlier_cnt"])
        by_conf[r["confidence_tag"]] = by_conf.get(r["confidence_tag"], 0) + cnt
        rs = r["review_status"] or "pending"
        by_rev[rs] = by_rev.get(rs, 0) + cnt
    return {
        "total_events": total,
        "by_confidence": by_conf,
        "by_review_status": by_rev,
        "as_of": ref_date,
        "active_window_events": active_window_events,
        "earlier_season_events": earlier_season_events,
        "observation_window": obs_window,
    }


# ── Dashboard ─────────────────────────────────────────────────────────────

def get_dashboard_summary(
    role: str,
    village_id: Optional[str] = None,
    buyer_id: Optional[str] = None,
    as_of: Optional[date] = None,
) -> dict[str, Any]:
    vid_filter = village_id if role == "farmer" else None
    bid_filter = buyer_id if role == "buyer" else None
    ref_date = as_of or date.today()
    obs_window = compute_observation_window(ref_date)

    with engine.connect() as conn:
        v_count = conn.execute(
            text("""
                SELECT COUNT(*) FROM villages
                WHERE (CAST(:vid AS text) IS NULL OR id = CAST(:vid AS text))
            """),
            {"vid": vid_filter},
        ).scalar_one()

        tonnes_expected = conn.execute(
            text("""
                SELECT COALESCE(SUM(sub.straw_expected), 0) FROM (
                    SELECT DISTINCT ON (village_id) straw_expected
                    FROM forecasts
                    WHERE (CAST(:vid AS text) IS NULL OR village_id = CAST(:vid AS text))
                    ORDER BY village_id, generated_at DESC, id DESC
                ) sub
            """),
            {"vid": vid_filter},
        ).scalar_one()

        tonnes_matched = conn.execute(
            text("""
                SELECT COALESCE(SUM(tonnes), 0) FROM matches
                WHERE status != 'CANCELLED'
                  AND (CAST(:vid   AS text) IS NULL OR village_id = CAST(:vid   AS text))
                  AND (CAST(:bid   AS text) IS NULL OR buyer_id   = CAST(:bid   AS text))
                  AND (CAST(:as_of AS date) IS NULL OR COALESCE(pickup_date, created_at::date) <= CAST(:as_of AS date))
            """),
            {"vid": vid_filter, "bid": bid_filter, "as_of": as_of},
        ).scalar_one()

        burn_stats = conn.execute(
            text("""
                SELECT
                    COUNT(DISTINCT CASE WHEN confidence_tag = 'HIGH' THEN village_id END) AS high_risk,
                    COUNT(DISTINCT village_id) AS any_burn
                FROM burn_events
                WHERE (CAST(:vid   AS text) IS NULL OR village_id  = CAST(:vid   AS text))
                  AND (CAST(:as_of AS date) IS NULL OR detected_on <= CAST(:as_of AS date))
            """),
            {"vid": vid_filter, "as_of": as_of},
        ).mappings().first()

        fc_rows = conn.execute(
            text("""
                SELECT DISTINCT ON (village_id)
                       harvest_expected, harvest_earliest, harvest_latest
                FROM forecasts
                WHERE (CAST(:vid AS text) IS NULL OR village_id = CAST(:vid AS text))
                ORDER BY village_id, generated_at DESC, id DESC
            """),
            {"vid": vid_filter},
        ).mappings().all()

        last_pass_row = conn.execute(
            text("""
                SELECT MAX(obs_date) FROM ndvi_observations
                WHERE ndvi_mean IS NOT NULL
                  AND obs_date <= CAST(:cutoff AS date)
            """),
            {"cutoff": obs_window["window_end"]},
        ).scalar_one()

    harvest_counts = {"GROWING": 0, "READY_SOON": 0, "HARVESTED": 0}
    for fr in fc_rows:
        st, _, _ = compute_dynamic_harvest_status(
            fr["harvest_expected"], fr["harvest_earliest"], fr["harvest_latest"], ref_date
        )
        harvest_counts[st] = harvest_counts.get(st, 0) + 1

    v_cnt = int(v_count)
    any_burn = int(burn_stats["any_burn"]) if burn_stats else 0
    high_risk = int(burn_stats["high_risk"]) if burn_stats else 0
    burn_free_share = round(max(0.0, (v_cnt - any_burn) / v_cnt), 4) if v_cnt > 0 else 1.0

    return {
        "villages_monitored": v_cnt,
        "tonnes_expected": round(float(tonnes_expected), 2),
        "tonnes_matched": round(float(tonnes_matched), 2),
        "burn_free_share": burn_free_share,
        "high_risk_count": high_risk,
        "harvest_counts": harvest_counts,
        "role_scope": role,
        "as_of": ref_date,
        "last_satellite_pass": last_pass_row or obs_window["satellite_pass_date"],
        "observation_window": obs_window,
        "data_provenance_note": (
            "Forecasts and burn events are satellite-based estimates (no Punjab ground-truth labels); "
            "matches and buyer capacities use simulated logistics data."
        ),
    }


def get_harvest_timeline(role: str, village_id: Optional[str] = None) -> list[dict[str, Any]]:
    vid_filter = village_id if role == "farmer" else None
    sql = text("""
        SELECT DATE_TRUNC('week', sub.harvest_expected)::date AS harvest_week,
               COUNT(*) AS village_count,
               COALESCE(SUM(sub.straw_expected), 0) AS straw_tonnes_expected
        FROM (
            SELECT DISTINCT ON (village_id) village_id, harvest_expected, straw_expected
            FROM forecasts
            WHERE (CAST(:vid AS text) IS NULL OR village_id = CAST(:vid AS text))
            ORDER BY village_id, generated_at DESC, id DESC
        ) sub
        GROUP BY harvest_week
        ORDER BY harvest_week ASC
    """)
    with engine.connect() as conn:
        rows = conn.execute(sql, {"vid": vid_filter}).mappings().all()
    return [
        {
            "harvest_week": r["harvest_week"],
            "village_count": int(r["village_count"]),
            "straw_tonnes_expected": round(float(r["straw_tonnes_expected"]), 2),
        }
        for r in rows
    ]
