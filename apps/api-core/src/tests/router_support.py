"""Shared set-up for the HTTP tests of the QC, admin, project and task routers.

Requests go through the real application (`app.main.app`) with real bearer tokens, so authentication, permission checks, exception handlers and the commit or rollback of each request are all the ones production uses. Only the database engine is swapped for one on a throwaway database.
"""

import tempfile
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

import httpx
from sqlalchemy import Engine, event, func, insert, select
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.pool import NullPool

from app.config import settings
from app.core.security import create_access_token
from app.models.annotation import detections, segmentations
from app.models.image import images
from app.models.job import jobs
from app.models.project import labels, project_members, projects
from app.models.task import tasks
from app.models.user import users

SQUARE = [[0.1, 0.1], [0.5, 0.1], [0.5, 0.5], [0.1, 0.5]]


def _load_app():
    """Import the application, which creates its thumbnail cache as it loads.

    Where the configured place cannot be created (a host without /data) it is pointed somewhere temporary, so these tests need no environment.
    """
    try:
        settings.SHARE_THUMBNAIL_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    except OSError:
        settings.SHARE_THUMBNAIL_CACHE_DIR = Path(tempfile.mkdtemp(prefix="thumbnails-"))
    from app.main import app

    return app


app = _load_app()


async def http_client(db_engine):
    """A client whose requests reach the application with `db_engine`'s database behind them."""
    engine = create_async_engine(
        db_engine.url.set(drivername="postgresql+asyncpg"), poolclass=NullPool
    )

    async def with_engine(scope, receive, send):
        scope.setdefault("state", {})["engine"] = engine
        await app(scope, receive, send)

    transport = httpx.ASGITransport(app=with_engine, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        yield client
    await engine.dispose()


@contextmanager
def recorded_statements():
    """Every SQL statement sent by any engine while the block runs."""
    statements: list[str] = []

    def record(_conn, _cursor, statement, *_):
        statements.append(statement)

    event.listen(Engine, "before_cursor_execute", record)
    try:
        yield statements
    finally:
        event.remove(Engine, "before_cursor_execute", record)


def error(status_code: int, message: str) -> dict:
    """The body every error response has."""
    return {
        "data": None,
        "message": message,
        "success": False,
        "status_code": status_code,
        "meta": None,
    }


class World:
    """Writes rows the tests need, and reads back what requests left behind."""

    def __init__(self, engine):
        self.engine = engine

    def insert(self, table, **values) -> dict:
        with self.engine.begin() as conn:
            return dict(
                conn.execute(insert(table).values(**values).returning(table)).mappings().one()
            )

    def rows(self, table, *where) -> list[dict]:
        with self.engine.connect() as conn:
            return [dict(r) for r in conn.execute(select(table).where(*where)).mappings()]

    def row(self, table, row_id) -> dict | None:
        found = self.rows(table, table.c.id == row_id)
        return found[0] if found else None

    def count(self, table, *where) -> int:
        with self.engine.connect() as conn:
            return conn.execute(select(func.count()).select_from(table).where(*where)).scalar_one()

    def execute(self, statement) -> None:
        with self.engine.begin() as conn:
            conn.execute(statement)

    def user(self, role="annotator", is_active=True, **extra) -> dict:
        key = uuid.uuid4().hex[:12]
        values = {
            "email": f"{key}@example.test",
            "username": f"u{key}",
            "hashed_password": "x",
            "full_name": f"User {key}",
            "role": role,
            "is_active": is_active,
        } | extra
        user = self.insert(users, **values)
        token = create_access_token({"sub": str(user["id"])})
        user["headers"] = {"Authorization": f"Bearer {token}"}
        return user

    def project(self, owner: dict, **extra) -> dict:
        key = uuid.uuid4().hex[:12]
        values = {"name": f"Project {key}", "slug": f"p-{key}", "owner_id": owner["id"]} | extra
        return self.insert(projects, **values)

    def member(self, project: dict, user: dict, role="annotator", **extra) -> dict:
        return self.insert(
            project_members, project_id=project["id"], user_id=user["id"], role=role, **extra
        )

    def team(self) -> dict:
        """One project with a user in every standing a permission check can see."""
        people = {
            "admin": self.user("admin"),
            "owner": self.user("member"),
            "maintainer": self.user(),
            "annotator": self.user(),
            "viewer": self.user(),
            "outsider": self.user(),
        }
        people["project"] = self.project(people["owner"])
        for role in ("maintainer", "annotator", "viewer"):
            self.member(people["project"], people[role], role)
        return people

    def task(self, project: dict, **extra) -> dict:
        return self.insert(tasks, **({"project_id": project["id"], "name": "Task"} | extra))

    def job(self, task: dict, **extra) -> dict:
        return self.insert(jobs, **({"task_id": task["id"], "sequence_number": 0} | extra))

    def image(self, job: dict, **extra) -> dict:
        key = uuid.uuid4().hex[:8]
        values = {
            "job_id": job["id"],
            "filename": f"{key}.jpg",
            "s3_key": f"images/{key}.jpg",
            "width": 100,
            "height": 80,
        } | extra
        return self.insert(images, **values)

    def label(self, project: dict, name=None, **extra) -> dict:
        return self.insert(
            labels, project_id=project["id"], name=name or uuid.uuid4().hex[:8], **extra
        )

    def polygon(self, image: dict, label: dict, **extra) -> dict:
        values = {
            "image_id": image["id"],
            "label_id": label["id"],
            "polygon": SQUARE,
            "bbox_x_min": 0.1,
            "bbox_y_min": 0.1,
            "bbox_x_max": 0.5,
            "bbox_y_max": 0.5,
        } | extra
        return self.insert(segmentations, **values)

    def box(self, image: dict, label: dict, **extra) -> dict:
        values = {
            "image_id": image["id"],
            "label_id": label["id"],
            "x_min": 0.2,
            "y_min": 0.2,
            "x_max": 0.6,
            "y_max": 0.6,
        } | extra
        return self.insert(detections, **values)

    def reviewable(self, images_count=2, role="member") -> dict:
        """A project with one job of annotated images, ready for a QC session."""
        owner = self.user(role)
        project = self.project(owner)
        job = self.job(self.task(project), status="review")
        label = self.label(project)
        frames = [self.image(job, sequence_number=i) for i in range(images_count)]
        polygons = [self.polygon(frame, label, confidence=0.5) for frame in frames]
        return {
            "owner": owner,
            "project": project,
            "job": job,
            "label": label,
            "images": frames,
            "polygons": polygons,
        }


def parse_time(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc)
