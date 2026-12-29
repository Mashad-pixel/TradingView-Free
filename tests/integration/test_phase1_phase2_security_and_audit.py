"""
Phase 1 & Phase 2 Regression Tests:
- Authentication enforcement when REQUIRE_AUTH=True
- Guest account isolation via X-Guest-Id
- Authenticated user isolation
- No-lookahead protection in _ensure_order_context for secondary symbols
- Concurrent account/order mutation safety via per-user locks
- Honest price_status labeling (no fabricated ticks when continuous_stream=False)
- API rate limiting (429 on brute-force auth) and security headers
"""

from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from pathlib import Path
import tempfile
import unittest
from fastapi.testclient import TestClient

from app.core import config
from app.database.repository import Repository
from app.main import app, reset_rate_limiter
from app.api.dependencies import _engines, get_engine, store
from app.api.routes.trading import _ensure_order_context
from app.market_data.live_feed import LiveMarketFeed


class TestPhase1AndPhase2SecurityAudit(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.prev_db = config.DB_PATH
        self.prev_req_auth = config.REQUIRE_AUTH
        self.prev_auth_rl = config.AUTH_RATE_LIMIT_PER_MIN
        config.DB_PATH = Path(self.tmp.name) / "phase12_audit.db"
        Repository()
        reset_rate_limiter()
        self.client = TestClient(app)

    def tearDown(self):
        config.DB_PATH = self.prev_db
        config.REQUIRE_AUTH = self.prev_req_auth
        config.AUTH_RATE_LIMIT_PER_MIN = self.prev_auth_rl
        reset_rate_limiter()
        self.tmp.cleanup()

    def test_01_require_auth_blocks_unauthenticated_requests(self):
        config.REQUIRE_AUTH = True
        r = self.client.get("/api/replay/state")
        self.assertEqual(r.status_code, 401)
        # Even with a guest header, REQUIRE_AUTH=True must reject
        r_guest = self.client.get("/api/replay/state", headers={"x-guest-id": "GUEST-1234567890ab"})
        self.assertEqual(r_guest.status_code, 401)

    def test_02_guest_accounts_are_strictly_isolated(self):
        config.REQUIRE_AUTH = False
        g1 = {"x-guest-id": "GUEST-alpha11112222"}
        g2 = {"x-guest-id": "GUEST-bravo33334444"}

        r1 = self.client.post("/api/account/new", json={"initial_capital": 25000, "name": "Guest One"}, headers=g1)
        self.assertEqual(r1.status_code, 200, r1.text)
        r2 = self.client.post("/api/account/new", json={"initial_capital": 75000, "name": "Guest Two"}, headers=g2)
        self.assertEqual(r2.status_code, 200, r2.text)

        self.client.post("/api/replay/start", json={"symbol": "XAU/USD", "mode": "LATEST", "timeframe": "15m", "reset_account": False}, headers=g1)
        self.client.post("/api/replay/start", json={"symbol": "XAU/USD", "mode": "LATEST", "timeframe": "15m", "reset_account": False}, headers=g2)

        s1 = self.client.get("/api/replay/state", headers=g1).json()
        s2 = self.client.get("/api/replay/state", headers=g2).json()
        self.assertEqual(s1["analytics"]["account"]["initial_capital"], 25000.0)
        self.assertEqual(s2["analytics"]["account"]["initial_capital"], 75000.0)

    def test_03_authenticated_users_are_strictly_isolated(self):
        config.REQUIRE_AUTH = True
        u1 = self.client.post("/api/auth/register", json={"username": "trader_alpha", "password": "Password123!"}).json()
        u2 = self.client.post("/api/auth/register", json={"username": "trader_beta", "password": "Password123!"}).json()
        h1 = {"x-auth-token": u1["token"]}
        h2 = {"x-auth-token": u2["token"]}

        self.client.post("/api/account/new", json={"initial_capital": 50000, "name": "Alpha"}, headers=h1)
        self.client.post("/api/account/new", json={"initial_capital": 90000, "name": "Beta"}, headers=h2)

        self.client.post("/api/replay/start", json={"symbol": "XAU/USD", "mode": "LATEST", "timeframe": "15m", "reset_account": False}, headers=h1)
        self.client.post("/api/replay/start", json={"symbol": "XAU/USD", "mode": "LATEST", "timeframe": "15m", "reset_account": False}, headers=h2)

        s1 = self.client.get("/api/replay/state", headers=h1).json()
        s2 = self.client.get("/api/replay/state", headers=h2).json()
        self.assertEqual(s1["analytics"]["account"]["initial_capital"], 50000.0)
        self.assertEqual(s2["analytics"]["account"]["initial_capital"], 90000.0)

    def test_04_no_lookahead_in_secondary_symbol_order_context(self):
        uid = "GUEST-nolookahead01"
        _engines.pop(uid, None)
        eng = get_engine(uid)
        # Start replay at FIRST_DAY on XAU/USD (far in the past)
        eng.start_replay(symbol="XAU/USD", mode="FIRST_DAY", timeframe="15m", reset_account=True)
        cutoff_ts = int(eng.clock.current_ts)

        # Ensure EUR/USD mark price is resolved strictly <= cutoff_ts (never the future last bar)
        eng.mark_prices.pop("EUR/USD", None)
        df_eur = store.load_bars("EUR/USD")
        if df_eur is not None and not df_eur.empty:
            hist_eur = df_eur[df_eur["time"] <= cutoff_ts]
            if not hist_eur.empty:
                expected_mark = Decimal(str(hist_eur.iloc[-1]["close"]))
                actual_mark = _ensure_order_context(eng, "EUR/USD")
                self.assertEqual(actual_mark, expected_mark)

    def test_05_concurrent_order_mutations_are_serialized_safely(self):
        config.REQUIRE_AUTH = False
        hdr = {"x-guest-id": "GUEST-concurrent001"}
        r_start = self.client.post(
            "/api/replay/start",
            json={"symbol": "XAU/USD", "mode": "LATEST", "timeframe": "15m", "reset_account": True},
            headers=hdr,
        )
        self.assertEqual(r_start.status_code, 200, r_start.text)

        def place_one(_idx):
            return self.client.post(
                "/api/orders",
                json={
                    "symbol": "XAU/USD",
                    "direction": "LONG",
                    "order_type": "MARKET",
                    "sizing_mode": "LOTS",
                    "size_value": 0.05,
                    "leverage": 50,
                    "margin_mode": "ISOLATED",
                },
                headers=hdr,
            )

        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(place_one, range(4)))
        for res in results:
            self.assertEqual(res.status_code, 200, res.text)
        final_state = self.client.get("/api/replay/state", headers=hdr).json()
        self.assertEqual(len(final_state["positions"]), 1)
        self.assertAlmostEqual(final_state["positions"][0]["lots"], 0.20, places=3)

    def test_06_honest_pricing_no_fabricated_ticks_by_default(self):
        feed = LiveMarketFeed(quote_ttl_sec=0.0, continuous_stream=False)
        t1 = feed.get_all_market_tickers(store)
        t2 = feed.get_all_market_tickers(store)
        by_sym_1 = {x["symbol"]: x for x in t1}
        by_sym_2 = {x["symbol"]: x for x in t2}
        # Without upstream updates and with continuous_stream=False, prices must NOT randomly jitter
        self.assertEqual(by_sym_1["XAU/USD"]["price"], by_sym_2["XAU/USD"]["price"])
        self.assertIn(by_sym_1["XAU/USD"]["price_status"], ("LIVE", "DELAYED", "OFFLINE"))
        self.assertNotEqual(by_sym_1["XAU/USD"]["price_status"], "SIMULATED")

    def test_07_rate_limiting_and_security_headers(self):
        config.AUTH_RATE_LIMIT_PER_MIN = 3
        reset_rate_limiter()
        hdr = {"x-enforce-rate-limit": "1", "x-forwarded-for": "203.0.113.42"}
        for _ in range(3):
            r = self.client.post("/api/auth/login", json={"username": "nobody", "password": "wrongpassword123"}, headers=hdr)
            self.assertEqual(r.status_code, 401)
            self.assertEqual(r.headers.get("x-content-type-options"), "nosniff")
            self.assertEqual(r.headers.get("x-frame-options"), "DENY")
        r_limited = self.client.post("/api/auth/login", json={"username": "nobody", "password": "wrongpassword123"}, headers=hdr)
        self.assertEqual(r_limited.status_code, 429)

        health = self.client.get("/api/health").json()
        self.assertTrue(health["paper_trading_only"])
        self.assertIn(health["db_engine"], ("sqlite", "postgresql"))


if __name__ == "__main__":
    unittest.main()
