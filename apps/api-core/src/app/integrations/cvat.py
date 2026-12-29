"""Read projects, tasks and shapes from the Postgres database of a CVAT 1.x server.

Nothing is ever written there: every transaction is read-only, and reads one snapshot, so that people can keep working in CVAT.
"""

import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import asyncpg

#: Stands for the tasks that belong to no project. CVAT counts its projects from 1.
NO_PROJECT = 0

#: Shapes fetched at once
BATCH = 10_000

# Tables of a project's jobs, for the queries below. `$1` is the project
_JOBS = """
engine_job j
JOIN engine_segment g ON g.id = j.segment_id
JOIN engine_task t ON t.id = g.task_id AND coalesce(t.project_id, 0) = $1
"""


@asynccontextmanager
async def open_cvat(url: str) -> AsyncIterator["CvatSource"]:
    connection = await asyncpg.connect(
        url, timeout=15, server_settings={"default_transaction_read_only": "on"}
    )
    try:
        yield CvatSource(connection)
    finally:
        await connection.close()


class CvatSource:
    #: Its database does not tell under which address people open it
    address: str | None = None

    def __init__(self, connection: asyncpg.Connection):
        self._connection = connection

    @asynccontextmanager
    async def snapshot(self) -> AsyncIterator[None]:
        """Everything read inside belongs to the same moment."""
        async with self._connection.transaction(isolation="repeatable_read", readonly=True):
            yield

    async def _rows(self, query: str, *values) -> list[dict]:
        return [dict(row) for row in await self._connection.fetch(query, *values)]

    async def projects(self) -> list[dict]:
        """All projects, and last the tasks without one when there are any."""
        found = await self._rows(
            "SELECT id, name, bug_tracker, created_date, updated_date FROM engine_project ORDER BY id"
        )
        if await self._connection.fetchval(
            "SELECT EXISTS (SELECT 1 FROM engine_task WHERE project_id IS NULL)"
        ):
            found.append(
                {
                    "id": NO_PROJECT,
                    "name": "CVAT tasks without a project",
                    "bug_tracker": "",
                    "created_date": None,
                    "updated_date": None,
                }
            )
        return found

    async def labels(self, project_id: int) -> list[dict]:
        """Labels with their attributes. Tasks without a project have labels of their own."""
        return await self._rows(
            """
            SELECT l.id, l.name, l.color,
                coalesce((
                    SELECT json_agg(json_build_object('id', a.id, 'name', a.name, 'input_type', a.input_type, 'values', a.values, 'default_value', a.default_value) ORDER BY a.id)
                    FROM engine_attributespec a WHERE a.label_id = l.id
                ), '[]')::text AS attributes
            FROM engine_label l LEFT JOIN engine_task t ON t.id = l.task_id
            WHERE l.project_id = $1 OR ($1 = 0 AND l.project_id IS NULL AND t.project_id IS NULL)
            ORDER BY l.id
            """,
            project_id,
        )

    async def tasks(self, project_id: int) -> list[dict]:
        return await self._rows(
            """
            SELECT t.id, t.name, t.subset, t.assignee_id, t.created_date, t.updated_date, t.data_id, d.storage
            FROM engine_task t JOIN engine_data d ON d.id = t.data_id
            WHERE coalesce(t.project_id, 0) = $1 ORDER BY t.id
            """,
            project_id,
        )

    async def jobs(self, project_id: int) -> list[dict]:
        return await self._rows(
            f"""
            SELECT j.id, j.status, j.assignee_id, g.task_id, g.start_frame, g.stop_frame,
                EXISTS (SELECT 1 FROM engine_labeledshape s WHERE s.job_id = j.id) OR EXISTS (SELECT 1 FROM engine_labeledimage i WHERE i.job_id = j.id) AS has_labels
            FROM {_JOBS} ORDER BY g.task_id, g.start_frame, j.id
            """,
            project_id,
        )

    async def images(self, project_id: int) -> list[dict]:
        return await self._rows(
            """
            SELECT t.id AS task_id, i.frame, i.path, i.width, i.height
            FROM engine_task t JOIN engine_image i ON i.data_id = t.data_id
            WHERE coalesce(t.project_id, 0) = $1 ORDER BY t.id, i.frame
            """,
            project_id,
        )

    async def users(self) -> dict[int, dict]:
        rows = await self._rows("SELECT id, username, email FROM auth_user")
        return {row["id"]: row for row in rows}

    async def image_tags(self, project_id: int) -> list[dict]:
        return await self._rows(
            f"""
            SELECT i.id, i.job_id, i.frame, i.label_id, i.source,
                (SELECT count(*) FROM engine_labeledimageattributeval v WHERE v.image_id = i.id) AS attribute_count
            FROM engine_labeledimage i JOIN {_JOBS} ON j.id = i.job_id ORDER BY i.id
            """,
            project_id,
        )

    async def tracks(self, project_id: int) -> list[dict]:
        return await self._rows(
            f"SELECT k.id, k.job_id, k.frame FROM engine_labeledtrack k JOIN {_JOBS} ON j.id = k.job_id ORDER BY k.id",
            project_id,
        )

    async def shapes(self, project_id: int) -> AsyncIterator[list[dict]]:
        """Shapes in batches, each with its attribute values as `{attribute id: value}`."""
        statement = f"""
            SELECT s.id, s.job_id, s.frame, s.label_id, s.type, s.points, s.occluded, s.z_order, s."group", s.source,
                (SELECT json_object_agg(v.spec_id, v.value ORDER BY v.id)::text FROM engine_labeledshapeattributeval v WHERE v.shape_id = s.id) AS attributes
            FROM engine_labeledshape s JOIN {_JOBS} ON j.id = s.job_id
        """
        cursor = await self._connection.cursor(statement, project_id)
        while rows := await cursor.fetch(BATCH):
            yield [
                {**row, "attributes": json.loads(row["attributes"]) if row["attributes"] else {}}
                for row in rows
            ]

    async def totals(self, project_id: int) -> dict[str, int]:
        """Counted by themselves, to compare what was read with."""
        row = await self._connection.fetchrow(
            f"""
            SELECT
                (SELECT count(*) FROM {_JOBS}) AS jobs,
                (SELECT count(*) FROM engine_labeledshape s JOIN {_JOBS} ON j.id = s.job_id) AS shapes,
                (SELECT count(*) FROM engine_labeledimage i JOIN {_JOBS} ON j.id = i.job_id) AS image_tags
            """,
            project_id,
        )
        return dict(row)
