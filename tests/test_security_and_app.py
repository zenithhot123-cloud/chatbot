import uuid
from datetime import timedelta

import pytest
from starlette.requests import Request

import main as main_mod
from main import validate_production_config
from security import jwt as jwt_mod
from security import limiter as limiter_mod
from users import route as users_route


def _make_request(peer_ip: str = "198.51.100.10", headers: dict | None = None) -> Request:
    raw_headers = [
        (k.lower().encode("latin-1"), v.encode("latin-1"))
        for k, v in (headers or {}).items()
    ]
    scope = {
        "type": "http",
        "method": "GET",
        "path": "/",
        "headers": raw_headers,
        "client": (peer_ip, 12345),
    }
    return Request(scope)


async def test_health_root(client):
    for path in ("/", "/health"):
        res = await client.get(path)
        assert res.status_code == 200
        assert res.headers.get("x-content-type-options") == "nosniff"
        assert res.headers.get("x-frame-options") == "DENY"
        assert res.headers.get("referrer-policy") == "strict-origin-when-cross-origin"
        body = res.json()
        assert body["status"] == "online"
        assert body["service"] == "Tech101 Chatbot API"
        assert body["version"] == "1.0.0"
        assert body["checks"] == {"database": "ok", "redis": "ok"}


def test_validate_production_config():
    valid_secret = "a" * 32
    valid_redis = "redis://127.0.0.1:6379/0"

    with pytest.raises(RuntimeError, match="ALLOWED_ORIGINS"):
        validate_production_config(True, ["*"], valid_secret, valid_redis)
    with pytest.raises(RuntimeError, match="ADMIN_ALLOWED_ORIGINS"):
        validate_production_config(
            True, ["https://tech101.com.np"], valid_secret, valid_redis, ["*"]
        )
    with pytest.raises(RuntimeError, match="JWT_SECRET_KEY"):
        validate_production_config(True, ["https://tech101.com.np"], "too-short", valid_redis)
    with pytest.raises(RuntimeError, match="REDIS_URL"):
        validate_production_config(True, ["https://tech101.com.np"], valid_secret, "")

    validate_production_config(
        True,
        ["https://tech101.com.np", "https://customer.example"],
        valid_secret,
        valid_redis,
        ["https://tech101.com.np"],
    )
    validate_production_config(False, ["*"], "dev-short", "")


async def test_admin_origin_isolation_from_widget_origins(client, monkeypatch):
    monkeypatch.setattr(users_route, "ALLOWED_ORIGINS", ["https://admin.tech101.com", "https://widget-client.com"])
    monkeypatch.setattr(main_mod, "ALLOWED_ORIGINS", ["https://admin.tech101.com", "https://widget-client.com"])
    monkeypatch.setattr(users_route, "ADMIN_ALLOWED_ORIGINS", ["https://admin.tech101.com"])
    monkeypatch.setattr(main_mod, "ADMIN_ALLOWED_ORIGINS", ["https://admin.tech101.com"])

    # Widget-only origin can mint a public session
    pub = await client.post("/public/session", headers={"Origin": "https://widget-client.com"})
    assert pub.status_code == 201

    # Widget-only origin is blocked from admin preflight, login, and knowledge routes
    preflight = await client.options(
        "/admin/login",
        headers={
            "Origin": "https://widget-client.com",
            "Access-Control-Request-Method": "POST",
        },
    )
    assert preflight.status_code == 403

    blocked_login = await client.post(
        "/admin/login",
        json={"username": "admin", "password": "wrongpassword"},
        headers={"Origin": "https://widget-client.com"},
    )
    assert blocked_login.status_code == 403

    blocked_kb = await client.get(
        "/knowledge/",
        headers={"Origin": "https://widget-client.com"},
    )
    assert blocked_kb.status_code == 403


async def test_ui_static_mount_and_cross_origin_widget_headers(client):
    index_res = await client.get("/ui/")
    assert index_res.status_code == 200
    assert "text/html" in index_res.headers.get("content-type", "")

    admin_res = await client.get("/ui/admin.html")
    assert admin_res.status_code == 200
    assert "Tech101 Admin" in admin_res.text

    widget_res = await client.get("/ui/widget.js")
    assert widget_res.status_code == 200
    assert widget_res.headers.get("cross-origin-resource-policy") == "cross-origin"
    assert widget_res.headers.get("x-content-type-options") == "nosniff"


def test_password_hashing_and_verification():
    hashed = jwt_mod.hash_password("SuperSecret123!")
    assert hashed != "SuperSecret123!"
    assert jwt_mod.verify_password("SuperSecret123!", hashed) is True
    assert jwt_mod.verify_password("WrongPassword", hashed) is False

    exact_72 = "a" * 72
    hashed_72 = jwt_mod.hash_password(exact_72)
    assert jwt_mod.verify_password(exact_72, hashed_72) is True

    assert jwt_mod.verify_password("a" * 80, hashed) is False
    assert jwt_mod.verify_password("€" * 25, hashed) is False  # 75 UTF-8 bytes
    assert jwt_mod.verify_password("é" * 40, hashed) is False  # 80 UTF-8 bytes
    assert jwt_mod.verify_password("SuperSecret123!", "not-a-valid-bcrypt-hash") is False

    with pytest.raises(ValueError, match="72 UTF-8 bytes"):
        jwt_mod.hash_password("a" * 73)
    with pytest.raises(ValueError, match="72 UTF-8 bytes"):
        jwt_mod.hash_password("€" * 25)


