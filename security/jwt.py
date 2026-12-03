import asyncio
import logging
import os
import time
import uuid
from datetime import datetime, timezone, timedelta
from typing import Optional, List, Tuple
import bcrypt
import jwt
import redis.asyncio as aioredis
from dotenv import load_dotenv
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

load_dotenv()

logger = logging.getLogger("tech101.security")

# JWT Configuration
SECRET_KEY: str = os.getenv("JWT_SECRET_KEY") or os.getenv("SECRET_KEY") or ""
if not SECRET_KEY:
    raise RuntimeError("JWT_SECRET_KEY not found in environment (.env)")
ALGORITHM: str = os.getenv("JWT_ALGORITHM", "HS256")
ACCESS_TOKEN_EXPIRE_MINUTES: int = int(os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES", 30))
REFRESH_TOKEN_EXPIRE_DAYS: int = int(os.getenv("REFRESH_TOKEN_EXPIRE_DAYS", 7))
REDIS_URL: str = os.getenv("REDIS_URL", "").strip()

_redis_clients: dict[int, aioredis.Redis] = {}


def get_optional_redis_client() -> Optional[aioredis.Redis]:
    """Return a loop-scoped async Redis client, or None when REDIS_URL is unset."""
    if not REDIS_URL:
        return None
    loop = asyncio.get_running_loop()
    loop_id = id(loop)
    client = _redis_clients.get(loop_id)
    if client is None:
        client = aioredis.from_url(REDIS_URL, decode_responses=True, socket_connect_timeout=2, socket_timeout=2)
        _redis_clients[loop_id] = client
    return client


def _get_redis_client() -> aioredis.Redis:
    """Return a loop-scoped async Redis client for refresh token JTI tracking."""
    client = get_optional_redis_client()
    if client is None:
        raise AuthError("Redis is required for refresh token revocation (REDIS_URL unset)", status_code=503)
    return client


async def close_token_redis() -> None:
    """Close any open async Redis token-store clients on shutdown."""
    for client in list(_redis_clients.values()):
        await client.aclose()
    _redis_clients.clear()


# --- Custom Security Exceptions ---
class AuthError(Exception):
    """Base exception for authentication errors."""
    def __init__(self, message: str, status_code: int = 401):
        super().__init__(message)
        self.message = message
        self.status_code = status_code


class TokenExpiredError(AuthError):
    def __init__(self, message: str = "Token has expired"):
        super().__init__(message, status_code=401)


class InvalidTokenError(AuthError):
    def __init__(self, message: str = "Invalid or corrupted token"):
        super().__init__(message, status_code=401)


class InsufficientPermissionsError(AuthError):
    def __init__(self, message: str = "Forbidden: Insufficient role permissions"):
        super().__init__(message, status_code=403)


# --- 1. Password Hashing ---
MAX_BCRYPT_PASSWORD_BYTES = 72


def hash_password(password: str) -> str:
    """Hash a plain text password using bcrypt (enforcing bcrypt's 72 UTF-8 byte limit)."""
    password_bytes = password.encode("utf-8")
    if len(password_bytes) > MAX_BCRYPT_PASSWORD_BYTES:
        raise ValueError("Password cannot exceed 72 UTF-8 bytes")
    salt = bcrypt.gensalt()
    return bcrypt.hashpw(password_bytes, salt).decode("utf-8")


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify a plain password against a bcrypt hash without raising on >72-byte inputs."""
    password_bytes = plain_password.encode("utf-8")
    hash_bytes = hashed_password.encode("utf-8")
    if len(password_bytes) > MAX_BCRYPT_PASSWORD_BYTES:
        # Preserve constant bcrypt verification timing instead of returning early.
        try:
            bcrypt.checkpw(b"\x00", hash_bytes)
        except ValueError:
            pass
        return False
    try:
        return bcrypt.checkpw(password_bytes, hash_bytes)
    except ValueError:
        return False


# --- 2. Token Creation ---
def create_access_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    """Generate a short-lived JWT access token."""
    to_encode = data.copy()
    now = datetime.now(timezone.utc)
    expire = now + (expires_delta or timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES))
    to_encode.setdefault("iat", now.timestamp())
    to_encode.update({"exp": expire, "type": "access"})
    return jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)


def create_refresh_token_with_jti(
    data: dict, expires_delta: Optional[timedelta] = None
) -> Tuple[str, str, int]:
    """Generate a long-lived JWT refresh token with a unique jti and return (token, jti, ttl_seconds)."""
    to_encode = data.copy()
    delta = expires_delta or timedelta(days=REFRESH_TOKEN_EXPIRE_DAYS)
    expire = datetime.now(timezone.utc) + delta
    jti = str(to_encode.get("jti") or uuid.uuid4())
    to_encode.update({"exp": expire, "type": "refresh", "jti": jti})
    token = jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)
    return token, jti, max(1, int(delta.total_seconds()))


def create_refresh_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    """Generate a long-lived JWT refresh token with a unique jti claim."""
    token, _, _ = create_refresh_token_with_jti(data, expires_delta=expires_delta)
    return token


# --- 3. Redis Refresh Token JTI Revocation Store ---
async def store_refresh_jti(jti: str, user_id: str, ttl_seconds: int) -> None:
    """Persist an active refresh token jti in Redis with TTL matching token expiration."""
    try:
        r = _get_redis_client()
        async with r.pipeline(transaction=True) as pipe:
            pipe.set(f"refresh_jti:{jti}", str(user_id), ex=ttl_seconds)
            pipe.sadd(f"user_refresh_jtis:{user_id}", jti)
            pipe.expire(f"user_refresh_jtis:{user_id}", ttl_seconds)
            await pipe.execute()
    except AuthError:
        raise
    except Exception:
        raise AuthError("Token revocation store unavailable", status_code=503)


async def revoke_refresh_jti(jti: str, user_id: Optional[str] = None) -> None:
    """Revoke a single refresh token jti in Redis."""
    try:
        r = _get_redis_client()
        async with r.pipeline(transaction=True) as pipe:
            pipe.delete(f"refresh_jti:{jti}")
            if user_id is not None:
                pipe.srem(f"user_refresh_jtis:{user_id}", jti)
            await pipe.execute()
    except AuthError:
        raise
    except Exception:
        raise AuthError("Token revocation store unavailable", status_code=503)


async def revoke_all_user_refresh_jtis(user_id: str) -> None:
    """Revoke every active refresh token and prior access tokens belonging to user_id."""
    try:
        r = _get_redis_client()
        set_key = f"user_refresh_jtis:{user_id}"
        jtis = await r.smembers(set_key)
        access_ttl = max(60, ACCESS_TOKEN_EXPIRE_MINUTES * 60)
        async with r.pipeline(transaction=True) as pipe:
            for jti in jtis:
                pipe.delete(f"refresh_jti:{jti}")
            pipe.delete(set_key)
            pipe.set(f"user_tokens_revoked_before:{user_id}", f"{time.time():.6f}", ex=access_ttl)
            await pipe.execute()
    except AuthError:
        raise
    except Exception:
        raise AuthError("Token revocation store unavailable", status_code=503)


async def is_access_token_revoked(user_id: str, iat: object) -> bool:
    """Return True if the access token was issued at or before the user's revocation timestamp."""
    client = get_optional_redis_client()
    if client is None:
        return False
    try:
        revoked_before = await client.get(f"user_tokens_revoked_before:{user_id}")
        if revoked_before is None:
            return False
        if iat is None:
            return True
        return float(iat) <= float(revoked_before)
    except (ValueError, TypeError):
        return True
    except Exception:
        logger.warning("Failed to check access token revocation in Redis for user_id=%s", user_id)
        return False


async def consume_refresh_jti(jti: str, user_id: str) -> bool:
    """
    Atomically consume a refresh token jti (one-time rotation).
    If the jti is missing (already rotated or revoked), revoke all tokens for user_id
    to stop replay attacks and return False.
    """
    try:
        r = _get_redis_client()
        stored_user = await r.getdel(f"refresh_jti:{jti}")
        if stored_user != str(user_id):
            await revoke_all_user_refresh_jtis(str(user_id))
            return False
        await r.srem(f"user_refresh_jtis:{user_id}", jti)
        return True
    except AuthError:
        raise
    except Exception:
        raise AuthError("Token revocation store unavailable", status_code=503)


# --- 4. Token Decoding & Validation ---
def decode_token(token: str, expected_type: Optional[str] = None) -> dict:
    """Decode and validate a JWT token signature and type."""
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        if expected_type and payload.get("type") != expected_type:
            raise InvalidTokenError(f"Invalid token type: expected {expected_type}")
        return payload
    except jwt.ExpiredSignatureError:
        raise TokenExpiredError()
    except jwt.PyJWTError:
        raise InvalidTokenError()


# --- 5. Current User Extractor ---
def get_current_user(token: str) -> dict:
    """Extract and return current user payload from access token (accepts Bearer string or raw token)."""
    if token.startswith("Bearer "):
        token = token.split(" ", 1)[1]
    payload = decode_token(token, expected_type="access")
    if "sub" not in payload:
        raise InvalidTokenError("Missing 'sub' subject claim in token")
    return payload


# --- 6. RBAC (Role-Based Access Control) Checker ---
class RoleChecker:
    """Enforce role permissions (usable as a standalone validator or dependency)."""
    def __init__(self, allowed_roles: List[str]):
        self.allowed_roles = allowed_roles

    def __call__(self, user: dict) -> bool:
        user_role = user.get("role")
        if not user_role or user_role not in self.allowed_roles:
            raise InsufficientPermissionsError(
                f"Access denied. Requires one of roles: {', '.join(self.allowed_roles)}"
            )
        return True


_bearer_scheme = HTTPBearer()
_admin_role_checker = RoleChecker(["admin"])


async def require_admin(
    credentials: HTTPAuthorizationCredentials = Depends(_bearer_scheme),
) -> dict:
    """Shared FastAPI dependency restricting an endpoint strictly to authenticated admins."""
    try:
        user = get_current_user(credentials.credentials)
        _admin_role_checker(user)
        if await is_access_token_revoked(str(user["sub"]), user.get("iat")):
            raise InvalidTokenError("Access token has been revoked")
        return user
    except AuthError as e:
        raise HTTPException(status_code=e.status_code, detail=e.message)
