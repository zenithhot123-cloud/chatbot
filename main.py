import os
from pathlib import Path
from contextlib import asynccontextmanager
from typing import Optional
from dotenv import load_dotenv
from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from sqlalchemy import text

from users.route import (
    router as users_router,
    ALLOWED_ORIGINS,
    ADMIN_ALLOWED_ORIGINS,
    _is_origin_allowed,
)
from knowledge.route import router as knowledge_router
from admin.route import router as admin_router
from security.limiter import limiter, REDIS_URL
from security.jwt import close_token_redis, get_optional_redis_client, SECRET_KEY
from database.db import eng

load_dotenv()

IS_PROD = os.getenv("ENV", "dev").lower() == "production"
MIN_PROD_SECRET_LENGTH = 32
FRONTEND_DIR = Path(__file__).resolve().parent / "frontend"


def validate_production_config(
    is_prod: bool,
    allowed_origins: list[str],
    secret_key: str = "",
    redis_url: str = "",
    admin_allowed_origins: Optional[list[str]] = None,
) -> None:
    """Fail fast in production when origin allowlist, JWT secret, or Redis config is unsafe."""
    if not is_prod:
        return
    if "*" in allowed_origins:
        raise RuntimeError(
            "ALLOWED_ORIGINS cannot contain '*' when ENV=production. "
            "Configure explicit allowed origins in .env."
        )
    if admin_allowed_origins is not None and "*" in admin_allowed_origins:
        raise RuntimeError(
            "ADMIN_ALLOWED_ORIGINS cannot contain '*' when ENV=production. "
            "Configure explicit allowed admin origins in .env."
        )
    if len(secret_key.strip()) < MIN_PROD_SECRET_LENGTH:
        raise RuntimeError(
            f"JWT_SECRET_KEY must be at least {MIN_PROD_SECRET_LENGTH} characters when ENV=production."
        )
    if not redis_url.strip():
        raise RuntimeError(
            "REDIS_URL must be configured when ENV=production."
        )


validate_production_config(IS_PROD, ALLOWED_ORIGINS, SECRET_KEY, REDIS_URL, ADMIN_ALLOWED_ORIGINS)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup actions
    yield
    # Shutdown actions: cleanly dispose database and Redis pools
    await close_token_redis()
    await eng.dispose()


app = FastAPI(
    title="Tech101 Chatbot & Knowledge Management API",
    description="Backend API for Tech101 digital marketing & IT company chatbot with RAG and Admin Knowledge Management",
    version="1.0.0",
    docs_url=None if IS_PROD else "/docs",
    redoc_url=None if IS_PROD else "/redoc",
    openapi_url=None if IS_PROD else "/openapi.json",
    lifespan=lifespan,
)


@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    """Attach standard HTTP security headers to all API and UI responses."""
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "geolocation=(), microphone=(), camera=()")
    if IS_PROD:
        response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
    if request.url.path.startswith(("/admin", "/knowledge", "/public/session")):
        response.headers.setdefault("Cache-Control", "no-store")
    if request.url.path.startswith("/ui/"):
        # Allow cross-origin embedding of /ui/widget.js and SVG icon assets on customer sites
        response.headers.setdefault("Cross-Origin-Resource-Policy", "cross-origin")
    return response


# Set rate limiter state and register handler
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

# CORS Middleware Configuration (shared with verify_request_origin)
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False if "*" in ALLOWED_ORIGINS else True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class AdminOriginGuardMiddleware:
    """Block browser cross-origin preflight/requests to admin & knowledge routes from widget-only origins."""

    def __init__(self, asgi_app):
        self.asgi_app = asgi_app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and "*" not in ADMIN_ALLOWED_ORIGINS:
            path = scope.get("path", "")
            if path.startswith(("/admin", "/knowledge")):
                headers = dict(scope.get("headers", []))
                origin_bytes = headers.get(b"origin")
                if origin_bytes is not None:
                    origin = origin_bytes.decode("latin-1")
                    if not _is_origin_allowed(origin, ADMIN_ALLOWED_ORIGINS):
                        resp = JSONResponse(
                            status_code=status.HTTP_403_FORBIDDEN,
                            content={"detail": "Untrusted admin domain origin"},
                        )
                        await resp(scope, receive, send)
                        return
        await self.asgi_app(scope, receive, send)


app.add_middleware(AdminOriginGuardMiddleware)

# Router Mounting
app.include_router(users_router)
app.include_router(knowledge_router)
app.include_router(admin_router)

if FRONTEND_DIR.is_dir():
    app.mount("/ui", StaticFiles(directory=str(FRONTEND_DIR), html=True), name="ui")


@app.get("/", tags=["Health"])
@app.get("/health", tags=["Health"])
async def root():
    checks = {"database": "error", "redis": "disabled"}

    try:
        async with eng.connect() as conn:
            await conn.execute(text("SELECT 1"))
        checks["database"] = "ok"
    except Exception:
        checks["database"] = "error"

    redis_client = get_optional_redis_client()
    if redis_client is not None:
        try:
            checks["redis"] = "ok" if await redis_client.ping() else "error"
        except Exception:
            checks["redis"] = "error"

    healthy = checks["database"] == "ok" and checks["redis"] in ("ok", "disabled")
    payload = {
        "status": "online" if healthy else "degraded",
        "service": "Tech101 Chatbot API",
        "version": "1.0.0",
        "checks": checks,
    }
    if not IS_PROD and healthy:
        payload["docs_url"] = "/docs"

    if not healthy:
        return JSONResponse(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, content=payload)
    return payload


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(
        "main:app",
        host=os.getenv("HOST", "0.0.0.0"),
        port=int(os.getenv("PORT", 8000)),
        reload=not IS_PROD,
    )
