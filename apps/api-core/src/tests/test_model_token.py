"""A model's token is only ever sent to the address it was given for."""

import httpx
import pytest
from pydantic import ValidationError

from app.models.byom import registered_models
from app.schemas.models.payload import EndpointConfig, ModelUpdatePayload
from app.services.health_checker import HealthChecker
from app.services.models import ModelService
from tests.router_support import World, http_client


class NoCache:
    def __getattr__(self, _name):
        return lambda *_args, **_kwargs: None


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        yield client


@pytest.fixture
def seen(client):
    """What the health check sends, as host and Authorization header."""
    sent = []

    def answer(request):
        sent.append((request.url.host, request.headers.get("Authorization")))
        return httpx.Response(200, json={"status": "healthy"})

    checker = HealthChecker()
    checker._client = httpx.AsyncClient(transport=httpx.MockTransport(answer))
    service, inner = ModelService(NoCache(), checker), client._transport.app

    async def with_service(scope, receive, send):
        scope.setdefault("state", {})["model_service"] = service
        await inner(scope, receive, send)

    client._transport.app = with_service
    return sent


@pytest.mark.parametrize(
    "change, authorization, says_so",
    [
        ({"endpoint_url": "http://other.test"}, None, True),
        ({"endpoint_url": "http://other.test", "auth_token": "new"}, "Bearer new", False),
        ({"endpoint_url": "http://model.test/"}, "Bearer stored", False),
        ({"description": "same address"}, "Bearer stored", False),
    ],
)
async def test_a_new_address_does_not_get_the_stored_token(
    client, db_engine, seen, change, authorization, says_so
):
    world = World(db_engine)
    user = world.user("admin")
    model = world.insert(
        registered_models,
        name=f"model {change}"[:90],
        endpoint_url="http://model.test",
        auth_token="stored",
        capabilities={},
    )
    url = f"/api/v1/models/{model['id']}"

    changed = await client.patch(url, json=change, headers=user["headers"])
    assert changed.is_success, changed.text
    assert ("token was removed" in changed.json()["message"]) == says_so
    checked = await client.post(f"{url}/health", headers=user["headers"])
    assert checked.is_success, checked.text
    host = "other.test" if "other" in change.get("endpoint_url", "") else "model.test"
    assert seen == [(host, authorization)]


@pytest.mark.parametrize("field", ["health_path", "inference_path"])
def test_a_path_cannot_lead_to_another_host(field):
    assert ModelUpdatePayload(endpoint_config={field: "/v1/x"})
    with pytest.raises(ValidationError, match="must start with /"):
        EndpointConfig(**{field: "@other.test/x"})
