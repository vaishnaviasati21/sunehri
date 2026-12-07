"""
Root FastAPI application.

Mounts all v1 routers and sets up:
  - CORS (explicit origins required; "*" is never accepted)
  - Structured exception handler for validation errors
  - Startup security validation
  - Health endpoint that returns 503 when the database is unavailable
"""
import logging
import time
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse
from sqlalchemy import text

from app.adapters.providers import BoundaryValidationError, ProviderUnavailableError
from app.core.config import get_allowed_origins, is_production, settings, validate_security_config
from app.core.db import engine
from app.core.deps import require_role
from app.core.logging_config import configure_logging
from app.core.middleware import MaxBodySizeMiddleware, RequestIDMiddleware, SecurityHeadersMiddleware
from app.services.self_heal import start_background_self_heal, sync_real_data

# Routers
from app.api.v1 import (
    auth,
    burns,
    buyers,
    dashboard,
    decisions,
    demo,
    forecasts,
    jobs,
    matches,
    meta,
    notifications,
    villages,
)

configure_logging()
logger = logging.getLogger("main")

if settings.SENTRY_DSN:
    try:
        import sentry_sdk  # type: ignore
        sentry_sdk.init(dsn=settings.SENTRY_DSN, traces_sample_rate=0.1)
    except ImportError:
        logger.warning("SENTRY_DSN set but sentry_sdk is not installed.")


@asynccontextmanager
async def lifespan(app: FastAPI):
    validate_security_config()
    start_background_self_heal()
    mode = "DEMO" if settings.DEMO_MODE else "PRODUCTION"
    logger.info("=" * 60)
    logger.info(" Sunehri API  –  mode: %s", mode)
    logger.info(" Docs: http://127.0.0.1:8000/docs")
    logger.info("=" * 60)
    yield
    engine.dispose()


_IS_PROD = is_production()

app = FastAPI(
    title="Sunehri API",
    version="1.0.0",
    description=(
        "API for the Sunehri paddy-straw management platform.\n\n"
        "**Roles**: officer (full access) · farmer (own village) · buyer (own matches)\n\n"
        "**Demo mode**: set `DEMO_MODE=true` to enable `/api/v1/demo/*` endpoints."
    ),
    docs_url=None if _IS_PROD else "/docs",
    redoc_url=None if _IS_PROD else "/redoc",
    openapi_url=None if _IS_PROD else "/openapi.json",
    lifespan=lifespan,
)

# ── CORS ──────────────────────────────────────────────────────────────────
# Strict origin list from ALLOWED_ORIGINS / CORS_ORIGINS; "*" is never accepted in production.
origins = get_allowed_origins()
if not origins or origins == ["*"]:
    logger.warning(
        "ALLOWED_ORIGINS / CORS_ORIGINS is '*' or empty – browser requests will be rejected "
        "unless DEMO_MODE=true and ENVIRONMENT!=production."
    )
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Request-ID"],
)
app.add_middleware(MaxBodySizeMiddleware)
app.add_middleware(SecurityHeadersMiddleware)
app.add_middleware(RequestIDMiddleware)
if not settings.DEMO_MODE and settings.ALLOWED_HOSTS.strip() not in ("", "*"):
    hosts = [h.strip() for h in settings.ALLOWED_HOSTS.split(",") if h.strip()]
    if hosts:
        app.add_middleware(TrustedHostMiddleware, allowed_hosts=hosts)

# ── Routers ───────────────────────────────────────────────────────────────
PREFIX = "/api/v1"

app.include_router(auth.router,          prefix=PREFIX)
app.include_router(villages.router,      prefix=PREFIX, tags=["villages"])
app.include_router(forecasts.router,     prefix=PREFIX, tags=["forecast"])
app.include_router(decisions.router,     prefix=PREFIX)
app.include_router(matches.router,       prefix=PREFIX)
app.include_router(burns.router,         prefix=PREFIX, tags=["burn-events"])
app.include_router(buyers.router,        prefix=PREFIX)
app.include_router(notifications.router, prefix=PREFIX)
app.include_router(jobs.router,          prefix=PREFIX)
app.include_router(demo.router,          prefix=PREFIX)
app.include_router(dashboard.router,     prefix=PREFIX)
app.include_router(meta.router,          prefix=PREFIX)


