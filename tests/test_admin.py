import uuid
import pytest

from admin.route import ADMIN_REFRESH_COOKIE_NAME
from security import jwt as jwt_mod
from users.model import User


def _set_client_refresh_cookie(client, token: str | None) -> None:
    """Replace the AsyncClient cookie jar cleanly without per-request cookies= deprecation warnings."""
    client.cookies.clear()
    if token:
        client.cookies.set(ADMIN_REFRESH_COOKIE_NAME, token)


@pytest.fixture
async def seeded_test_users(db_session):
    suffix = uuid.uuid4().hex[:8]
    admin_pw = "SuperAdminPass123!"
    user_pw = "UserPass123!"

    admin = User(
        username=f"test_admin_{suffix}",
        password_hash=jwt_mod.hash_password(admin_pw),
        userrole="admin",
    )
    regular = User(
        username=f"test_user_{suffix}",
        password_hash=jwt_mod.hash_password(user_pw),
        userrole="user",
    )
    db_session.add(admin)
    db_session.add(regular)
    await db_session.commit()
    await db_session.refresh(admin)
    await db_session.refresh(regular)
    return admin, admin_pw, regular, user_pw


async def test_admin_login_success_and_failures(client, seeded_test_users, redis_client):
    admin, admin_pw, regular, user_pw = seeded_test_users
    uid = str(admin.userid)

    try:
        res = await client.post("/admin/login", json={"username": admin.username, "password": admin_pw})
        assert res.status_code == 200
        data = res.json()
        assert data["username"] == admin.username
        assert data["role"] == "admin"
        assert data["token_type"] == "bearer"
        assert "refresh_token" not in data

        set_cookie_header = res.headers.get("set-cookie", "").lower()
        assert "httponly" in set_cookie_header
        assert "path=/admin" in set_cookie_header
        assert "samesite=lax" in set_cookie_header

        refresh_cookie = res.cookies.get(ADMIN_REFRESH_COOKIE_NAME)
        assert refresh_cookie
        refresh_payload = jwt_mod.decode_token(refresh_cookie, expected_type="refresh")
        assert await redis_client.get(f"refresh_jti:{refresh_payload['jti']}") == uid

        bad_pw = await client.post("/admin/login", json={"username": admin.username, "password": "WrongPassword!"})
        assert bad_pw.status_code == 401

        unknown = await client.post(
            "/admin/login",
            json={"username": f"nobody_{uuid.uuid4().hex[:6]}", "password": "WrongPassword!"},
        )
        assert unknown.status_code == 401

        non_admin = await client.post("/admin/login", json={"username": regular.username, "password": user_pw})
        assert non_admin.status_code == 403
    finally:
        client.cookies.clear()
        await jwt_mod.revoke_all_user_refresh_jtis(uid)


async def test_admin_refresh_rotation_and_replay_revocation(client, seeded_test_users, db_session, redis_client):
    admin, admin_pw, _, _ = seeded_test_users
    uid = str(admin.userid)

    try:
        res1 = await client.post("/admin/login", json={"username": admin.username, "password": admin_pw})
        assert res1.status_code == 200, res1.text
        c1 = res1.cookies.get(ADMIN_REFRESH_COOKIE_NAME)
        login1 = res1.json()
        client.cookies.clear()

        res2 = await client.post("/admin/login", json={"username": admin.username, "password": admin_pw})
        assert res2.status_code == 200, res2.text
        c2 = res2.cookies.get(ADMIN_REFRESH_COOKIE_NAME)
        assert c1 and c2 and c1 != c2
        client.cookies.clear()

        _set_client_refresh_cookie(client, c1)
        refreshed = await client.post("/admin/refresh")
        assert refreshed.status_code == 200
        c_rotated = refreshed.cookies.get(ADMIN_REFRESH_COOKIE_NAME)
        assert c_rotated and c_rotated != c1
        client.cookies.clear()

        # Replaying consumed refresh cookie fails (401) and revokes ALL sessions in real Redis
        _set_client_refresh_cookie(client, c1)
        replay = await client.post("/admin/refresh")
        assert replay.status_code == 401
        _set_client_refresh_cookie(client, c2)
        assert (await client.post("/admin/refresh")).status_code == 401
        _set_client_refresh_cookie(client, c_rotated)
        assert (await client.post("/admin/refresh")).status_code == 401
        client.cookies.clear()

        wrong_type = await client.post("/admin/refresh", json={"refresh_token": login1["access_token"]})
        assert wrong_type.status_code == 401
        client.cookies.clear()

        # Demoted admin rejected with 403 on refresh
        fresh_res = await client.post("/admin/login", json={"username": admin.username, "password": admin_pw})
        assert fresh_res.status_code == 200, fresh_res.text
        fresh_cookie = fresh_res.cookies.get(ADMIN_REFRESH_COOKIE_NAME)
        client.cookies.clear()
        admin.userrole = "user"
        await db_session.commit()
        _set_client_refresh_cookie(client, fresh_cookie)
        demoted = await client.post("/admin/refresh")
        assert demoted.status_code == 403
    finally:
        client.cookies.clear()
        await jwt_mod.revoke_all_user_refresh_jtis(uid)


