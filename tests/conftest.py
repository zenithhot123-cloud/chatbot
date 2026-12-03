import uuid
from typing import Dict, List
import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from database.db import eng, get_db
from main import app
from security.jwt import close_token_redis, create_access_token, get_optional_redis_client
from security.limiter import limiter


async def _clear_redis_prefixes(prefixes: List[str]) -> None:
    """Delete only test-created Redis keys matching the given patterns."""
    client = get_optional_redis_client()
    if client is None:
        return
    for prefix in prefixes:
        keys = [k async for k in client.scan_iter(match=f"*{prefix}*")]
        if keys:
            await client.delete(*keys)


@pytest.fixture(scope="session", autouse=True)
async def lifecycle_cleanup():
    """Verify real Redis is reachable and cleanly close pools at session end."""
    redis_client = get_optional_redis_client()
    assert redis_client is not None, "REDIS_URL must be configured for real tests"
    assert await redis_client.ping() is True
    yield
    await _clear_redis_prefixes(["tech101_ratelimit", "single_knowledge_md", "user_tokens_revoked_before"])
    await close_token_redis()
    await eng.dispose()


@pytest.fixture
async def db_session():
    """
    Real PostgreSQL connection wrapped in an outer transaction that rolls back
    after each test (with SAVEPOINT support for route commits).
    """
    async with eng.connect() as conn:
        outer_tx = await conn.begin()
        async_sess = AsyncSession(
            bind=conn,
            expire_on_commit=False,
            join_transaction_mode="create_savepoint",
        )
        try:
            yield async_sess
        finally:
            await async_sess.close()
            await outer_tx.rollback()


@pytest.fixture
async def redis_client():
    """Real Redis client; cleans rate-limit keys before/after each test."""
    client = get_optional_redis_client()
    assert client is not None, "REDIS_URL must be configured for real tests"
    await _clear_redis_prefixes(["tech101_ratelimit", "single_knowledge_md", "user_tokens_revoked_before"])
    yield client
    await _clear_redis_prefixes(["tech101_ratelimit", "single_knowledge_md", "user_tokens_revoked_before"])


@pytest.fixture
async def client(db_session: AsyncSession, redis_client):
    """Real ASGI client wired to real PostgreSQL (rolled back) and real Redis + SlowAPI."""
    async def override_get_db():
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    limiter.enabled = True
    transport = httpx.ASGITransport(app=app, client=("127.0.0.1", 12345))
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as ac:
        yield ac
    app.dependency_overrides.clear()


@pytest.fixture
def admin_headers() -> Dict[str, str]:
    token = create_access_token({"sub": "1", "username": "admin", "role": "admin"})
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def user_headers() -> Dict[str, str]:
    token = create_access_token({"sub": f"test_user_{uuid.uuid4().hex[:8]}", "username": "regular", "role": "user"})
    return {"Authorization": f"Bearer {token}"}
