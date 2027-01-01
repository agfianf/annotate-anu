"""Repository layer for SharedImage data access."""

from datetime import datetime, timezone
from uuid import UUID

from sqlalchemy import (
    ARRAY,
    Integer,
    String,
    Uuid,
    bindparam,
    case,
    delete,
    func,
    insert,
    literal,
    or_,
    select,
    update,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.data_management import project_images, shared_image_tags, shared_images, tags


class SharedImageRepository:
    """Async repository for shared image operations."""

    @staticmethod
    async def get_by_id(connection: AsyncConnection, image_id: UUID) -> dict | None:
        """Get shared image by ID."""
        stmt = select(shared_images).where(shared_images.c.id == image_id)
        result = await connection.execute(stmt)
        row = result.fetchone()
        return dict(row._mapping) if row else None

    @staticmethod
    async def get_by_file_path(connection: AsyncConnection, file_path: str) -> dict | None:
        """Get shared image by file path."""
        stmt = select(shared_images).where(shared_images.c.file_path == file_path)
        result = await connection.execute(stmt)
        row = result.fetchone()
        return dict(row._mapping) if row else None

    @staticmethod
    async def get_by_file_paths(connection: AsyncConnection, paths: list[str]) -> dict[str, dict]:
        """The registered images among `paths`, by path."""
        # One array parameter: a list of values stops at 32,767
        stmt = select(shared_images).where(
            shared_images.c.file_path == func.any(literal(paths, ARRAY(String)))
        )
        rows = (await connection.execute(stmt)).mappings().all()
        return {row["file_path"]: dict(row) for row in rows}

    @staticmethod
    async def insert_new(connection: AsyncConnection, rows: list[dict]) -> None:
        """Register files, leaving those alone that are registered already."""
        await connection.execute(
            pg_insert(shared_images).on_conflict_do_nothing(index_elements=["file_path"]), rows
        )

    @staticmethod
    async def without_channels(
        connection: AsyncConnection, project_id: int, after: UUID | None, limit: int
    ) -> list[tuple[UUID, str]]:
        """Id and path of the next images of the project into which nobody looked for their channels yet, in the order of their ids."""
        stmt = (
            select(shared_images.c.id, shared_images.c.file_path)
            .join(project_images, project_images.c.shared_image_id == shared_images.c.id)
            .where(
                project_images.c.project_id == project_id,
                shared_images.c.metadata["channels"].astext.is_(None),
            )
            .order_by(shared_images.c.id)
            .limit(limit)
        )
        if after:
            stmt = stmt.where(shared_images.c.id > after)
        return [tuple(row) for row in await connection.execute(stmt)]

    @staticmethod
    async def save_channels(connection: AsyncConnection, channels: dict[UUID, int]) -> None:
        """Keep how many channels each image has, 0 for one that cannot be read, beside what else is known about it."""
        if not channels:
            return
        # Locked in one order, so that two checks of the same images do not wait for each other
        ids = literal(sorted(channels), ARRAY(Uuid))
        await connection.execute(
            select(shared_images.c.id)
            .where(shared_images.c.id == func.any(ids))
            .order_by(shared_images.c.id)
            .with_for_update(key_share=True)
        )
        found = func.unnest(
            ids, literal([channels[id_] for id_ in sorted(channels)], ARRAY(Integer))
        )
        found = found.table_valued("id", "channels").render_derived(name="found")
        before = shared_images.c.metadata
        await connection.execute(
            update(shared_images)
            .where(shared_images.c.id == found.c.id)
            .values(
                # An image that was registered with nothing has a JSON null here, to which nothing can be added
                metadata=case(
                    (func.jsonb_typeof(before) == "object", before), else_=literal({}, JSONB)
                ).op("||")(func.jsonb_build_object("channels", found.c.channels))
            )
        )

    @staticmethod
    async def get_by_checksum(connection: AsyncConnection, checksum: str) -> dict | None:
        """Find image by checksum (for deduplication)."""
        stmt = select(shared_images).where(shared_images.c.checksum_sha256 == checksum)
        result = await connection.execute(stmt)
        row = result.fetchone()
        return dict(row._mapping) if row else None

    @staticmethod
    async def list_all(
        connection: AsyncConnection,
        page: int = 1,
        page_size: int = 50,
        search: str | None = None,
        tag_ids: list[UUID] | None = None,
    ) -> tuple[list[dict], int]:
        """List all shared images with pagination and filtering."""
        # Base query
        base_query = select(shared_images)

        if search:
            base_query = base_query.where(shared_images.c.filename.ilike(f"%{search}%"))

        if tag_ids:
            # Filter by tags - image must have ALL specified tags
            for tag_id in tag_ids:
                subquery = select(shared_image_tags.c.shared_image_id).where(
                    shared_image_tags.c.tag_id == tag_id
                )
                base_query = base_query.where(shared_images.c.id.in_(subquery))

        # Count total
        count_stmt = select(func.count()).select_from(base_query.subquery())
        total = (await connection.execute(count_stmt)).scalar() or 0

        # Get page
        stmt = (
            base_query.order_by(shared_images.c.created_at.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
        result = await connection.execute(stmt)
        items = [dict(row._mapping) for row in result.fetchall()]

        return items, total

    @staticmethod
    async def create(connection: AsyncConnection, data: dict) -> dict:
        """Register a new shared image."""
        stmt = insert(shared_images).values(**data).returning(shared_images)
        result = await connection.execute(stmt)
        row = result.fetchone()
        return dict(row._mapping)

    @staticmethod
    async def update(connection: AsyncConnection, image_id: UUID, data: dict) -> dict | None:
        """Update a shared image."""
        data["updated_at"] = datetime.now(timezone.utc)
        stmt = (
            update(shared_images)
            .where(shared_images.c.id == image_id)
            .values(**data)
            .returning(shared_images)
        )
        result = await connection.execute(stmt)
        row = result.fetchone()
        return dict(row._mapping) if row else None

    @staticmethod
    async def delete(connection: AsyncConnection, image_id: UUID) -> bool:
        """Delete a shared image."""
        stmt = delete(shared_images).where(shared_images.c.id == image_id)
        result = await connection.execute(stmt)
        return result.rowcount > 0

    @staticmethod
    async def get_tags(connection: AsyncConnection, image_id: UUID, project_id: int) -> list[dict]:
        """Get all tags for a shared image in a specific project context."""
        stmt = (
            select(tags)
            .join(shared_image_tags, tags.c.id == shared_image_tags.c.tag_id)
            .where(
                shared_image_tags.c.shared_image_id == image_id,
                shared_image_tags.c.project_id == project_id,
            )
            .order_by(tags.c.name)
        )
        result = await connection.execute(stmt)
        return [dict(row._mapping) for row in result.fetchall()]

    @staticmethod
    async def get_tags_bulk(
        connection: AsyncConnection,
        image_ids: list[UUID],
        project_id: int | None,
    ) -> dict[UUID, list[dict]]:
        """Get tags for many shared images in one query, grouped by image id.

        Each tag dict has the same shape as ``get_tags`` returns, and the tags
        for one image are ordered by name. Images with no tags are absent from
        the result, so callers should use ``.get(image_id, [])``. Images with the same tag share
        one dict for it: read them, do not change them.

        ``project_id=None`` returns tags across all projects (global registry).
        """
        if not image_ids:
            return {}

        # One array parameter, so any number of images is still a single short statement
        wanted = bindparam("image_ids", list(set(image_ids)), type_=ARRAY(Uuid))
        stmt = (
            select(tags, shared_image_tags.c.shared_image_id)
            .join(shared_image_tags, tags.c.id == shared_image_tags.c.tag_id)
            .where(shared_image_tags.c.shared_image_id == func.any(wanted))
            .order_by(tags.c.name, tags.c.id)
        )
        if project_id is not None:
            stmt = stmt.where(shared_image_tags.c.project_id == project_id)

        grouped: dict[UUID, list[dict]] = {}
        by_id: dict[UUID, dict] = {}
        for row in await connection.execute(stmt):
            tag = by_id.get(row.id)
            if tag is None:
                tag = by_id[row.id] = dict(row._mapping)
                del tag["shared_image_id"]
            grouped.setdefault(row.shared_image_id, []).append(tag)

        return grouped

    @staticmethod
    async def exists_by_paths(
        connection: AsyncConnection,
        file_paths: list[str],
    ) -> dict[str, UUID]:
        """Check which file paths already exist and return their IDs."""
        if not file_paths:
            return {}

        stmt = select(shared_images.c.file_path, shared_images.c.id).where(
            shared_images.c.file_path.in_(file_paths)
        )
        result = await connection.execute(stmt)
        return {row.file_path: row.id for row in result.fetchall()}

    @staticmethod
    async def projects_using(
        connection: AsyncConnection, *, image_id: UUID | None = None, path: str | None = None
    ) -> set[int]:
        """Projects with this image, or with an image at or below this share path, in their pool or in a job."""
        from app.models.image import images
        from app.models.job import jobs
        from app.models.task import tasks

        if image_id is not None:
            wanted = shared_images.c.id == image_id
        else:
            wanted = or_(
                shared_images.c.file_path == path,
                shared_images.c.file_path.startswith(f"{path}/", autoescape=True),
            )
        ids = select(shared_images.c.id).where(wanted)
        in_pool = select(project_images.c.project_id).where(
            project_images.c.shared_image_id.in_(ids)
        )
        in_job = (
            select(tasks.c.project_id)
            .select_from(images.join(jobs, images.c.job_id == jobs.c.id).join(tasks))
            .where(images.c.shared_image_id.in_(ids))
        )
        return set((await connection.execute(in_pool.union(in_job))).scalars())

    @staticmethod
    async def get_associated_jobs(
        connection: AsyncConnection,
        shared_image_id: UUID,
    ) -> list[dict]:
        """Get all jobs and tasks that include this shared image."""
        from app.models.image import images
        from app.models.job import jobs
        from app.models.task import tasks
        from app.models.user import users

        stmt = (
            select(
                jobs.c.id.label("job_id"),
                jobs.c.status.label("job_status"),
                jobs.c.sequence_number.label("job_sequence"),
                jobs.c.is_archived.label("job_is_archived"),
                tasks.c.id.label("task_id"),
                tasks.c.name.label("task_name"),
                tasks.c.status.label("task_status"),
                tasks.c.is_archived.label("task_is_archived"),
                jobs.c.assignee_id,
                users.c.email.label("assignee_email"),
                tasks.c.project_id,
            )
            .join(jobs, images.c.job_id == jobs.c.id)
            .join(tasks, jobs.c.task_id == tasks.c.id)
            .outerjoin(users, jobs.c.assignee_id == users.c.id)
            .where(images.c.shared_image_id == shared_image_id)
            .order_by(tasks.c.id, jobs.c.sequence_number)
        )

        result = await connection.execute(stmt)
        return [dict(row._mapping) for row in result.fetchall()]
