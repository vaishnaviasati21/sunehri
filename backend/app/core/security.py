"""
JWT creation + verification (PyJWT), token revocation via Redis denylist,
password hashing, password strength policy, and PII masking.
"""
from __future__ import annotations

import logging
import re
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional

import jwt
from passlib.context import CryptContext

from app.core.config import settings, validate_security_config

logger = logging.getLogger("security")

_pwd_ctx = CryptContext(schemes=["bcrypt"], deprecated="auto")
# Pre-computed dummy hash for constant-time unknown-user login verification
_DUMMY_HASH = _pwd_ctx.hash("sunehri_constant_time_dummy_pw_99")

# In-memory fallback denylist when Redis is unavailable (e.g. unit tests)
_REVOKED_LOCAL: dict[str, float] = {}


def _redis_client():
    try:
        import redis  # type: ignore
        return redis.Redis.from_url(settings.REDIS_URL, decode_responses=True, socket_connect_timeout=1)
    except Exception:
        return None


# ── Password & PII helpers ────────────────────────────────────────────────

def hash_password(plain: str) -> str:
    return _pwd_ctx.hash(plain)


def verify_password(plain: str, hashed: Optional[str]) -> bool:
    if not hashed:
        _pwd_ctx.verify(plain, _DUMMY_HASH)
        return False
    try:
        return _pwd_ctx.verify(plain, hashed)
    except Exception:
        _pwd_ctx.verify(plain, _DUMMY_HASH)
        return False


def constant_time_dummy_verify(plain: str) -> None:
    """Perform a full bcrypt verification when user lookup misses."""
    _pwd_ctx.verify(plain, _DUMMY_HASH)


def validate_password_strength(password: str) -> Optional[str]:
    """Return error message if password violates policy, else None."""
    if len(password) < 8:
        return "Password must be at least 8 characters long."
    if not re.search(r"[A-Za-z]", password) or not re.search(r"\d", password):
        return "Password must include at least one letter and one digit."
    return None


def mask_phone(phone: Optional[str]) -> str:
    """Mask phone number for safe logging (e.g. +919876543210 -> +91******3210)."""
    if not phone:
        return "***"
    s = phone.strip()
    if len(s) <= 4:
        return "****"
    return f"{s[:3]}{'*' * max(2, len(s) - 7)}{s[-4:]}"


# ── Token helpers ─────────────────────────────────────────────────────────

def _build_token(data: dict, token_type: str, expires_delta: timedelta) -> str:
    validate_security_config()
    now = datetime.now(timezone.utc)
    to_encode = data.copy()
    to_encode.update({
        "iss": settings.JWT_ISSUER,
        "aud": settings.JWT_AUDIENCE,
        "jti": str(uuid.uuid4()),
        "iat": now,
        "exp": now + expires_delta,
        "token_type": token_type,
    })
    return jwt.encode(to_encode, settings.SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


def create_access_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    delta = expires_delta or timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    return _build_token(data, "access", delta)


def create_refresh_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    delta = expires_delta or timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)
    return _build_token(data, "refresh", delta)


def revoke_token(payload: dict) -> None:
    """Add token JTI to Redis denylist until its expiry."""
    jti = payload.get("jti")
    if not jti:
        return
    exp = payload.get("exp")
    now_ts = time.time()
    ttl = int(max(1, (float(exp) - now_ts))) if exp else settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60
    client = _redis_client()
    if client is not None:
        try:
            client.setex(f"sunehri:revoked:{jti}", ttl, "1")
            return
        except Exception:
            pass
    _REVOKED_LOCAL[jti] = now_ts + ttl


def is_token_revoked(jti: Optional[str]) -> bool:
    if not jti:
        return False
    client = _redis_client()
    if client is not None:
        try:
            if client.exists(f"sunehri:revoked:{jti}"):
                return True
        except Exception:
            pass
    exp_ts = _REVOKED_LOCAL.get(jti)
    if exp_ts is not None:
        if exp_ts > time.time():
            return True
        _REVOKED_LOCAL.pop(jti, None)
    return False


def _decode_token(token: str, expected_type: Optional[str] = None) -> Optional[dict]:
    validate_security_config()
    try:
        payload = jwt.decode(
            token,
            settings.SECRET_KEY,
            algorithms=[settings.JWT_ALGORITHM],
            issuer=settings.JWT_ISSUER,
            audience=settings.JWT_AUDIENCE,
        )
    except jwt.PyJWTError:
        return None
    if expected_type and payload.get("token_type") != expected_type:
        return None
    if is_token_revoked(payload.get("jti")):
        return None
    return payload


def decode_access_token(token: str) -> Optional[dict]:
    return _decode_token(token, expected_type="access")


def decode_refresh_token(token: str) -> Optional[dict]:
    return _decode_token(token, expected_type="refresh")
