import asyncio
from collections import defaultdict, deque
import logging
import mimetypes
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("text/css", ".css")
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from .core import config
from .core.config import ALLOWED_ORIGINS, AUTOSAVE_INTERVAL_SEC
from .api.dependencies import persist_all, persist_user, repo
from .api.routes import alerts, analysis, auth, backtest, calendar, chart_panes, compare, custom_indicators, layouts, market_data, replay, trading, workspace

log = logging.getLogger("replaydesk.persistence")

_rate_lock = threading.Lock()
_rate_buckets: dict[str, deque[float]] = defaultdict(deque)


def reset_rate_limiter() -> None:
    with _rate_lock:
        _rate_buckets.clear()


def _check_rate_limit(bucket_key: str, max_per_min: int) -> bool:
    now = time.monotonic()
    cutoff = now - 60.0
    with _rate_lock:
        q = _rate_buckets[bucket_key]
        while q and q[0] < cutoff:
            q.popleft()
        if len(q) >= max_per_min:
            return False
        q.append(now)
        return True


async def _autosave_loop():
    while True:
        await asyncio.sleep(AUTOSAVE_INTERVAL_SEC)
        try:
            await asyncio.to_thread(persist_all)
        except Exception:
            log.exception("Autosave loop error")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if config.is_production() and not config.is_postgres():
        log.warning(
            "Production environment detected without PostgreSQL DATABASE_URL. "
            "Configure DATABASE_URL=postgresql://... for persistent production storage."
        )
    try:
        repo.purge_expired_tokens()
        repo.purge_stale_state()
        repo.purge_stale_snapshots()
    except Exception:
        log.exception("Retention cleanup failed")
    task = asyncio.create_task(_autosave_loop())
    try:
        yield
    finally:
        task.cancel()
        await asyncio.to_thread(persist_all, True)


app = FastAPI(
    title="ReplayDesk API",
    version="7.1.0",
    description="Modular Historical Market Replay & Leveraged Paper Trading Simulator API",
    lifespan=lifespan,
)

app.add_middleware(GZipMiddleware, minimum_size=1000)
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(market_data.router)
app.include_router(replay.router)
app.include_router(trading.router)
app.include_router(workspace.router)
app.include_router(backtest.router)
app.include_router(alerts.router)
app.include_router(analysis.router)
app.include_router(calendar.router)
app.include_router(custom_indicators.router)
app.include_router(layouts.router)
app.include_router(chart_panes.router)
app.include_router(compare.router)


# Trades, orders, positions and account resets are saved the moment they happen (not just on the 5s autosave tick).
_SAVE_NOW_PREFIXES = ("/api/orders", "/api/positions", "/api/account")
_AUTH_RATE_PATHS = ("/api/auth/login", "/api/auth/register")


@app.middleware("http")
async def security_and_rate_limit_middleware(request: Request, call_next):
    path = request.url.path
    if config.RATE_LIMIT_ENABLED and path.startswith("/api/"):
        client_host = (request.headers.get("x-forwarded-for") or (request.client.host if request.client else "local")).split(",")[0].strip()
        is_test_client = client_host == "testclient" and request.headers.get("x-enforce-rate-limit") != "1"
        if not is_test_client:
            if path in _AUTH_RATE_PATHS and request.method == "POST":
                if not _check_rate_limit(f"auth:{client_host}", config.AUTH_RATE_LIMIT_PER_MIN):
                    return JSONResponse(
                        status_code=429,
                        content={"detail": "Too many authentication attempts. Please wait a minute and try again."},
                    )
            elif not _check_rate_limit(f"api:{client_host}", config.API_RATE_LIMIT_PER_MIN):
                return JSONResponse(
                    status_code=429,
                    content={"detail": "Rate limit exceeded. Please slow down API requests."},
                )

    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")

    if request.method in ("POST", "PATCH", "PUT", "DELETE") and path.startswith(_SAVE_NOW_PREFIXES) and response.status_code < 400:
        try:
            uid = repo.resolve_user(
                request.headers.get("x-auth-token"),
                require_auth=config.REQUIRE_AUTH,
                guest_id=request.headers.get("x-guest-id"),
            )
            if uid:
                await run_in_threadpool(persist_user, uid)
        except Exception:
            log.exception("Immediate save failed")
    return response


@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "version": "7.1.0",
        "mode": "HISTORICAL_REPLAY_AND_FREE_LIVE",
        "paper_trading_only": config.PAPER_TRADING_ONLY,
        "require_auth": config.REQUIRE_AUTH,
        "db_engine": "postgresql" if config.is_postgres() else "sqlite",
        "environment": "production" if config.is_production() else "development",
    }


# Serve built React production UI from frontend/dist at / (mounted last so /api routes take priority)
_FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if _FRONTEND_DIST.is_dir():
    app.mount("/", StaticFiles(directory=_FRONTEND_DIST, html=True), name="frontend")
