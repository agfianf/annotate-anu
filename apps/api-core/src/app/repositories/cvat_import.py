"""Bulk writes and checks for the CVAT import."""

from uuid import UUID

from sqlalchemy import func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.cvat_import import cvat_import_projects, cvat_imports
from app.models.project import projects
from app.models.user import users


class CvatImportRepository:
    @staticmethod
    async def imported_projects(connection: AsyncConnection) -> list[dict]:
        """Projects whose slug starts with a number in CVAT. The address of the server is known of those that were imported in the app."""
        address = (
            select(cvat_imports.c.address)
            .join(cvat_import_projects, cvat_import_projects.c.import_id == cvat_imports.c.id)
            .where(
                cvat_import_projects.c.project_id == projects.c.id,
                cvat_import_projects.c.state == "imported",
            )
            .limit(1)
            .scalar_subquery()
        )
        stmt = select(
            projects.c.id, projects.c.slug, projects.c.created_at, address.label("address")
        ).where(projects.c.slug.regexp_match("^cvat-[0-9]+(-|$)"))
        rows = (await connection.execute(stmt)).mappings().all()
        return [{**row, "cvat_id": int(row["slug"].split("-")[1])} for row in rows]

    @staticmethod
    async def find_user(connection: AsyncConnection, email: str, username: str) -> UUID | None:
        """An active user with this email, or else with this username."""
        stmt = (
            select(users.c.id)
            .where(
                users.c.is_active,
                or_(
                    func.lower(users.c.email) == email.lower() if email else False,
                    func.lower(users.c.username) == username.lower(),
                ),
            )
            .order_by((func.lower(users.c.email) == email.lower()).desc())
            .limit(1)
        )
        return await connection.scalar(stmt)

    @staticmethod
    async def copy(
        connection: AsyncConnection, table: str, columns: list[str], rows: list[tuple]
    ) -> None:
        """Write many rows with COPY, in the transaction of `connection`. JSON goes in as text."""
        if rows:
            # SQLAlchemy opens the transaction with its first statement, and COPY goes past SQLAlchemy
            await connection.execute(text("SELECT 1"))
            raw = await connection.get_raw_connection()
            await raw.driver_connection.copy_records_to_table(table, records=rows, columns=columns)

    @staticmethod
    async def refresh_counts(connection: AsyncConnection, project_id: int) -> None:
        """Mark the images that have labels, and count them in their jobs and tasks."""
        values = {"project_id": project_id}
        await connection.execute(
            text(
                """
                UPDATE images SET is_annotated = true
                FROM jobs j JOIN tasks t ON t.id = j.task_id
                WHERE images.job_id = j.id AND t.project_id = :project_id AND (
                    EXISTS (SELECT 1 FROM detections d WHERE d.image_id = images.id)
                    OR EXISTS (SELECT 1 FROM segmentations s WHERE s.image_id = images.id)
                    OR EXISTS (SELECT 1 FROM image_tags g WHERE g.image_id = images.id)
                )
                """
            ),
            values,
        )
        await connection.execute(
            text(
                """
                UPDATE jobs SET total_images = c.total, annotated_images = c.annotated
                FROM (
                    SELECT i.job_id, count(*) AS total, count(*) FILTER (WHERE i.is_annotated) AS annotated
                    FROM images i JOIN jobs j ON j.id = i.job_id JOIN tasks t ON t.id = j.task_id
                    WHERE t.project_id = :project_id GROUP BY i.job_id
                ) c WHERE c.job_id = jobs.id
                """
            ),
            values,
        )
        await connection.execute(
            text(
                """
                UPDATE tasks SET total_images = c.total, annotated_images = c.annotated
                FROM (
                    SELECT j.task_id, sum(j.total_images) AS total, sum(j.annotated_images) AS annotated
                    FROM jobs j JOIN tasks t ON t.id = j.task_id
                    WHERE t.project_id = :project_id GROUP BY j.task_id
                ) c WHERE c.task_id = tasks.id
                """
            ),
            values,
        )

    @staticmethod
    async def stored(connection: AsyncConnection, project_id: int) -> dict[str, int]:
        """What the project holds, counted from its rows."""
        row = await connection.execute(
            text(
                """
                WITH pictures AS MATERIALIZED (
                    SELECT i.id FROM images i JOIN jobs j ON j.id = i.job_id JOIN tasks t ON t.id = j.task_id WHERE t.project_id = :project_id
                )
                SELECT
                    (SELECT count(*) FROM tasks WHERE project_id = :project_id) AS tasks,
                    (SELECT count(*) FROM jobs j JOIN tasks t ON t.id = j.task_id WHERE t.project_id = :project_id) AS jobs,
                    (SELECT count(*) FROM labels WHERE project_id = :project_id) AS labels,
                    (SELECT count(*) FROM pictures) AS images,
                    (SELECT count(*) FROM detections d JOIN pictures p ON p.id = d.image_id) AS boxes,
                    (SELECT count(*) FROM segmentations s JOIN pictures p ON p.id = s.image_id) AS polygons,
                    (SELECT count(*) FROM image_tags g JOIN pictures p ON p.id = g.image_id) AS image_tags,
                    (SELECT count(*) FROM detections d JOIN pictures p ON p.id = d.image_id, jsonb_object_keys(d.attributes))
                        + (SELECT count(*) FROM segmentations s JOIN pictures p ON p.id = s.image_id, jsonb_object_keys(s.attributes)) AS attribute_values
                """
            ),
            {"project_id": project_id},
        )
        return dict(row.mappings().one())
