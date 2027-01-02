"""Temporary sets that the people of a project share.

Everybody in the project sees them. Annotators and above make them and add to them, and who made one or a maintainer puts it away and deletes it. What somebody may annotate in a set follows from the job of each image, and is not decided here.
"""

from datetime import datetime, timezone
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy.ext.asyncio import AsyncConnection

from app.dependencies.rbac import has_role
from app.repositories.image_set import ImageSetRepository
from app.repositories.stored_image_set import StoredImageSetRepository as Sets
from app.schemas.image_set import (
    MAX_SET_IMAGES,
    MAX_SETS,
    UNUSED_FOR,
    SetAdd,
    SetAdded,
    SetContent,
    SetCreate,
    SetInfo,
    SetLeftOut,
    SetLimit,
    SetList,
    SetsDeleted,
    SetSkipped,
)
from app.services.history import record
from app.services.image_set import ImageSetService, by_image

NOTHING_IN_A_JOB = (
    "None of these images is in a job yet. Put them in a task first, then they can be annotated"
)
NOTHING_LEFT = "Nothing of this is in the project any more. Refresh the page"
IN_ARCHIVE = "This set is in the archive. Bring it back first, or make a new one"


def _gone() -> HTTPException:
    return HTTPException(
        status.HTTP_404_NOT_FOUND, "This set is not there any more. Somebody may have deleted it"
    )


def _refused(message: str, code: int = status.HTTP_409_CONFLICT) -> HTTPException:
    return HTTPException(code, message)


def _archived_at(row: dict) -> datetime | None:
    """When it was put away, or when nobody had used it for long enough."""
    ends = row["used_at"] + UNUSED_FOR
    return row["archived_at"] or (ends if ends <= datetime.now(timezone.utc) else None)


def _can_manage(project: dict, row: dict) -> bool:
    """Who made it may have become a viewer since, who can change nothing."""
    role = "annotator" if row["created_by"] == project["_user_id"] else "maintainer"
    return has_role(project["_user_role"], role)


def _info(project: dict, row: dict) -> SetInfo:
    archived_at = _archived_at(row)
    return SetInfo(
        **{name: row[name] for name in ("id", "project_id", "name", "image_count", "made_by")},
        **{name: row[name] for name in ("created_at", "changed_at", "opened_count")},
        added_count=max(0, row["image_count"] - row["made_with"]),
        is_mine=row["created_by"] == project["_user_id"],
        can_manage=_can_manage(project, row),
        archived_at=archived_at,
        kept_until=None if archived_at else row["used_at"] + UNUSED_FOR,
    )


def _merged(rows: list[dict]) -> dict[UUID, dict]:
    """The images of all additions in their order, each once, with all matches on it and the reasons for them."""
    merged: dict[UUID, dict] = {}
    for row in rows:
        known = merged.setdefault(row["image_id"], {"matches": {}, "reasons": {}})
        known["matches"] |= dict.fromkeys(row["matches"])
        if row["matches"] and row["why"]:
            known["reasons"][row["why"]] = None
    return {
        image_id: {"matches": list(known["matches"]), "why": " or ".join(known["reasons"])}
        for image_id, known in merged.items()
    }


