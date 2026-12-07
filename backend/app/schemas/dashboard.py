from datetime import date
from typing import Optional
from pydantic import BaseModel
from app.schemas.common import ObservationWindow


class DashboardSummary(BaseModel):
    villages_monitored: int
    tonnes_expected: float
    tonnes_matched: float
    burn_free_share: float
    high_risk_count: int
    harvest_counts: Optional[dict[str, int]] = None
    role_scope: str
    data_provenance_note: str
    as_of: Optional[date] = None
    last_satellite_pass: Optional[date] = None
    observation_window: Optional[ObservationWindow] = None


class HarvestTimelineWeek(BaseModel):
    harvest_week: date
    village_count: int
    straw_tonnes_expected: float


class ProvenanceSource(BaseModel):
    name: str
    category: str
    period: str
    is_simulated: bool
    limitations: str


class ProvenanceResponse(BaseModel):
    platform: str = "Sunehri"
    pilot_scope: str = "Sangrur (585 villages) and Tarn Taran (493 villages), Punjab — 1,078 villages"
    ground_truth_warning: str
    sources: list[ProvenanceSource]
