"""All projects share the registered models: everybody may use them and only admins may add, change or delete them."""

import uuid

import pytest

from app.models.byom import registered_models
from app.services.health_checker import HealthChecker
from app.services.models import ModelService
from tests.router_support import World, error, http_client

MODEL = {
    "name": "street",
    "endpoint_url": "http://model.test",
    "capabilities": {"supports_auto_detect": True, "output_types": ["bbox"], "classes": ["car"]},
}


class NoCache:
    def __getattr__(self, _name):
        return lambda *_args, **_kwargs: None


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        service, inner = ModelService(NoCache(), HealthChecker()), client._transport.app

        async def with_service(scope, receive, send):
            scope.setdefault("state", {})["model_service"] = service
            await inner(scope, receive, send)

        client._transport.app = with_service
        yield client


@pytest.mark.parametrize("role", ["member", "annotator"])
async def test_only_admins_change_the_registered_models(client, db_engine, role):
    world = World(db_engine)
    headers = world.user(role)["headers"]
    model = world.insert(registered_models, **MODEL | {"name": f"street {uuid.uuid4().hex}"})
    url, refused = f"/api/v1/models/{model['id']}", error(403, "Admin access required")

    count = world.count(registered_models)
    assert (await client.post("/api/v1/models", json=MODEL, headers=headers)).json() == refused
    change = {"endpoint_url": "http://elsewhere.test"}
    assert (await client.patch(url, json=change, headers=headers)).json() == refused
    assert (await client.delete(url, headers=headers)).json() == refused
    assert world.count(registered_models) == count
    assert world.row(registered_models, model["id"]) == model

    listed = await client.get("/api/v1/models", headers=headers)
    assert str(model["id"]) in [each["id"] for each in listed.json()["data"]["models"]]
    assert (await client.get(url, headers=headers)).is_success


async def test_an_admin_changes_the_registered_models(client, db_engine):
    headers = World(db_engine).user("admin")["headers"]
    payload = MODEL | {"name": f"street {uuid.uuid4().hex}"}
    added = await client.post("/api/v1/models", json=payload, headers=headers)
    assert added.is_success, added.text
    url = f"/api/v1/models/{added.json()['data']['id']}"
    changed = await client.patch(url, json={"description": "Cars"}, headers=headers)
    assert changed.json()["data"]["description"] == "Cars"
    assert (await client.delete(url, headers=headers)).is_success
