import asyncio
import os
from typing import Optional
from fastapi import APIRouter, Body, Depends, HTTPException, Request, Response, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from database.db import get_db
from users.model import User
from users.route import verify_admin_origin
from security.jwt import (
    MAX_BCRYPT_PASSWORD_BYTES,
    verify_password,
    hash_password,
    create_access_token,
    create_refresh_token_with_jti,
    store_refresh_jti,
    consume_refresh_jti,
    revoke_refresh_jti,
    revoke_all_user_refresh_jtis,
    decode_token,
    require_admin,
    RoleChecker,
    AuthError,
)
from security.limiter import limiter, get_real_client_ip

router = APIRouter(prefix="/admin", tags=["Admin"])
IS_PROD = os.getenv("ENV", "dev").lower() == "production"
ADMIN_REFRESH_COOKIE_NAME = "tech101_admin_refresh"

# Pre-computed dummy hash so login timing is identical for existing vs non-existing usernames
_DUMMY_HASH = hash_password("dummy-never-matches")


class AdminAuthRequest(BaseModel):
    username: str = Field(..., min_length=3, max_length=50)
    password: str = Field(..., min_length=6, max_length=128)


class AdminRefreshRequest(BaseModel):
    refresh_token: str = Field(..., min_length=1)


class AdminLogoutRequest(BaseModel):
    refresh_token: Optional[str] = Field(None, min_length=1)
    all_sessions: bool = False


class AdminChangePasswordRequest(BaseModel):
    current_password: str = Field(..., min_length=1, max_length=128)
    new_password: str = Field(..., min_length=12, max_length=72)

    @field_validator("new_password")
    @classmethod
    def validate_utf8_byte_limit(cls, value: str) -> str:
        if len(value.encode("utf-8")) > MAX_BCRYPT_PASSWORD_BYTES:
            raise ValueError("New password cannot exceed 72 UTF-8 bytes")
        return value


class AdminAuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    username: str
    role: str = "admin"


get_admin_user = require_admin


def _set_refresh_cookie(response: Response, refresh_token: str, max_age_seconds: int) -> None:
    """Persist the admin refresh token strictly in an HttpOnly cookie scoped to /admin."""
    response.set_cookie(
        key=ADMIN_REFRESH_COOKIE_NAME,
        value=refresh_token,
        httponly=True,
        secure=IS_PROD,
        samesite="lax",
        path="/admin",
        max_age=max_age_seconds,
    )


def _clear_refresh_cookie(response: Response) -> None:
    """Expire the admin refresh cookie."""
    response.delete_cookie(
        key=ADMIN_REFRESH_COOKIE_NAME,
        httponly=True,
        secure=IS_PROD,
        samesite="lax",
        path="/admin",
    )


def _cookie_error_response(status_code: int, detail: str) -> JSONResponse:
    """Return a JSON error response and expire any stale admin refresh cookie."""
    err_response = JSONResponse(status_code=status_code, content={"detail": detail})
    _clear_refresh_cookie(err_response)
    return err_response


async def _issue_admin_tokens(user: User, response: Response) -> AdminAuthResponse:
    """Issue in-memory access token, store Redis refresh jti, and set HttpOnly refresh cookie."""
    token_data = {"sub": str(user.userid), "username": user.username, "role": user.userrole}
    access_token = create_access_token(data=token_data)
    refresh_token, jti, ttl_seconds = create_refresh_token_with_jti(data=token_data)
    await store_refresh_jti(jti=jti, user_id=str(user.userid), ttl_seconds=ttl_seconds)
    _set_refresh_cookie(response, refresh_token, ttl_seconds)

    return AdminAuthResponse(
        access_token=access_token,
        username=user.username,
        role=user.userrole,
    )


@router.post("/login", response_model=AdminAuthResponse, status_code=status.HTTP_200_OK)
@limiter.limit("5/minute", key_func=get_real_client_ip)
async def admin_login(
    request: Request,
    response: Response,
    payload: AdminAuthRequest,
    db: AsyncSession = Depends(get_db),
):
    """Authenticate admin (5 attempts/min/IP) and set HttpOnly refresh cookie + access token."""
    verify_admin_origin(request)
    result = await db.execute(select(User).where(User.username == payload.username))
    user = result.scalar_one_or_none()

    is_valid = await asyncio.to_thread(
        verify_password, payload.password, user.password_hash if user else _DUMMY_HASH
    )
    if not user or not is_valid:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password",
        )

    if user.userrole != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access restricted: user is not an admin",
        )

    try:
        return await _issue_admin_tokens(user, response)
    except AuthError as e:
        raise HTTPException(status_code=e.status_code, detail=e.message)