def test_jwt_create_decode_and_role_checker():
    access = jwt_mod.create_access_token({"sub": "42", "role": "admin"})
    payload = jwt_mod.decode_token(access, expected_type="access")
    assert payload["sub"] == "42"
    assert payload["role"] == "admin"

    with pytest.raises(jwt_mod.InvalidTokenError):
        jwt_mod.decode_token(access, expected_type="refresh")
    with pytest.raises(jwt_mod.InvalidTokenError):
        jwt_mod.decode_token("not.a.valid.jwt")

    expired = jwt_mod.create_access_token({"sub": "42"}, expires_delta=timedelta(seconds=-5))
    with pytest.raises(jwt_mod.TokenExpiredError):
        jwt_mod.decode_token(expired, expected_type="access")

    extracted = jwt_mod.get_current_user(f"Bearer {access}")
    assert extracted["sub"] == "42"
    no_sub = jwt_mod.create_access_token({"role": "admin"})
    with pytest.raises(jwt_mod.InvalidTokenError):
        jwt_mod.get_current_user(no_sub)

    checker = jwt_mod.RoleChecker(["admin"])
    assert checker({"role": "admin"}) is True
    with pytest.raises(jwt_mod.InsufficientPermissionsError):
        checker({"role": "guest"})


async def test_real_redis_refresh_jti_rotation_and_replay_revocation(redis_client):
    test_uid = f"test_jwt_{uuid.uuid4().hex[:8]}"
    _, jti1, ttl1 = jwt_mod.create_refresh_token_with_jti({"sub": test_uid, "role": "admin"})
    _, jti2, ttl2 = jwt_mod.create_refresh_token_with_jti({"sub": test_uid, "role": "admin"})

    try:
        await jwt_mod.store_refresh_jti(jti1, test_uid, ttl1)
        await jwt_mod.store_refresh_jti(jti2, test_uid, ttl2)
        assert await redis_client.get(f"refresh_jti:{jti1}") == test_uid

        # First consumption succeeds (atomic GETDEL one-time rotation)
        assert await jwt_mod.consume_refresh_jti(jti1, test_uid) is True
        assert await redis_client.smembers(f"user_refresh_jtis:{test_uid}") == {jti2}

        # Replaying consumed jti1 fails AND revokes all remaining sessions (jti2)
        assert await jwt_mod.consume_refresh_jti(jti1, test_uid) is False
        assert await redis_client.smembers(f"user_refresh_jtis:{test_uid}") == set()
        assert await redis_client.get(f"refresh_jti:{jti2}") is None

        # Direct single revoke
        await jwt_mod.store_refresh_jti(jti2, test_uid, ttl2)
        await jwt_mod.revoke_refresh_jti(jti2, test_uid)
        assert await redis_client.get(f"refresh_jti:{jti2}") is None
        assert await redis_client.smembers(f"user_refresh_jtis:{test_uid}") == set()
    finally:
        await jwt_mod.revoke_all_user_refresh_jtis(test_uid)


def test_real_client_ip_and_rate_limit_keys():
    # Uses real TRUSTED_PROXY_IPS configured in .env (127.0.0.1,::1)
    untrusted_req = _make_request("203.0.113.5", {"X-Forwarded-For": "1.1.1.1"})
    assert limiter_mod.get_real_client_ip(untrusted_req) == "203.0.113.5"

    # Trusted proxy (127.0.0.1) walks XFF right-to-left skipping trusted hops
    proxied_req = _make_request("127.0.0.1", {"X-Forwarded-For": "9.9.9.9, 198.51.100.77, 127.0.0.1"})
    assert limiter_mod.get_real_client_ip(proxied_req) == "198.51.100.77"

    cf_req = _make_request("127.0.0.1", {"CF-Connecting-IP": "198.51.100.88"})
    assert limiter_mod.get_real_client_ip(cf_req) == "198.51.100.88"
    assert limiter_mod.get_ip_rate_key(cf_req) == "ip:198.51.100.88"

    guest_jwt = jwt_mod.create_access_token({"sub": "guest_abc123", "role": "guest"})
    auth_req = _make_request("127.0.0.1", {"Authorization": f"Bearer {guest_jwt}", "X-Real-IP": "198.51.100.99"})
    assert limiter_mod.get_guest_or_ip(auth_req) == "guest_abc123"
    bad_auth_req = _make_request("127.0.0.1", {"Authorization": "Bearer invalid", "X-Real-IP": "198.51.100.99"})
    assert limiter_mod.get_guest_or_ip(bad_auth_req) == "198.51.100.99"


async def test_openapi_routes_and_real_redis_rate_limit_enforcement(client):
    openapi = await client.get("/openapi.json")
    assert openapi.status_code == 200
    paths = openapi.json()["paths"]
    for expected in (
        "/public/session",
        "/public/chat",
        "/public/chat/stream",
        "/public/chat/history",
        "/knowledge/",
        "/admin/login",
        "/admin/refresh",
        "/admin/logout",
        "/admin/me",
        "/admin/change-password",
    ):
        assert expected in paths

    # Real SlowAPI + real Redis moving-window enforcement (5/minute on /public/session)
    ip_headers = {"X-Forwarded-For": "198.51.100.200"}
    for _ in range(5):
        resp = await client.post("/public/session", headers=ip_headers)
        assert resp.status_code == 201
    limited = await client.post("/public/session", headers=ip_headers)
    assert limited.status_code == 429
