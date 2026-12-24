"""Only a short list of routes answers without sign-in."""

import re

import pytest
from fastapi.routing import iter_route_contexts

from app.dependencies.auth import get_current_user
from tests.router_support import app, http_client

#: Reachable without an access token, each for a reason
OPEN = {
    # Getting a token in the first place
    ("POST", "/api/v1/auth/register"),
    ("POST", "/api/v1/auth/login"),
    ("POST", "/api/v1/auth/refresh"),
    ("GET", "/api/v1/auth/first-user-check"),
    # Revokes the refresh token it is given, which must work after the access token has expired
    ("POST", "/api/v1/auth/logout"),
    # Name, version and health of the service
    ("GET", "/"),
    ("GET", "/health"),
    # Loaded by <img src>, which cannot send a header, so it takes a signed token of its own
    ("GET", "/api/v1/qc/crop/{annotation_id}"),
    # API reference, opened in a browser
    ("GET", "/openapi.json"),
    ("HEAD", "/openapi.json"),
    ("GET", "/docs"),
    ("HEAD", "/docs"),
    ("GET", "/docs/oauth2-redirect"),
    ("HEAD", "/docs/oauth2-redirect"),
    ("GET", "/redoc"),
    ("HEAD", "/redoc"),
}


def _requires_sign_in(dependant) -> bool:
    return any(
        sub.call is get_current_user or _requires_sign_in(sub) for sub in dependant.dependencies
    )


def _routes():
    """(method, path, requires sign-in) for everything the application serves."""
    for route in iter_route_contexts(app.routes):
        dependant = getattr(route, "dependant", None)
        guarded = dependant is not None and _requires_sign_in(dependant)
        # A mount or a websocket has no methods, and must not pass for having nothing to check
        for method in getattr(route, "methods", None) or {"ANY"}:
            yield method, route.path, guarded


def test_every_route_outside_the_short_list_requires_sign_in():
    routes = list(_routes())
    assert len(routes) > 100
    open_routes = {(method, path) for method, path, guarded in routes if not guarded}
    assert open_routes - OPEN == set()


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        yield client


async def test_a_request_without_a_token_is_refused(client):
    refused = [(method, path) for method, path, _ in _routes() if (method, path) not in OPEN]
    answered = []
    for method, path in refused:
        response = await client.request(method, re.sub(r"\{[^}]+\}", "1", path))
        if response.status_code != 401:
            answered.append((method, path, response.status_code))
    assert answered == []
