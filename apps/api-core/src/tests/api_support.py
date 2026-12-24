"""Run the real application, sign-in included, against a test database.

`asgi_client` calls the app in-process. A plain in-process client only returns once the whole ASGI call has finished, which hides anything that runs too late, so `on_response_start` is awaited at the moment the first byte of the answer would leave the server.
"""

from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass
from uuid import UUID, uuid4

import httpx
from sqlalchemy import insert
from sqlalchemy.ext.asyncio import AsyncEngine

from app.core.security import create_access_token
from app.models.data_management import project_images, shared_images
from app.models.project import labels, projects
from app.models.user import users


@dataclass
class World:
    """One owner with one project."""

    user_id: UUID
    project_id: int
    label_id: UUID

    @property
    def headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {create_access_token({'sub': str(self.user_id)})}"}

    @property
    def url(self) -> str:
        return f"/api/v1/projects/{self.project_id}"


async def make_world(engine: AsyncEngine) -> World:
    name = uuid4().hex
    async with engine.begin() as conn:
        user_id = await conn.scalar(
            insert(users)
            .values(
                email=f"{name}@example.com", username=name, hashed_password="x", full_name="Owner"
            )
            .returning(users.c.id)
        )
        project_id = await conn.scalar(
            insert(projects).values(name=name, slug=name, owner_id=user_id).returning(projects.c.id)
        )
        label_id = await conn.scalar(
            insert(labels).values(project_id=project_id, name="car").returning(labels.c.id)
        )
    return World(user_id, project_id, label_id)


async def add_pool_images(engine: AsyncEngine, world: World, paths: list[str]) -> list[UUID]:
    """Register `paths` as shared images and put them in the project's pool."""
    async with engine.begin() as conn:
        ids = []
        for path in paths:
            ids.append(
                await conn.scalar(
                    insert(shared_images)
                    .values(
                        file_path=path, filename=path.rsplit("/", 1)[-1], width=1000, height=500
                    )
                    .returning(shared_images.c.id)
                )
            )
        if ids:
            await conn.execute(
                insert(project_images),
                [{"project_id": world.project_id, "shared_image_id": i} for i in ids],
            )
    return ids


@asynccontextmanager
async def asgi_client(
    engine: AsyncEngine,
    world: World | None = None,
    on_response_start: Callable[[int], Awaitable[None]] | None = None,
) -> AsyncIterator[httpx.AsyncClient]:
    from app.main import app

    async def wrapped(scope, receive, send):
        # ASGITransport does not run the lifespan, so its state is supplied here
        scope["state"] = {"engine": engine}

        async def watched_send(message):
            if message["type"] == "http.response.start" and on_response_start:
                await on_response_start(message["status"])
            await send(message)

        await app(scope, receive, watched_send)

    transport = httpx.ASGITransport(wrapped, raise_app_exceptions=False)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://test", headers=world.headers if world else None
    ) as client:
        yield client
