"""In debug mode every SQL statement is logged. The values that go with it are not, because tokens and password hashes are among them."""

import httpx
import pytest
from sqlalchemy import insert
from sqlalchemy.exc import IntegrityError

from app.config import settings
from app.helpers import database
from app.models.byom import registered_models
from app.models.user import users
from app.services.health_checker import HealthChecker
from app.services.models import ModelService
from tests.router_support import World, app

MODEL = {"name": "hosted", "endpoint_url": "http://model.test", "capabilities": {}}


class NoCache:
    def __getattr__(self, _name):
        return lambda *_args, **_kwargs: None


@pytest.fixture
async def engine(db_engine, monkeypatch):
    """The engine the application and the Celery tasks make for themselves, with debug on."""
    url = db_engine.url.set(drivername="postgresql+asyncpg")
    monkeypatch.setattr(settings, "DATABASE_URL", url.render_as_string(hide_password=False))
    monkeypatch.setattr(settings, "API_CORE_DEBUG", True)
    engine = database.get_async_engine()
    yield engine
    await engine.dispose()


@pytest.fixture
async def client(engine):
    checker = HealthChecker()
    checker._client = httpx.AsyncClient(
        transport=httpx.MockTransport(lambda _request: httpx.Response(200, json={}))
    )
    service = ModelService(NoCache(), checker)

    async def with_state(scope, receive, send):
        scope.setdefault("state", {}).update(engine=engine, model_service=service)
        await app(scope, receive, send)

    transport = httpx.ASGITransport(app=with_state, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        yield client


async def test_the_token_of_a_model_is_not_logged(client, db_engine, caplog):
    world = World(db_engine)
    headers = world.user("admin")["headers"]

    payload = MODEL | {"auth_token": "first-secret"}
    added = await client.post("/api/v1/models", json=payload, headers=headers)
    assert added.is_success, added.text
    model_id = added.json()["data"]["id"]
    changed = await client.patch(
        f"/api/v1/models/{model_id}", json={"auth_token": "second-secret"}, headers=headers
    )
    assert changed.is_success, changed.text
    assert world.row(registered_models, model_id)["auth_token"] == "second-secret"

    # The statements themselves are what debug mode is for
    assert "INSERT INTO registered_models" in caplog.text
    assert "UPDATE registered_models" in caplog.text
    assert "first-secret" not in caplog.text and "second-secret" not in caplog.text


async def test_the_password_hash_of_a_user_is_not_logged(client, db_engine, caplog):
    account = {
        "email": "new@example.com",
        "username": "newcomer",
        "password": "Long-enough-1!",
        "confirm_password": "Long-enough-1!",
        "full_name": "New Comer",
    }
    registered = await client.post("/api/v1/auth/register", json=account)
    assert registered.is_success, registered.text
    (user,) = World(db_engine).rows(users, users.c.username == "newcomer")

    assert "INSERT INTO users" in caplog.text
    assert user["hashed_password"] not in caplog.text


async def test_a_database_error_does_not_repeat_the_values(engine):
    """Errors are logged with their text, in debug mode or not."""
    row = MODEL | {"name": "twice", "auth_token": "third-secret"}
    async with engine.begin() as connection:
        await connection.execute(insert(registered_models).values(**row))
    with pytest.raises(IntegrityError) as refused:
        async with engine.begin() as connection:
            await connection.execute(insert(registered_models).values(**row))
    assert "uq_registered_models_name" in str(refused.value)
    assert "INSERT INTO registered_models" in str(refused.value)
    assert "third-secret" not in str(refused.value)


def test_the_sync_engine_hides_values_too():
    assert database.get_sync_engine().hide_parameters