class StoredImageSetService:
    @staticmethod
    async def _row(connection: AsyncConnection, project: dict, set_id: UUID) -> dict:
        found = await Sets.of_project(connection, project["id"], project["_user_id"], set_id)
        if not found:
            raise _gone()
        return found[0]

    @staticmethod
    async def info(connection: AsyncConnection, project: dict, set_id: UUID) -> SetInfo:
        return _info(project, await StoredImageSetService._row(connection, project, set_id))

    @staticmethod
    async def _locked(connection: AsyncConnection, project: dict, set_id: UUID) -> dict:
        row = await Sets.lock(connection, project["id"], set_id)
        if not row:
            raise _gone()
        return row

    @staticmethod
    async def _managed(connection: AsyncConnection, project: dict, set_id: UUID) -> dict:
        row = await StoredImageSetService._locked(connection, project, set_id)
        if not _can_manage(project, row):
            raise _refused(
                "Only who made this set or a maintainer can do this", status.HTTP_403_FORBIDDEN
            )
        return row

    @staticmethod
    async def of_project(connection: AsyncConnection, project: dict) -> SetList:
        rows = await Sets.of_project(connection, project["id"], project["_user_id"])
        return SetList(
            sets=[_info(project, row) for row in rows],
            limit=await StoredImageSetService._limit(connection, project),
            can_change_limit=has_role(project["_user_role"], "maintainer"),
        )

    @staticmethod
    async def _limit(connection: AsyncConnection, project: dict) -> int:
        return await Sets.limit(connection, project["id"]) or MAX_SETS

    @staticmethod
    async def set_limit(connection: AsyncConnection, project: dict, payload: SetLimit) -> SetLimit:
        await Sets.set_limit(connection, project["id"], payload.limit)
        return payload

    @staticmethod
    async def read(connection: AsyncConnection, project: dict, set_id: UUID) -> SetContent:
        row = await StoredImageSetService._row(connection, project, set_id)
        on_image = _merged(await Sets.content(connection, set_id))
        found, _ = await ImageSetRepository.of_ids(
            connection, project["id"], list(on_image), len(on_image)
        )
        by_id = {image["id"]: image for image in found}
        # As they were put in, which the order of the gallery must not change while somebody works
        images = [by_id[image_id] for image_id in on_image if image_id in by_id]
        described = await ImageSetService.describe(
            connection,
            project,
            images,
            on_image,
            len(images),
            SetSkipped(gone=max(0, row["image_count"] - len(images))),
        )
        opened = await Sets.opened(connection, set_id, project["_user_id"])
        return SetContent(
            **described,
            set=_info(project, row),
            explore=row["explore"],
            opened=[image_id for image_id in opened if image_id in by_id],
            left_out=SetLeftOut(**await Sets.left_out(connection, set_id)),
        )

    @staticmethod
    async def create(connection: AsyncConnection, project: dict, payload: SetCreate) -> SetInfo:
        count = await Sets.count(connection, project["id"])
        limit = await StoredImageSetService._limit(connection, project)
        if count >= limit:
            raise _refused(
                f"This project is full: {count:,} of {limit:,} temporary sets, with those in the archive. Delete some of yours or add to one that is there. A maintainer can delete any of them and raise the limit"
            )
        rows, matches, left_out = await StoredImageSetService._found(connection, project, payload)
        matches = matches or payload.matches
        set_id = await Sets.create(
            connection,
            project_id=project["id"],
            name=payload.name,
            explore=payload.explore,
            created_by=project["_user_id"],
            made_with=len(rows),
            image_count=len(rows),
        )
        await Sets.add(
            connection,
            [(row["id"], matches.get(row["id"], [])) for row in rows],
            set_id=set_id,
            user_id=project["_user_id"],
            why=payload.why,
            **left_out.model_dump(),
        )
        await record(
            connection,
            project["id"],
            project["_user_id"],
            "set",
            "created",
            entity_id=set_id,
            name=payload.name,
            detail={"count": len(rows)},
        )
        return await StoredImageSetService.info(connection, project, set_id)

    @staticmethod
    async def _found(
        connection: AsyncConnection, project: dict, payload: SetAdd
    ) -> tuple[list[dict], dict[UUID, list[UUID]], SetLeftOut]:
        """What a request finds, which is at least one image."""
        rows, matches, total, skipped = await ImageSetService.find(
            connection, project["id"], payload.request
        )
        if not rows:
            raise _refused(NOTHING_IN_A_JOB if skipped.without_job else NOTHING_LEFT)
        left_out = SetLeftOut(without_job=skipped.without_job, over_limit=total - len(rows))
        return rows, by_image(matches), left_out

    @staticmethod
    async def add(
        connection: AsyncConnection, project: dict, set_id: UUID, payload: SetAdd
    ) -> SetAdded:
        """Puts more images at the end. One that is in it already keeps its place, and gets the new matches as well."""
        rows, matches, left_out = await StoredImageSetService._found(connection, project, payload)
        row = await StoredImageSetService._locked(connection, project, set_id)
        if _archived_at(row):
            raise _refused(IN_ARCHIVE)
        inside = _merged(await Sets.content(connection, set_id))
        ids = [image["id"] for image in rows]
        known = [image_id for image_id in ids if image_id in inside]
        new = [image_id for image_id in ids if image_id not in inside]
        # Images deleted from the project take no room
        fitting = new[: max(0, MAX_SET_IMAGES - len(inside))]
        left_out.over_limit += len(new) - len(fitting)
        objects = sum(
            len(set(matches.get(image_id, [])) - set(inside[image_id]["matches"]))
            for image_id in known
        )
        addition_id = None
        # Also when all of it was there: then it stays if the addition that brought it is taken back
        if known or fitting:
            addition_id = await Sets.add(
                connection,
                [(image_id, matches.get(image_id, [])) for image_id in (*known, *fitting)],
                set_id=set_id,
                user_id=project["_user_id"],
                why=payload.why,
                **left_out.model_dump(),
            )
        now = datetime.now(timezone.utc)
        is_other = bool(fitting or objects)
        await Sets.update(
            connection,
            set_id,
            used_at=now,
            image_count=row["image_count"] + len(fitting),
            **({"changed_at": now} if is_other else {}),
        )
        return SetAdded(
            set=await StoredImageSetService.info(connection, project, set_id),
            addition_id=addition_id if is_other else None,
            images=len(fitting),
            objects=objects,
            known=len(known),
            first_image_id=next(iter((*fitting, *known)), None),
            left_out=left_out,
        )

    @staticmethod
    async def take_back(
        connection: AsyncConnection, project: dict, set_id: UUID, addition_id: int
    ) -> SetInfo:
        """Removes one addition. What another one asked for too stays."""
        row = await StoredImageSetService._locked(connection, project, set_id)
        first, *others = await Sets.additions(connection, set_id)
        addition = next((one for one in others if one["id"] == addition_id), None)
        if not addition:
            raise _refused(
                "This was taken back already, or the set was made with it",
                status.HTTP_404_NOT_FOUND,
            )
        if addition["user_id"] != project["_user_id"] and not has_role(
            project["_user_role"], "maintainer"
        ):
            raise _refused(
                "Only who added this or a maintainer can take it back", status.HTTP_403_FORBIDDEN
            )
        content = await Sets.content(connection, set_id)
        stays = {one["image_id"] for one in content if one["addition_id"] != addition_id}
        goes = {one["image_id"] for one in content} - stays
        await Sets.remove_addition(connection, addition_id)
        await Sets.forget_opened(connection, set_id, goes)
        await Sets.update(
            connection,
            set_id,
            changed_at=datetime.now(timezone.utc),
            image_count=row["image_count"] - len(goes),
        )
        return await StoredImageSetService.info(connection, project, set_id)

    @staticmethod
    async def set_archived(
        connection: AsyncConnection, project: dict, set_id: UUID, is_archived: bool
    ) -> SetInfo:
        row = await StoredImageSetService._managed(connection, project, set_id)
        # Twice the same, as from two people, is no mistake
        if bool(_archived_at(row)) != is_archived:
            now = datetime.now(timezone.utc)
            values = {"archived_at": now} if is_archived else {"archived_at": None, "used_at": now}
            await Sets.update(connection, set_id, **values)
        return await StoredImageSetService.info(connection, project, set_id)

    @staticmethod
    async def delete(connection: AsyncConnection, project: dict, set_id: UUID) -> None:
        row = await StoredImageSetService._managed(connection, project, set_id)
        await StoredImageSetService._delete(connection, project, {set_id: row})

    @staticmethod
    async def _delete(connection: AsyncConnection, project: dict, rows: dict[UUID, dict]) -> None:
        """Several at once are one entry in the history, which then has no name."""
        await Sets.delete(connection, rows)
        only = next(iter(rows.values())) if len(rows) == 1 else None
        if rows:
            await record(
                connection,
                project["id"],
                project["_user_id"],
                "set",
                "deleted",
                entity_id=only and only["id"],
                name=only and only["name"],
                detail=None if only else {"count": len(rows)},
            )

    @staticmethod
    async def delete_several(
        connection: AsyncConnection, project: dict, set_ids: list[UUID]
    ) -> SetsDeleted:
        """All of them or none. One that somebody else deleted meanwhile is no mistake."""
        found = await Sets.makers(connection, project["id"], set_ids)
        if not all(_can_manage(project, row) for row in found.values()):
            raise _refused(
                "Some of these sets are of other people, which only a maintainer can delete. Nothing was deleted",
                status.HTTP_403_FORBIDDEN,
            )
        await StoredImageSetService._delete(connection, project, found)
        return SetsDeleted(deleted=len(found))

    @staticmethod
    async def mark_opened(
        connection: AsyncConnection, project: dict, set_id: UUID, image_ids: list[UUID]
    ) -> SetInfo:
        await StoredImageSetService._row(connection, project, set_id)
        await Sets.mark_opened(connection, set_id, project["_user_id"], image_ids)
        await Sets.touch(connection, set_id, datetime.now(timezone.utc) - UNUSED_FOR)
        return await StoredImageSetService.info(connection, project, set_id)
