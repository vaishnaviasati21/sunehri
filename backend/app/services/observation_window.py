"""
Shared 5-day Sentinel-2 revisit window and date-aware harvest status helpers.

Optical satellite imagery (Sentinel-2) updates on a 5-day revisit cycle aligned
to the Kharif observation timeline (2025-06-01), while daily weather and sowing
countdowns update per day relative to `as_of`.
"""
from __future__ import annotations

from datetime import date, timedelta
from typing import Any, Optional

SENTINEL_EPOCH = date(2025, 6, 1)
CADENCE_DAYS = 5


def compute_observation_window(as_of: Optional[date] = None) -> dict[str, Any]:
    """
    Compute the enclosing 5-day Sentinel-2 revisit block for `as_of` (or today).
    """
    ref = as_of or date.today()
    offset_days = (ref - SENTINEL_EPOCH).days
    block_idx = offset_days // CADENCE_DAYS
    window_start = SENTINEL_EPOCH + timedelta(days=block_idx * CADENCE_DAYS)
    window_end = window_start + timedelta(days=CADENCE_DAYS - 1)
    day_in_window = (ref - window_start).days + 1  # 1..5
    return {
        "window_start": window_start,
        "window_end": window_end,
        "satellite_pass_date": window_start,
        "day_in_window": day_in_window,
        "cadence_days": CADENCE_DAYS,
    }


def _align_year_if_future_season(d: Optional[date], as_of: date) -> Optional[date]:
    if d is None:
        return None
    try:
        return d.replace(year=as_of.year)
    except ValueError:
        return d.replace(year=as_of.year, day=28)


def compute_dynamic_harvest_status(
    expected_date: Optional[date],
    earliest_date: Optional[date],
    latest_date: Optional[date],
    as_of: date,
    ndvi_mean: Optional[float] = None,
) -> tuple[str, Optional[int], Optional[int]]:
    """
    Compute (harvest_status, days_to_harvest, days_left_to_sow) relative to `as_of`.
    Falls back to NDVI thresholds when `expected_date` is missing, and aligns
    future-season seed forecasts when replaying an earlier Kharif year.
    """
    if expected_date is None:
        if ndvi_mean is not None:
            if ndvi_mean < 0.35:
                return "HARVESTED", None, None
            if ndvi_mean < 0.50:
                return "READY_SOON", None, None
        return "GROWING", None, None

    if (expected_date - as_of).days > 180 and as_of.year < expected_date.year:
        expected_date = _align_year_if_future_season(expected_date, as_of) or expected_date
        earliest_date = _align_year_if_future_season(earliest_date, as_of)
        latest_date = _align_year_if_future_season(latest_date, as_of)

    days_to_harvest = (expected_date - as_of).days
    sowing_anchor = latest_date or expected_date
    sowing_deadline = sowing_anchor + timedelta(days=15)
    days_left_to_sow = (sowing_deadline - as_of).days

    if as_of >= expected_date or (latest_date is not None and as_of > latest_date):
        status = "HARVESTED"
    elif (earliest_date is not None and as_of >= earliest_date) or days_to_harvest <= 7:
        status = "READY_SOON"
    else:
        status = "GROWING"

    return status, days_to_harvest, days_left_to_sow
