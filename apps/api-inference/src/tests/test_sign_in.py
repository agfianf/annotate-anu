"""Without a sign-in nobody gets to the GPU.

The client is deliberately not used as a context manager: that would run the lifespan and load SAM3.
"""

import asyncio

import httpx2
import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.main import app
from app.middleware import sign_in

ROUTES = ["prepare", "inference/text", "inference/bbox", "inference/batch", "inference/point"]


@pytest.fixture
def core(monkeypatch):
    """Stands in for api-core, and records what it is asked."""
    state = {"asked": [], "answers": {"good": 200, "locked": 403}, "is_down": False}

    def answer(request):
        if state["is_down"]:
            raise httpx2.ConnectError("no route")
        assert str(request.url) == "http://core.test/api/v1/auth/me"
        token = request.headers["authorization"].removeprefix("Bearer ")
        state["asked"].append(token)
        return httpx2.Response(state["answers"].get(token, 401))

    client = httpx2.AsyncClient
    monkeypatch.setattr(
        sign_in.httpx2, "AsyncClient", lambda **options: client(transport=httpx2.MockTransport(answer), **options)
    )
    monkeypatch.setattr(settings, "CORE_API_URL", "http://core.test/")
    app.middleware_stack = None
    yield state
    app.middleware_stack = None


@pytest.fixture
def client(core):
    return TestClient(app, headers={"Origin": "http://localhost:18712"})


def signed(token):
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.parametrize("route", ROUTES)
def test_every_route_needs_a_sign_in(client, core, route):
    for headers in ({}, {"Authorization": "Basic good"}, {"Authorization": "Bearer "}):
        response = client.post(f"/api/v1/sam3/{route}", headers=headers)
        assert (response.status_code, response.json()) == (401, {"detail": "Sign in to use SAM3"})
        # Without this a browser cannot tell a refusal from a server that is down
        assert response.headers["access-control-allow-origin"]
    assert core["asked"] == []
    # The missing fields are what is wrong with it
    assert client.post(f"/api/v1/sam3/{route}", headers=signed("good")).status_code == 422


@pytest.mark.parametrize("token", ["bad", "locked"])
def test_a_token_api_core_refuses_is_refused(client, token):
    assert client.post("/api/v1/sam3/inference/text", headers=signed(token)).status_code == 401


def test_a_token_is_asked_about_once_a_minute(client, core, monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(sign_in.time, "monotonic", lambda: now[0])
    statuses = []
    for wait in (0, 30, 40):
        now[0] += wait
        statuses.append(client.post("/api/v1/sam3/inference/text", headers=signed("good")).status_code)
        if wait == 30:
            core["answers"]["good"] = 401
    assert statuses == [422, 422, 401]
    assert core["asked"] == ["good", "good"]


def test_a_withdrawn_personal_access_token_stops_at_once(client, core):
    token = f"{sign_in.PERSONAL_TOKEN_PREFIX}abc"
    statuses = []
    for answer in (200, 401):
        core["answers"][token] = answer
        statuses.append(client.post("/api/v1/sam3/inference/text", headers=signed(token)).status_code)
    assert statuses == [422, 401]
    assert core["asked"] == [token, token]


@pytest.mark.parametrize("trouble", [{"is_down": True}, {"answers": {"good": 500}}])
def test_nobody_gets_in_while_api_core_cannot_be_asked(client, core, trouble):
    core.update(trouble)
    response = client.post("/api/v1/sam3/inference/text", headers=signed("good"))
    assert response.status_code == 503
    assert "could not be checked" in response.json()["detail"]


def test_the_token_does_not_go_through_a_proxy(monkeypatch):
    monkeypatch.setenv("HTTP_PROXY", "http://proxy.test:3128")
    monkeypatch.setattr(settings, "CORE_API_URL", "http://core.test")
    asked = []

    async def handle(transport, request):
        asked.append(transport)
        return httpx2.Response(200)

    direct = httpx2.AsyncClient(trust_env=False)._transport
    monkeypatch.setattr(type(direct), "handle_async_request", handle)
    assert asyncio.run(sign_in.RequireSignIn(None)._refusal("Bearer good")) is None
    assert ["Proxy" in type(transport._pool).__name__ for transport in asked] == [False]


def test_health_and_the_preflight_of_a_browser_stay_open(client, core):
    preflight = {"Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization"}
    assert client.options("/api/v1/sam3/inference/text", headers=preflight).status_code == 200
    assert client.get("/").status_code == 200
    assert client.get("/api/v1/sam3/health").status_code == 200
    assert core["asked"] == []
