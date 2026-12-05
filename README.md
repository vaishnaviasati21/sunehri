<div align="center">

# SUNEHRI

### Golden Harvests. Clear Skies.

**Agronomic Crop Residue Intelligence and Stubble Burn Prevention Platform**

</div>

---

## Table of Contents

- [Overview](#overview)
- [Problem Statement](#problem-statement)
- [Approach](#approach)
- [Key Features](#key-features)
- [System Workflow](#system-workflow)
- [Data and Scientific Pipeline](#data-and-scientific-pipeline)
- [Economics and Matching Engine](#economics-and-matching-engine)
- [Architecture](#architecture)
- [API Reference](#api-reference)
- [Repository Structure](#repository-structure)
- [Getting Started](#getting-started)
- [Configuration](#configuration)
- [Testing](#testing)
- [Scalability](#scalability)
- [Sustainability Impact](#sustainability-impact)

---

## Overview

SUNEHRI is a dual-role geospatial and AI-advisory platform that connects **1,078 villages across Sangrur and Tarn Taran districts in Punjab** with satellite remote sensing, weather reanalysis, machinery logistics, burn verification and multilingual voice advisories.

It gives district officers village-level visibility into harvest readiness and machinery needs, and gives farmers clear, localized economic comparisons of residue management options in their own language and voice.

---

## Problem Statement

During Punjab's post-kharif paddy harvest window, farmers have a very short turnaround before rabi wheat sowing. A small farmer may have fewer than 15 days to clear roughly 3 tonnes of straw. Without a baler or a buyer, and with manual clearing costing thousands of rupees, burning becomes the rational choice.

The consequences include:

- Severe smog across northern India, with crop residue burning commonly estimated at over 20 million tonnes annually
- Destruction of soil microbes and depletion of soil organic carbon
- Large carbon emissions from open-field burning

Two information gaps sustain the problem:

1. **District officers** lack village-level visibility into harvest readiness and machinery allocation.
2. **Farmers** lack accessible, localized comparisons of in-situ and ex-situ residue management economics.

Existing tools tend to focus on policing fires after they occur, or present complex English-language charts that do not reach the person making the decision.

---

## Approach

Sustainability cannot be achieved by punishing farmers after the smoke rises. SUNEHRI aims to make the sustainable choice the profitable and practical choice at the moment of decision, through four functions:

| Function | Description |
|---|---|
| **Predict** | Forecast which villages are about to harvest using Sentinel-2 NDVI time-series and ERA5 weather reanalysis |
| **Decide** | Expose an `ƒx` formula for every computed metric, showing its inputs, weights and equations |
| **Match** | Connect villages to machinery (Happy Seeder, Super SMS, balers) and to economic options in ₹ per acre |
| **Verify** | Confirm burning by cross-checking NASA FIRMS thermal hotspots with Sentinel-2 dNBR burn scars |

---

## Key Features

### District Officer Command Center (`/officer`)

**Interactive satellite map** (`SatelliteMap.jsx`) rendering all 1,078 village markers over satellite and map layers, with two visualization modes:

| Mode | Marker Classes |
|---|---|
| Harvest (`mode="harvest"`) | Growing (blue), Ready Soon (amber), Harvested (green) |
| Burn Verification (`mode="burn"`) | Confirmed Burn / High FIRMS + dNBR Alert (crimson), Suspected / Under Review (amber/orange), Clear / No Burn (green/slate) |

Burn popups display FIRMS FRP, dNBR score, detection date and verification status.

**Village directory and drill-down** (`/officer/villages`): a searchable, filterable table and detail view showing straw yield, harvest window and recommended intervention for every village.

**Machinery and baler dispatch**: tracks Happy Seeder, Super SMS and baler allocation across high-priority clusters before peak harvest, so that machinery reaches villages before burning begins.

**Burn verification and compliance** (`/officer/burn`): cross-references satellite thermal detections (FIRMS) with optical burn scars (dNBR) to separate confirmed stubble fires from false positives, providing evidence from two independent sensors.

### Farmer Advisory Portal (`/farmer`)

Satellite and economic data is translated into four pillars for the farmer's own village:

| Pillar | Guidance Provided |
|---|---|
| **When** | Optimal harvest and sowing window |
| **What** | Recommended machinery or method |
| **Why** | Soil health and compliance rationale, including protection of soil organic carbon |
| **Money** | Net ₹/acre return comparing Happy Seeder in-situ incorporation, baling and ex-situ sale to biomass plants, and burning penalties |

### Multilingual Voice Summaries

- Full localization in English, Hindi and Punjabi, covering both the interface and speech synthesis
- High-contrast audio players across the harvest and residue sections
- Configurable playback speeds of 0.8x, 1.0x and 1.25x
- Spoken summaries open with "Welcome to SUNEHRI" and read out the village's harvest window, nearby machinery and ₹/acre economics, so that low-literacy farmers can act on the advice without reading charts

### Formula Transparency (`ƒx`)

Every computed metric carries an interactive `ƒx` tooltip explaining the exact inputs, weights and agronomic equations used:

- Harvest readiness score
- Expected straw tonnage
- Net economic return per acre
- Burn severity index

This removes the black box from agricultural AI and supports the trust that adoption depends on.

### Time-Travel / Multi-Date Architecture

The platform supports switching between historical 2025 peak-harvest replay dates (for example `2025-10-15` and `2025-10-22`) and live 2026 operational dates (`2026-12-05`), allowing officers to observe how harvest waves move across villages over time.

---

## System Workflow

```mermaid
flowchart LR
    A[Sentinel-2<br/>NDVI and dNBR] --> P
    B[ERA5<br/>Weather Reanalysis] --> P
    C[NASA FIRMS<br/>Thermal Hotspots and FRP] --> P
    P[Data Pipeline and ML] --> D
    D[(Supabase<br/>PostgreSQL + PostGIS)] --> E[FastAPI<br/>/api/v1]
    X[Economics and<br/>Matching Engine] --> E
    E --> F[Officer<br/>Command Center]
    E --> G[Farmer Portal<br/>EN / HI / PA Voice]
```

1. **Ingest** satellite, weather and fire data for 1,078 villages.
2. **Compute** harvest readiness, expected straw tonnage, ₹/acre returns and burn severity, each with a visible formula.
3. **Serve** date-aware GeoJSON and burn alerts through the FastAPI backend.
4. **Act**: officers dispatch machinery and verify burns; farmers receive a spoken, localized plan.

---

## Data and Scientific Pipeline

**Coverage:** 1,078 villages in Sangrur (`PB-SNG-*`, for example Kalian `PB-SNG-039389` and Jalwana `PB-SNG-039388`) and Tarn Taran (`PB-TRT-*`), Punjab.

| Source | Usage |
|---|---|
| **Sentinel-2: NDVI** | Time-series tracking of crop senescence and harvest readiness |
| **Sentinel-2: dNBR** | Differenced Normalized Burn Ratio for post-fire burn scar verification |
| **ERA5 reanalysis** | Temperature, precipitation, soil moisture and wind data to forecast harvest windows and smoke dispersion risk |
| **NASA FIRMS** | Satellite thermal hotspots and Fire Radiative Power (FRP) for active fire detection |
| **Supabase PostGIS** | Village boundaries and centroids, multi-date agronomic telemetry, `expected_straw_tonnes`, `harvest_date`, machinery and baler fleet availability, and burn alerts |

Data ingestion and processing code lives in `data_pipeline/`, and modelling code lives in `ml/`.

### Dual-Source Burn Verification

A thermal hotspot alone can be a false alarm, while a burn scar alone is retrospective. Requiring both FIRMS and dNBR signals gives officers confirmed, defensible evidence and filters false positives.

---

## Economics and Matching Engine

The `src/residue_compass_economics` package powers the farmer-facing economics and the logistics matching. It is built on the Python standard library, so its tests and demo run without external dependencies.

### Capabilities

1. **Comparative economic decisions:** evaluates **KEEP** (in-situ incorporation), **SELL** (ex-situ collection) and **FEED** (livestock fodder) on a consistent net INR per tonne basis.
2. **Break-even and price bands:** computes the buyer offer price at which selling beats the best on-farm alternative, with low and high recommended price ranges.
3. **What-if sensitivity:** recalculates recommendations under changes in diesel price, transport distance, baling rate and fodder value.
4. **Spatio-temporal matching:** greedily assigns villages to buyers, balers and trucks under 12 hard operational constraints.
5. **Impact estimation:** accounts for contracted biomass diverted from burning and farmer net revenue, without asserting unverified air quality claims.
6. **Stress testing:** audits robustness across fuel spikes, subsidy shifts, market crashes and long-haul distances.

### Economic Formulas

All comparisons use a consistent **INR per metric tonne** basis.

```text
Net Value (option) = Gross Benefit (option) - Incurred Costs (option)

KEEP:  Net Keep = (Nutrient Replacement Value + Soil Carbon/Moisture Benefit)
                  - Super Seeder / Tractor Pass Cost

SELL:  Seller Costs = Baling Cost + Loading Cost + (Distance_km x Transport Rate)
       Net Sell     = Offered Price - Seller Costs

FEED:  Feed Costs = Chopping / Urea Treatment Cost + Local Handling Cost
       Net Feed   = Local Fodder Market Price - Feed Costs

Break-Even Price = max(Net Keep, Net Feed) + Seller Costs
```

Default agronomic values per tonne of straw for KEEP: 6 kg N (INR 36), 1.5 kg P2O5 (INR 44.25), 15 kg K2O (INR 510), 1.2 kg S (INR 18), plus a soil benefit of INR 350, less incorporation cost of INR 520, giving about INR 438.25 per tonne net.

### Matching Constraints

The matching engine is deterministic and respects 12 hard constraints:

1. Village allocation does not exceed forecast straw supply
2. Delivery does not exceed buyer remaining capacity
3. Daily booking does not exceed baler rated capacity
4. Daily booking does not exceed truck hauling capacity
5. Resources must be active and operational
6. Pickup date is on or after harvest date
7. Pickup date is on or before the collection deadline (wheat sowing cut-off)
8. No double-booking of a machine on a given date
9. Pickup date is on or before buyer offer expiry
10. All referenced entities must be valid and present
11. Partially fulfilled lots are accounted for exactly
12. Fixed tie-breaking by entity ID gives identical outputs on identical inputs

### Transparency Notice

Records in `sample_data.py` and the `examples/` directory are **synthetic benchmarks** marked `is_simulated: true`. Diversion figures are reported as estimates based on contracted bookings. Air quality or emissions reductions are not claimed as verified without delivery receipts or satellite burn verification.

---

## Architecture

| Layer | Technology |
|---|---|
| **Frontend** | React + Vite, Tailwind CSS, Leaflet with GeoJSON overlays, Web Speech / localized TTS engine, high-contrast minimalist UI with a unified floating `?` help guide |
| **Backend** | Python FastAPI (uvicorn), pydantic-settings, SQLAlchemy with PostGIS geospatial queries |
| **Security** | JWT authentication with role-based access, strict CORS configuration, `DEMO_MODE` for demonstrations |
| **Database** | Supabase PostgreSQL with PostGIS |
| **Deployment** | Docker Compose (production and development files), Caddy reverse proxy configuration, Render blueprint (`render.yaml`), GitHub Actions workflows |

**Supported roles:** District Officer, Farmer and Biomass Buyer.

---

## API Reference

Base path: `/api/v1`

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/v1/health` | Backend and Supabase database health status |
| `GET` | `/api/v1/villages/geojson?as_of=YYYY-MM-DD` | All 1,078 village GeoJSON features with telemetry and harvest status for the selected date |
| `GET` | `/api/v1/burn-alerts?as_of=YYYY-MM-DD` | Date-filtered FIRMS + dNBR burn alerts and verification statuses |

**Example**

```bash
curl "http://localhost:8000/api/v1/villages/geojson?as_of=2025-10-22"
```

---

## Repository Structure

```text
.
├── .github/workflows/        # CI workflows
├── backend/                  # FastAPI service (auth, GeoJSON, burn alerts, PostGIS queries)
├── frontend/                 # React + Vite application (officer and farmer portals)
├── data_pipeline/            # Satellite, weather and fire data processing
├── ml/                       # Machine learning and prediction code
├── src/
│   └── residue_compass_economics/
│       ├── config.py         # Agronomic baselines and economic defaults
│       ├── schemas.py        # Validated data contracts
│       ├── economics.py      # KEEP / SELL / FEED and break-even calculations
│       ├── matching.py       # 12-constraint matching engine
│       ├── impact.py         # Biomass diversion and net revenue estimation
│       ├── validation.py     # Entity audits and stress tests
│       ├── service.py        # Public service API
│       ├── router.py         # Router adapter for FastAPI
│       └── sample_data.py    # Synthetic benchmark datasets
├── tests/                    # Unit and integration tests
├── examples/                 # Offline demo script and sample payloads
├── docs/                     # Architecture, integration contract, assumptions, algorithms
├── docker-compose.yml        # Production compose configuration
├── docker-compose.dev.yml    # Development compose configuration
├── Caddyfile                 # Reverse proxy configuration
├── render.yaml               # Render deployment blueprint
├── pyproject.toml            # Python package configuration
└── .env.example              # Environment variable template
```

Further documentation is available in `docs/`: `architecture.md`, `integration_contract.md`, `assumptions_and_limits.md` and `algorithm_explanations.md`.

---

## Getting Started

### Prerequisites

- Python 3.11 or later
- Node.js 18 or later
- A Supabase project with PostGIS enabled
- Docker (optional, for containerized setup)

### 1. Clone the repository

```bash
git clone https://github.com/vaishnaviasati21/sunehri.git
cd sunehri
cp .env.example .env             # fill in your values
```

### 2. Option A: Docker

```bash
# Development
docker compose -f docker-compose.dev.yml up --build

# Production-style
docker compose up --build
```

### 3. Option B: Run services manually

**Backend**

```bash
cd backend
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -e ..                # or install the backend dependencies listed in the repo
uvicorn app.main:app --reload
```

The API is served at `http://localhost:8000`. Verify the database connection with `GET /api/v1/health`.

**Frontend**

```bash
cd frontend
npm install
npm run dev
```

### 4. Application routes

| Portal | Route |
|---|---|
| Officer Command Center | `/officer` |
| Village Directory | `/officer/villages` |
| Burn Verification | `/officer/burn` |
| Farmer Advisory | `/farmer` |

With `DEMO_MODE` enabled, the demo officer account `officer@residuecompass.in` can be used to sign in.

### 5. Economics engine demo (offline)

```bash
python examples/run_demo.py
```

The demo loads synthetic villages, buyers, balers and trucks; computes KEEP / SELL / FEED decisions; runs a what-if scenario, the matching engine and stress tests; and writes JSON results to `outputs/`.

---

## Configuration

**Root `.env` and `backend/.env`** (see `.env.example`)

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Supabase PostgreSQL + PostGIS connection string |
| `SECRET_KEY` | JWT signing secret |
| `DEMO_MODE` | Enables demo credentials for demonstrations |
| `CORS_ORIGINS` | Allowed frontend origins |

**`frontend/.env`**

| Variable | Purpose |
|---|---|
| `VITE_API_BASE_URL` | Backend base URL |
| `VITE_USE_MOCK_FILL` | Set to `false` to use live data instead of mock fill |
| `VITE_SHOW_API_HINTS` | Set to `false` to hide API hints in the UI |

> **Note:** Never commit real secrets. Keep all `.env` files listed in `.gitignore`.

---

## Testing

Run the economics and matching test suite with Python's built-in runner:

```bash
python -m unittest discover tests -v
```

The suite contains 24 deterministic tests covering economics calculations, matching constraints, impact accounting, validation and end-to-end integration.

---

## Scalability

SUNEHRI is built on globally available datasets (Sentinel-2, ERA5, FIRMS) and standard village GeoJSON boundaries. By design, extending coverage from the current 1,078 villages to all 12,000+ villages of Punjab, or to Haryana and Uttar Pradesh, requires no code changes, only additional boundary and telemetry data.

---

## Sustainability Impact

| Dimension | Contribution |
|---|---|
| **Clean air** | Pre-harvest prediction and machinery matching aim to prevent fires rather than punish them; smoke dispersion risk is modelled from ERA5 wind data |
| **Soil health** | Advisory emphasizes in-situ incorporation with the Happy Seeder, protecting soil microbes and organic carbon |
| **Farmer livelihoods** | The ₹/acre comparison shows the economic return of alternatives to burning |
| **Climate** | Avoiding open-field burning reduces carbon emissions released from residue |
| **Trust and inclusion** | `ƒx` transparency and Punjabi/Hindi voice make AI accessible and auditable for low-literacy users |
| **Governance** | Dual-source burn verification (FIRMS + dNBR) gives officers scientific proof and filters false alarms |

---

<div align="center">

**Golden Harvests. Clear Skies.**

</div>