# ── Health ────────────────────────────────────────────────────────────────
@app.get("/api/v1/health", tags=["meta"])
def health():
    """
    Returns 200 when the service is healthy, **503** when the database is
    unavailable.  Suitable as a Kubernetes/Docker liveness + readiness probe.
    """
    db_status = "ok"
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
    except Exception:
        db_status = "down"

    body = {
        "status":    "ok" if db_status == "ok" else "degraded",
        "database":  db_status,
        "demo_mode": settings.DEMO_MODE,
        "version":   "1.0.0",
    }
    if db_status != "ok":
        return JSONResponse(status_code=503, content=body)
    return body


@app.get("/api/v1/ready", tags=["meta"])
def readiness():
    """
    Deep readiness probe: checks database, Redis, ML model availability
    (when DEMO_MODE=false), and minimum ingested village count.
    """
    checks: dict[str, str] = {}
    ready = True

    # 1. Database + minimum village data
    min_villages = 1 if settings.DEMO_MODE else 1078
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
            v_count = conn.execute(text("SELECT COUNT(*) FROM villages")).scalar_one()
        checks["database"] = "ok"
        if int(v_count) < min_villages:
            checks["data"] = f"insufficient ({v_count} < {min_villages})"
            ready = False
        else:
            checks["data"] = f"ok ({v_count} villages)"
    except Exception as exc:
        checks["database"] = f"down ({type(exc).__name__})"
        checks["data"] = "unknown"
        ready = False

    # 2. Redis
    try:
        import redis  # type: ignore
        r = redis.Redis.from_url(settings.REDIS_URL, socket_connect_timeout=1)
        if r.ping():
            checks["redis"] = "ok"
        else:
            checks["redis"] = "down"
            ready = False
    except Exception as exc:
        checks["redis"] = f"down ({type(exc).__name__})"
        ready = False

    # 3. ML models (only required when DEMO_MODE=false)
    if settings.DEMO_MODE:
        checks["models"] = "skipped (demo_mode)"
    else:
        try:
            import ml.predict as mlp
            mlp._load_caches()
            if mlp._HARVEST_ARTIFACT and mlp._STRAW_ARTIFACT and mlp._BURN_ARTIFACT:
                checks["models"] = "ok"
            else:
                checks["models"] = "missing_artifacts"
                ready = False
        except Exception as exc:
            checks["models"] = f"error ({type(exc).__name__})"
            ready = False

    payload = {"status": "ready" if ready else "not_ready", "checks": checks, "demo_mode": settings.DEMO_MODE}
    if not ready:
        return JSONResponse(status_code=503, content=payload)
    return payload


@app.post("/api/v1/admin/sync-real-data", tags=["meta"])
def admin_sync_real_data(_user: dict = Depends(require_role("officer"))):
    """Idempotently purge Sample Village rows and sync real 1,078-village satellite & ML data."""
    return sync_real_data()


_START_TIME = time.time()


@app.get("/metrics", include_in_schema=False)
def metrics():
    if not settings.ENABLE_METRICS:
        return JSONResponse(status_code=404, content={"detail": "Metrics disabled"})
    uptime = round(time.time() - _START_TIME, 2)
    body = (
        "# HELP sunehri_uptime_seconds Process uptime in seconds\n"
        "# TYPE sunehri_uptime_seconds gauge\n"
        f"sunehri_uptime_seconds {uptime}\n"
    )
    return PlainTextResponse(body, media_type="text/plain; version=0.0.4")


@app.exception_handler(ProviderUnavailableError)
async def _provider_unavailable_handler(_request: Request, exc: ProviderUnavailableError):
    return JSONResponse(
        status_code=503,
        content={"detail": {"error": {"code": "PROVIDER_UNAVAILABLE", "message": str(exc), "field": None}}},
    )


@app.exception_handler(BoundaryValidationError)
async def _boundary_validation_handler(_request: Request, exc: BoundaryValidationError):
    return JSONResponse(
        status_code=422,
        content={"detail": {"error": {"code": "VALIDATION_ERROR", "message": str(exc), "field": exc.field}}},
    )


# ── Global error handler for Pydantic validation ──────────────────────────
@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    errors = []
    for e in exc.errors():
        errors.append({
            "field":   ".".join(str(loc) for loc in e["loc"]),
            "message": e["msg"],
            "type":    e["type"],
        })
    return JSONResponse(
        status_code=422,
        content={"detail": {"error": {
            "code":    "VALIDATION_ERROR",
            "message": "One or more fields failed validation.",
            "fields":  errors,
        }}},
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(_request: Request, exc: Exception):
    logger.exception("Unhandled server exception: %s", type(exc).__name__)
    return JSONResponse(
        status_code=500,
        content={"detail": {"error": {
            "code":    "INTERNAL_SERVER_ERROR",
            "message": "An unexpected internal error occurred.",
            "field":   None,
        }}},
    )