@router.post("/refresh", response_model=AdminAuthResponse, status_code=status.HTTP_200_OK)
@limiter.limit("10/minute", key_func=get_real_client_ip)
async def refresh_admin_token(
    request: Request,
    response: Response,
    payload: Optional[AdminRefreshRequest] = Body(default=None),
    db: AsyncSession = Depends(get_db),
):
    """Verify HttpOnly refresh cookie (or fallback payload) via Redis jti rotation and issue a fresh pair."""
    verify_admin_origin(request)
    raw_refresh = request.cookies.get(ADMIN_REFRESH_COOKIE_NAME) or (
        payload.refresh_token if payload else None
    )
    if not raw_refresh:
        return _cookie_error_response(status.HTTP_401_UNAUTHORIZED, "Admin refresh session required")

    try:
        token_payload = decode_token(raw_refresh, expected_type="refresh")
        RoleChecker(["admin"])(token_payload)
        user_id = int(token_payload["sub"])
        jti = token_payload["jti"]
        valid = await consume_refresh_jti(jti=jti, user_id=str(user_id))
    except AuthError as e:
        if e.status_code in (401, 403):
            return _cookie_error_response(e.status_code, e.message)
        raise HTTPException(status_code=e.status_code, detail=e.message)
    except (KeyError, ValueError, TypeError):
        return _cookie_error_response(status.HTTP_401_UNAUTHORIZED, "Invalid refresh token payload")

    if not valid:
        return _cookie_error_response(
            status.HTTP_401_UNAUTHORIZED,
            "Refresh token has been revoked or already used",
        )

    result = await db.execute(select(User).where(User.userid == user_id))
    user = result.scalar_one_or_none()

    if not user or user.userrole != "admin":
        return _cookie_error_response(
            status.HTTP_403_FORBIDDEN,
            "Admin account no longer active or authorized",
        )

    try:
        return await _issue_admin_tokens(user, response)
    except AuthError as e:
        raise HTTPException(status_code=e.status_code, detail=e.message)


@router.post("/logout", status_code=status.HTTP_200_OK)
async def admin_logout(
    request: Request,
    response: Response,
    payload: Optional[AdminLogoutRequest] = Body(default=None),
    admin: dict = Depends(get_admin_user),
):
    """Revoke refresh token cookie (or explicit token / all_sessions) and clear cookie."""
    verify_admin_origin(request)
    user_id = str(admin["sub"])
    try:
        if payload and payload.all_sessions:
            await revoke_all_user_refresh_jtis(user_id)
            _clear_refresh_cookie(response)
            return {"message": "All admin sessions revoked"}

        raw_refresh = request.cookies.get(ADMIN_REFRESH_COOKIE_NAME) or (
            payload.refresh_token if payload else None
        )
        if raw_refresh:
            token_payload = decode_token(raw_refresh, expected_type="refresh")
            if str(token_payload.get("sub")) != user_id:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Token does not belong to current admin")
            jti = token_payload.get("jti")
            if not jti:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Refresh token missing jti claim")
            await revoke_refresh_jti(jti=jti, user_id=user_id)
            _clear_refresh_cookie(response)
            return {"message": "Admin refresh token revoked"}

        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Provide refresh cookie, refresh_token, or set all_sessions=true",
        )
    except AuthError as e:
        raise HTTPException(status_code=e.status_code, detail=e.message)


@router.get("/me", status_code=status.HTTP_200_OK)
async def admin_profile(admin: dict = Depends(get_admin_user)):
    """Return currently authenticated admin claims."""
    return {"admin": admin}


@router.post("/change-password", response_model=AdminAuthResponse, status_code=status.HTTP_200_OK)
@limiter.limit("5/minute", key_func=get_real_client_ip)
async def admin_change_password(
    request: Request,
    response: Response,
    payload: AdminChangePasswordRequest,
    db: AsyncSession = Depends(get_db),
    admin: dict = Depends(get_admin_user),
):
    """Verify current password, rotate the admin's bcrypt hash, revoke old refresh tokens, and set fresh cookie."""
    verify_admin_origin(request)
    try:
        user_id = int(admin["sub"])
    except (KeyError, ValueError, TypeError):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid admin token subject")

    result = await db.execute(select(User).where(User.userid == user_id))
    user = result.scalar_one_or_none()
    if not user or user.userrole != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin account no longer active or authorized",
        )

    is_current_valid = await asyncio.to_thread(verify_password, payload.current_password, user.password_hash)
    if not is_current_valid:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current password is incorrect",
        )

    if payload.current_password == payload.new_password:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="New password must be different from current password",
        )

    user.password_hash = await asyncio.to_thread(hash_password, payload.new_password)
    await db.commit()
    await db.refresh(user)

    try:
        await revoke_all_user_refresh_jtis(str(user.userid))
        return await _issue_admin_tokens(user, response)
    except AuthError as e:
        raise HTTPException(status_code=e.status_code, detail=e.message)