async def test_admin_logout_and_me(client, seeded_test_users, redis_client, user_headers):
    admin, admin_pw, _, _ = seeded_test_users
    uid = str(admin.userid)

    try:
        res1 = await client.post("/admin/login", json={"username": admin.username, "password": admin_pw})
        assert res1.status_code == 200, res1.text
        login1 = res1.json()
        c1 = res1.cookies.get(ADMIN_REFRESH_COOKIE_NAME)
        client.cookies.clear()

        res2 = await client.post("/admin/login", json={"username": admin.username, "password": admin_pw})
        assert res2.status_code == 200, res2.text
        c2 = res2.cookies.get(ADMIN_REFRESH_COOKIE_NAME)
        client.cookies.clear()
        headers = {"Authorization": f"Bearer {login1['access_token']}"}

        assert (await client.get("/admin/me")).status_code == 401
        me = await client.get("/admin/me", headers=headers)
        assert me.status_code == 200
        assert me.json()["admin"]["username"] == admin.username
        assert (await client.get("/admin/me", headers=user_headers)).status_code == 403

        assert (await client.post("/admin/logout", json={}, headers=headers)).status_code == 400

        other_refresh = jwt_mod.create_refresh_token({"sub": "999999", "role": "admin"})
        assert (await client.post("/admin/logout", json={"refresh_token": other_refresh}, headers=headers)).status_code == 403

        _set_client_refresh_cookie(client, c1)
        r1 = await client.post("/admin/logout", json={}, headers=headers)
        assert r1.status_code == 200
        assert "max-age=0" in r1.headers.get("set-cookie", "").lower() or "expires=" in r1.headers.get("set-cookie", "").lower()
        c1_jti = jwt_mod.decode_token(c1, expected_type="refresh")["jti"]
        assert await redis_client.get(f"refresh_jti:{c1_jti}") is None
        client.cookies.clear()

        r_all = await client.post("/admin/logout", json={"all_sessions": True}, headers=headers)
        assert r_all.status_code == 200
        _set_client_refresh_cookie(client, c1)
        assert (await client.post("/admin/refresh")).status_code == 401
        _set_client_refresh_cookie(client, c2)
        assert (await client.post("/admin/refresh")).status_code == 401
        assert (await client.get("/admin/me", headers=headers)).status_code == 401
        assert (await client.get("/knowledge/", headers=headers)).status_code == 401
    finally:
        client.cookies.clear()
        await jwt_mod.revoke_all_user_refresh_jtis(uid)


async def test_admin_login_oversized_passwords(client, seeded_test_users, redis_client):
    admin, _, _, _ = seeded_test_users

    over_72_ascii = await client.post(
        "/admin/login",
        json={"username": admin.username, "password": "a" * 80},
    )
    assert over_72_ascii.status_code == 401

    over_72_utf8 = await client.post(
        "/admin/login",
        json={"username": admin.username, "password": "€" * 25},
    )
    assert over_72_utf8.status_code == 401

    over_72_unknown = await client.post(
        "/admin/login",
        json={"username": f"nobody_{uuid.uuid4().hex[:6]}", "password": "é" * 40},
    )
    assert over_72_unknown.status_code == 401

    over_max_len = await client.post(
        "/admin/login",
        json={"username": admin.username, "password": "a" * 129},
    )
    assert over_max_len.status_code == 422


