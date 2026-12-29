"""Repository for imports from CVAT that were started in the app."""

from datetime import datetime, timezone
from uuid import UUID

from sqlalchemy import case, func, insert, null, select, update
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.cvat_import import cvat_import_projects, cvat_imports
from app.models.user import users

#: Any number, as long as nothing else takes a lock with it. Whoever holds the lock is the one that works.
WORK_LOCK = 7_301_229

ACTIVE = ("waiting", "running")
UNFINISHED = ("waiting", "working")


class CvatImportRunRepository:
    @staticmethod
    async def create(connection: AsyncConnection, values: dict, projects: list[dict]) -> UUID:
        stmt = insert(cvat_imports).values(**values).returning(cvat_imports.c.id)
        import_id = (await connection.execute(stmt)).scalar_one()
        await connection.execute(
            insert(cvat_import_projects),
            [
                {"import_id": import_id, "position": position, **project}
                for position, project in enumerate(projects)
            ],
        )
        return import_id

    @staticmethod
    def _described():
        """Every column but the secret."""
        return select(
            *(column for column in cvat_imports.c if column.name != "secret"),
            func.coalesce(users.c.full_name, users.c.username).label("started_by_name"),
        ).select_from(cvat_imports.outerjoin(users, users.c.id == cvat_imports.c.started_by))

    @staticmethod
    async def get(connection: AsyncConnection, import_id: UUID) -> dict | None:
        stmt = CvatImportRunRepository._described().where(cvat_imports.c.id == import_id)
        row = (await connection.execute(stmt)).mappings().one_or_none()
        return dict(row) if row else None

    @staticmethod
    async def latest(connection: AsyncConnection, limit: int) -> list[dict]:
        stmt = (
            CvatImportRunRepository._described()
            .order_by(cvat_imports.c.created_at.desc())
            .limit(limit)
        )
        return [dict(row) for row in (await connection.execute(stmt)).mappings()]

    @staticmethod
    async def projects(connection: AsyncConnection, import_ids: list[UUID]) -> list[dict]:
        report = cvat_import_projects.c.report
        stmt = (
            select(
                *(column for column in cvat_import_projects.c if column.name != "report"),
                case((report.has_key("lost"), null()), else_=report).label("report"),
            )
            .where(cvat_import_projects.c.import_id.in_(import_ids))
            .order_by(cvat_import_projects.c.position)
        )
        return [dict(row) for row in (await connection.execute(stmt)).mappings()]

    @staticmethod
    async def next_in_line(connection: AsyncConnection) -> dict | None:
        """The oldest import that is not over, with its secret."""
        stmt = (
            select(cvat_imports)
            .where(cvat_imports.c.status.in_(ACTIVE))
            .order_by(cvat_imports.c.created_at)
            .limit(1)
        )
        row = (await connection.execute(stmt)).mappings().one_or_none()
        return dict(row) if row else None

    @staticmethod
    async def is_active(connection: AsyncConnection, import_id: UUID) -> bool:
        stmt = select(cvat_imports.c.status.in_(ACTIVE)).where(cvat_imports.c.id == import_id)
        return bool(await connection.scalar(stmt))

    @staticmethod
    async def start(connection: AsyncConnection, import_id: UUID) -> bool:
        """False when somebody stopped it."""
        stmt = (
            update(cvat_imports)
            .where(cvat_imports.c.id == import_id, cvat_imports.c.status.in_(ACTIVE))
            .values(status="running")
        )
        return bool((await connection.execute(stmt)).rowcount)

    @staticmethod
    async def finish(
        connection: AsyncConnection, import_id: UUID, status: str, error: str | None = None
    ) -> bool:
        """End it, forget the password, and leave no project waiting. False when it is over already."""
        stmt = (
            update(cvat_imports)
            .where(cvat_imports.c.id == import_id, cvat_imports.c.status.in_(ACTIVE))
            .values(
                status=status,
                error=error and error[:500],
                secret=None,
                finished_at=datetime.now(timezone.utc),
            )
        )
        if not (await connection.execute(stmt)).rowcount:
            return False
        await connection.execute(
            update(cvat_import_projects)
            .where(
                cvat_import_projects.c.import_id == import_id,
                cvat_import_projects.c.state.in_(UNFINISHED),
            )
            .values(state="stopped", step=None)
        )
        return True

    @staticmethod
    async def update_project(
        connection: AsyncConnection, import_id: UUID, cvat_id: int, **values
    ) -> bool:
        """Change a project that is not over. False when somebody stopped the import."""
        stmt = (
            update(cvat_import_projects)
            .where(
                cvat_import_projects.c.import_id == import_id,
                cvat_import_projects.c.cvat_id == cvat_id,
                cvat_import_projects.c.state.in_(UNFINISHED),
            )
            .values(**values)
        )
        return bool((await connection.execute(stmt)).rowcount)

    @staticmethod
    async def record_stored(
        connection: AsyncConnection, import_id: UUID, cvat_id: int, **values
    ) -> None:
        """What is stored is stored, also when somebody stopped the import while it was."""
        await connection.execute(
            update(cvat_import_projects)
            .where(
                cvat_import_projects.c.import_id == import_id,
                cvat_import_projects.c.cvat_id == cvat_id,
            )
            .values(**values)
        )

    @staticmethod
    async def lost(connection: AsyncConnection, import_id: UUID, cvat_id: int) -> list[str]:
        """Pictures that CVAT could not give in an earlier slice of the work. Until there is a report, its column holds them."""
        stmt = select(cvat_import_projects.c.report["lost"]).where(
            cvat_import_projects.c.import_id == import_id,
            cvat_import_projects.c.cvat_id == cvat_id,
        )
        return await connection.scalar(stmt) or []

    @staticmethod
    async def take_lock(connection: AsyncConnection) -> bool:
        return (await connection.execute(select(func.pg_try_advisory_lock(WORK_LOCK)))).scalar_one()

    @staticmethod
    async def give_lock_back(connection: AsyncConnection) -> None:
        await connection.execute(select(func.pg_advisory_unlock(WORK_LOCK)))
