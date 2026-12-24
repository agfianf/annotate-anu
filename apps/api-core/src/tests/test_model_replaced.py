"""A model file can be replaced by one with other classes. The page then sends what the new file can do, and everybody has to see it."""

from fnmatch import fnmatch

import pytest

from app.models.byom import registered_models
from app.services.health_checker import HealthChecker
from app.services.models import ModelService
from tests.router_support import World, http_client


class Cache(dict):
    """The model cache, in memory."""

    get_data = dict.get

    def set_data(self, key, value, *_args, **_kwargs):
        self[key] = value

    def delete_data(self, key):
        self.pop(key, None)

    def delete_pattern(self, pattern):
        for key in [key for key in self if fnmatch(key, pattern)]:
            del self[key]


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        service, inner = ModelService(Cache(), HealthChecker()), client._transport.app

        async def with_service(scope, receive, send):
            scope.setdefault("state", {})["model_service"] = service
            await inner(scope, receive, send)

        client._transport.app = with_service
        yield client


async def test_new_classes_reach_the_list_that_was_cached(client, db_engine):
    world = World(db_engine)
    user = world.user("admin")
    old = {"supports_auto_detect": True, "output_types": ["bbox"], "classes": ["car"]}
    model = world.insert(
        registered_models,
        name="best",
        endpoint_url="http://model-server:8002/models/best",
        auth_token="stored",
        capabilities=old,
    )

    async def listed():
        answer = await client.get("/api/v1/models", headers=user["headers"])
        assert answer.is_success, answer.text
        return next(m for m in answer.json()["data"]["models"] if m["id"] == str(model["id"]))

    before = await listed()
    assert before["capabilities"]["classes"] == ["car"]

    # As the page does: what the API gave, with what the new file can do on top
    new = {"output_types": ["polygon", "bbox"], "classes": ["car", "bus"]}
    answer = await client.patch(
        f"/api/v1/models/{model['id']}",
        json={
            "capabilities": {**before["capabilities"], **new},
            "description": "Finds objects with their outline, 2 classes",
        },
        headers=user["headers"],
    )
    assert answer.is_success, answer.text

    after = await listed()
    assert after["capabilities"] == {**before["capabilities"], **new}
    assert after["description"] == "Finds objects with their outline, 2 classes"
    assert after["endpoint_url"] == before["endpoint_url"]