async def test_admin_change_password_and_session_revocation(client, seeded_test_users, redis_client):
    admin, admin_pw, _, _ = seeded_test_users
    uid = str(admin.userid)
    new_pw = "RotatedStrongPass123!"

    try:
        r1 = await client.post("/admin/login", json={"username": admin.username, "password": admin_pw})
        assert r1.status_code == 200
        login1 = r1.json()
        c1 = r1.cookies.get(ADMIN_REFRESH_COOKIE_NAME)
        client.cookies.clear()

        r2 = await client.post("/admin/login", json={"username": admin.username, "password": admin_pw})
        assert r2.status_code == 200
        c2 = r2.cookies.get(ADMIN_REFRESH_COOKIE_NAME)
        client.cookies.clear()
        headers = {"Authorization": f"Bearer {login1['access_token']}"}

        wrong_curr = await client.post(
            "/admin/change-password",
            json={"current_password": "WrongPassword!", "new_password": new_pw},
            headers=headers,
        )
        assert wrong_curr.status_code == 400

        too_short = await client.post(
            "/admin/change-password",
            json={"current_password": admin_pw, "new_password": "short"},
            headers=headers,
        )
        assert too_short.status_code == 422

        too_many_bytes = await client.post(
            "/admin/change-password",
            json={"current_password": admin_pw, "new_password": "€" * 25},
            headers=headers,
        )
        assert too_many_bytes.status_code == 422

        _set_client_refresh_cookie(client, c1)
        rotated = await client.post(
            "/admin/change-password",
            json={"current_password": admin_pw, "new_password": new_pw},
            headers=headers,
        )
        assert rotated.status_code == 200
        rotated_pair = rotated.json()
        assert rotated_pair["username"] == admin.username
        assert "refresh_token" not in rotated_pair
        c_rotated = rotated.cookies.get(ADMIN_REFRESH_COOKIE_NAME)
        assert c_rotated and c_rotated != c1
        client.cookies.clear()

        # Prior access token is immediately revoked while new access token works
        assert (await client.get("/admin/me", headers=headers)).status_code == 401
        new_headers = {"Authorization": f"Bearer {rotated_pair['access_token']}"}
        assert (await client.get("/admin/me", headers=new_headers)).status_code == 200

        # Prior refresh tokens from other sessions were immediately deleted from Redis
        old_jti2 = jwt_mod.decode_token(c2, expected_type="refresh")["jti"]
        assert await redis_client.get(f"refresh_jti:{old_jti2}") is None

        # Newly issued HttpOnly cookie rotates cleanly (200)
        _set_client_refresh_cookie(client, c_rotated)
        refreshed = await client.post("/admin/refresh")
        assert refreshed.status_code == 200
        c_rotated_2 = refreshed.cookies.get(ADMIN_REFRESH_COOKIE_NAME)
        client.cookies.clear()

        # Replaying revoked c2 refresh cookie returns 401 and revokes active tokens as replay protection
        _set_client_refresh_cookie(client, c2)
        assert (await client.post("/admin/refresh")).status_code == 401
        _set_client_refresh_cookie(client, c_rotated_2)
        assert (await client.post("/admin/refresh")).status_code == 401
        assert (await client.get("/admin/me", headers=new_headers)).status_code == 401
        client.cookies.clear()

        # Old password rejected, new password succeeds
        assert (await client.post("/admin/login", json={"username": admin.username, "password": admin_pw})).status_code == 401
        client.cookies.clear()
        assert (await client.post("/admin/login", json={"username": admin.username, "password": new_pw})).status_code == 200
    finally:
        client.cookies.clear()
        await jwt_mod.revoke_all_user_refresh_jtis(uid)
