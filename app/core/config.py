import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent.parent
DATA_DIR = Path(os.environ.get("REPLAYDESK_DATA_DIR", BASE_DIR / "data"))
DATA_DIR.mkdir(parents=True, exist_ok=True)

DB_PATH = Path(os.environ.get("REPLAYDESK_DB_PATH", BASE_DIR / "replaydesk_master.db"))
DATABASE_URL = os.environ.get("DATABASE_URL", "").strip()

# User data retention: logins, paper accounts, positions, trades, sessions, drawings and notes are kept for at
# least 10 days (the floor can never be configured lower). Default is 30 days of inactivity.
MIN_RETENTION_DAYS = 10
try:
    RETENTION_DAYS = max(MIN_RETENTION_DAYS, int(os.environ.get("REPLAYDESK_RETENTION_DAYS", "30")))
except ValueError:
    RETENTION_DAYS = 30
AUTOSAVE_INTERVAL_SEC = 5

PAPER_TRADING_ONLY = True


def is_production() -> bool:
    env = (os.environ.get("ENV") or os.environ.get("APP_ENV") or "").strip().lower()
    if env in ("prod", "production"):
        return True
    return any(
        bool(os.environ.get(k))
        for k in ("RENDER", "RAILWAY_ENVIRONMENT", "FLY_APP_NAME", "VERCEL")
    )


_req_auth_env = os.environ.get("REQUIRE_AUTH")
if _req_auth_env is None or not _req_auth_env.strip():
    REQUIRE_AUTH = is_production()
else:
    REQUIRE_AUTH = _req_auth_env.strip().lower() in ("1", "true", "yes")

RATE_LIMIT_ENABLED = os.environ.get("RATE_LIMIT_ENABLED", "true").strip().lower() in ("1", "true", "yes")
try:
    AUTH_RATE_LIMIT_PER_MIN = max(5, int(os.environ.get("AUTH_RATE_LIMIT_PER_MIN", "20")))
except ValueError:
    AUTH_RATE_LIMIT_PER_MIN = 20
try:
    API_RATE_LIMIT_PER_MIN = max(30, int(os.environ.get("API_RATE_LIMIT_PER_MIN", "300")))
except ValueError:
    API_RATE_LIMIT_PER_MIN = 300
_raw_origins = os.environ.get(
    "ALLOWED_ORIGINS",
    "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8000,http://127.0.0.1:8000,http://localhost:4173,http://127.0.0.1:4173",
)
ALLOWED_ORIGINS = [o.strip() for o in _raw_origins.split(",") if o.strip()]


def is_postgres() -> bool:
    return DATABASE_URL.startswith("postgres://") or DATABASE_URL.startswith("postgresql://")
