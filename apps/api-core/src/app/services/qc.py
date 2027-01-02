"""QC review service.

Consolidation mirrors the standalone QC tool's Delphi step, widened from a
good/bad vote to good/refine/bad.
"""

import json
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncConnection

from app.core.security import create_qc_crop_token, verify_qc_crop_token
from app.dependencies.rbac import (
    APPROVED_IS_CLOSED,
    allows_job,
    has_role,
    is_restricted,
    resolve_project_access,
)
from app.helpers.logger import logger
from app.models.job import jobs
from app.repositories.history import HistoryRepository
from app.repositories.prediction import PredictionRepository
from app.repositories.qc import QCItemRepository, QCSessionRepository, QCVerdictRepository
from app.repositories.task import TaskRepository
from app.schemas.auth import UserBase
from app.schemas.preview import PreviewPicture
from app.services import job_status as statuses
from app.services.history import Work, record_job_change, record_work
from app.services.job_status import JobStatusService
from app.services.preview import previews_of_job_images
from app.services.project import name_of
from app.services.project_image import thumbnail_url
from app.services.roi_crop import bbox_of, roi_crop_service
from app.services.storage_connection import StorageConnectionService
from app.services.storage_s3 import S3Service

DEFAULT_CONFIG = {"replicas": 1, "agreement_threshold": 0.66, "max_votes": 3}


def consolidate_votes(votes: list[dict], config: dict) -> dict:
    """Majority-consolidate one item's raw votes into a single datapoint.

    Parameters
    ----------
    votes : list[dict]
        Raw verdict rows for one item
    config : dict
        replicas, agreement_threshold and max_votes

    Returns
    -------
    dict
        Consolidated verdict with agreement and settled/consensus flags
    """
    replicas = config.get("replicas", 1)
    threshold = config.get("agreement_threshold", 0.66)
    max_votes = config.get("max_votes", 3)

    n = len(votes)
    if n == 0:
        return {
            "verdict": "bad",
            "tag": None,
            "n_votes": 0,
            "agreement": 0.0,
            "consensus": False,
            "settled": False,
            "votes": {},
        }

    counts = Counter(v["verdict"] for v in votes)
    majority, majority_n = counts.most_common(1)[0]
    agreement = majority_n / n
    consensus = agreement >= threshold
    settled = n >= replicas and (consensus or n >= max_votes)

    # The reason of somebody who was outvoted is no reason for the verdict
    tags = [v["tag"] for v in votes if v.get("tag") and (not consensus or v["verdict"] == majority)]
    tag = Counter(tags).most_common(1)[0][0] if tags else None

    return {
        "verdict": majority if consensus else ("disputed" if settled else majority),
        "tag": tag,
        "n_votes": n,
        "agreement": round(agreement, 3),
        "consensus": consensus,
        "settled": settled,
        "votes": {str(v["reviewer_id"]): v["verdict"] for v in votes},
    }


def agreed_labels(rows: list[dict], corrections: list[dict]) -> dict[str, UUID]:
    """item_key -> the label that most reviewers said the crop actually is.

    Only those who gave the verdict that won have a say. Where no verdict won, or as many name one label as another, there is none and the crop keeps its label.
    """
    winning = {row["item_key"]: row["verdict"] for row in rows if row["consensus"]}
    named: dict[str, Counter] = {}
    for vote in corrections:
        if winning.get(vote["item_key"]) == vote["verdict"]:
            named.setdefault(vote["item_key"], Counter())[vote["corrected_label_id"]] += 1
    agreed = {}
    for key, counts in named.items():
        (label_id, most), *others = counts.most_common(2)
        if not others or others[0][1] < most:
            agreed[key] = label_id
    return agreed


def manifest_key(key: str | None, session: dict) -> str:
    """Resolve the object key the manifest is written to, keeping it a manifest.

    The caller may name the key, so without this the publish endpoints would happily
    PUT JSON over any object in the bucket — including the source images the endpoint
    promises never to touch. Restricting it to a ``.json`` object under ``qc/`` keeps a
    custom key useful while confining the write to the QC namespace.
    """
    if not key:
        return f"qc/{session['name'].replace('/', '_')}-{session['id']}.json"

    candidate = key.strip().lstrip("/")
    segments = candidate.split("/")
    if (
        not candidate.startswith("qc/")
        or not candidate.endswith(".json")
        or any(s in ("", ".", "..") for s in segments)
    ):
        raise HTTPException(
            status_code=422,
            detail="Manifest key must be a .json object under 'qc/'",
        )
    return candidate


def _session_not_found() -> HTTPException:
    return HTTPException(status_code=404, detail="QC session not found")


def _require_role(role: str, required: str) -> None:
    if not has_role(role, required):
        raise HTTPException(
            status_code=403, detail=f"This action requires at least '{required}' role"
        )


def _session_ref(session: dict) -> dict:
    return {"id": str(session["id"]), "name": session["name"], "mode": session["mode"]}


def _verdict_counts(entries: list[dict]) -> dict[str, int]:
    return {
        v: sum(1 for e in entries if e["verdict"] == v)
        for v in ("good", "refine", "bad", "disputed")
    }


def _refine_items(entries: list[dict]) -> list[str]:
    return [e["item"] for e in entries if e["verdict"] == "refine"]


def _as_uuid(value: str) -> UUID | None:
    try:
        return UUID(value)
    except ValueError:
        return None


def _ids_in(item_keys: list[str]) -> set[UUID]:
    """The ids among these item keys: a client may make up a key, and nothing has such an id."""
    return {item_id for key in item_keys if (item_id := _as_uuid(key))}


def _label_fields(row: dict) -> dict:
    return {
        "label_id": str(row["label_id"]) if row["label_id"] else None,
        "label_name": row["label_name"],
        "label_color": row["label_color"],
    }


class QCService:
    """Business rules for QC sessions, review queues, verdicts and their export."""

    # ------------------------------------------------------------------ sessions

    @staticmethod
    async def create_session(
        connection: AsyncConnection, data: dict, current_user: UserBase
    ) -> dict:
        """Create a session, for annotators and up, on a job of that project or on all of it."""
        project_id, job_id = data["project_id"], data.get("job_id")
        access = await resolve_project_access(connection, project_id, current_user)
        if not access:
            # The same answer for a project that does not exist and one the caller is not in
            raise HTTPException(status_code=404, detail="Project not found")
        role, membership = access
        _require_role(role, "annotator")

        if job_id is not None:
            origin = await QCSessionRepository.get_job_origin(connection, job_id)
            if (
                not origin
                or origin["project_id"] != project_id
                or not allows_job(membership, origin["task_id"], job_id)
            ):
                raise HTTPException(status_code=404, detail="Job not found in this project")
        elif is_restricted(membership):
            raise HTTPException(
                status_code=403,
                detail="Your access to this project is limited to some of its jobs, so a session needs one of those as job_id",
            )

        data["config"] = data.get("config") or DEFAULT_CONFIG
        return await QCSessionRepository.create(connection, {**data, "created_by": current_user.id})

    @staticmethod
    async def get_session(connection: AsyncConnection, session_id: UUID) -> dict | None:
        return await QCSessionRepository.get_by_id(connection, session_id)

    @staticmethod
    async def require_session(
        connection: AsyncConnection,
        session_id: UUID,
        current_user: UserBase,
        role: str = "viewer",
        creator_role: str | None = None,
    ) -> dict:
        """The session, if the caller may act on it.

        Parameters
        ----------
        connection : AsyncConnection
            Database connection
        session_id : UUID
            QC session
        current_user : UserBase
            Caller
        role : str
            Project role the action needs
        creator_role : str | None
            Lower role that is enough for whoever created the session

        Raises
        ------
        HTTPException
            404 when the session is unknown, its project is not the caller's, or it reaches beyond the tasks and jobs the caller is limited to; 403 when the role is too low
        """
        session = await QCSessionRepository.get_by_id(connection, session_id)
        if not session:
            raise _session_not_found()
        access = await resolve_project_access(connection, session["project_id"], current_user)
        if not access:
            raise _session_not_found()
        user_role, membership = access

        if is_restricted(membership):
            # A project-wide session covers jobs outside the restriction, so it is closed too
            job_id = session["job_id"]
            if job_id is None:
                raise _session_not_found()
            origin = await QCSessionRepository.get_job_origin(connection, job_id)
            if (
                not origin
                or origin["project_id"] != session["project_id"]
                or not allows_job(membership, origin["task_id"], job_id)
            ):
                raise _session_not_found()

        if creator_role and session["created_by"] == current_user.id:
            role = creator_role
        _require_role(user_role, role)
        return session

    @staticmethod
    async def _with_progress(connection: AsyncConnection, sessions: list[dict]) -> list[dict]:
        """Add each session's verdict stats, how many annotated images it can serve and, where crops are judged, how many of those."""
        if not sessions:
            return sessions
        stats = await QCService.stats_by_session(connection, [s["id"] for s in sessions])

        job_ids = [s["job_id"] for s in sessions if s["job_id"] is not None]
        per_job = (
            await QCItemRepository.count_reviewable_by_job(connection, job_ids) if job_ids else {}
        )
        project_ids = [s["project_id"] for s in sessions if s["job_id"] is None]
        per_project = (
            await QCItemRepository.count_reviewable_by_project(connection, project_ids)
            if project_ids
            else {}
        )

        crops: dict[tuple[int, int], int] = {}
        crops_of_project: dict[int, int] = defaultdict(int)
        if of_crops := [s for s in sessions if s["mode"] == "roi"]:
            crops = await QCItemRepository.count_crops(
                connection,
                {s["project_id"] for s in of_crops if s["job_id"] is None},
                {s["job_id"] for s in of_crops if s["job_id"] is not None},
            )
            for (project_id, _), count in crops.items():
                crops_of_project[project_id] += count

        for session in sessions:
            session["stats"] = stats[session["id"]]
            job_id = session["job_id"]
            session["total_items"] = (
                per_project.get(session["project_id"], 0)
                if job_id is None
                else per_job.get((session["project_id"], job_id), 0)
            )
            session["total_crops"] = None
            if session["mode"] == "roi":
                session["total_crops"] = (
                    crops_of_project[session["project_id"]]
                    if job_id is None
                    else crops.get((session["project_id"], job_id), 0)
                )
        return sessions

    @staticmethod
    async def list_sessions(
        connection: AsyncConnection, current_user: UserBase, project_id: int | None = None
    ) -> list[dict]:
        visible_to = None if current_user.role == "admin" else current_user.id
        sessions = await QCSessionRepository.list_newest_first(connection, project_id, visible_to)
        return await QCService._with_progress(connection, sessions)

    @staticmethod
    async def list_previews(
        connection: AsyncConnection, session_ids: list[UUID], limit: int, current_user: UserBase
    ) -> dict[UUID, list[PreviewPicture]]:
        """At most `limit` pictures for each session, those the caller still has to judge first, in the order of the queue.

        An id is left out when it has no pictures, does not exist or is closed to the caller, and the answer does not tell which.
        """
        visible_to = None if current_user.role == "admin" else current_user.id
        ids = [
            session["id"]
            for session in await QCSessionRepository.list_newest_first(
                connection, visible_to=visible_to, session_ids=session_ids
            )
        ]
        if not ids:
            return {}
        waiting = await QCItemRepository.first_images(
            connection, ids, limit, waiting_for=current_user.id
        )
        chosen = {
            session_id: {picture.id: picture for picture in waiting.get(session_id, ())}
            for session_id in ids
        }
        short = [session_id for session_id in ids if len(chosen[session_id]) < limit]
        if short:
            # Twice as many, as they can be the ones that are chosen already
            for session_id, found in (
                await QCItemRepository.first_images(connection, short, 2 * limit)
            ).items():
                for picture in found:
                    if len(chosen[session_id]) < limit:
                        chosen[session_id].setdefault(picture.id, picture)

        previews = await previews_of_job_images(
            connection,
            {picture.image_id: picture for found in chosen.values() for picture in found.values()},
        )
        return {
            session_id: [previews[picture.image_id] for picture in found.values()]
            for session_id, found in chosen.items()
            if found
        }

    @staticmethod
    async def describe_session(
        connection: AsyncConnection, session_id: UUID, current_user: UserBase
    ) -> dict:
        session = await QCService.require_session(connection, session_id, current_user)
        return (await QCService._with_progress(connection, [session]))[0]

    @staticmethod
    async def delete_session(
        connection: AsyncConnection, session_id: UUID, current_user: UserBase
    ) -> dict:
        """Delete a session and return what it was."""
        session = await QCService.require_session(
            connection, session_id, current_user, "maintainer", creator_role="annotator"
        )
        await QCSessionRepository.delete(connection, session_id)
        return session

    @staticmethod
    async def ensure_review_session(
        connection: AsyncConnection,
        job_id: int,
        created_by: UUID | None = None,
        mode: str = "instance",
    ) -> dict | None:
        """Make sure a job entering review has a QC session waiting for it.

        Returns the existing session if there already is one, so repeated
        transitions do not pile up duplicates.
        """
        existing = await QCSessionRepository.get_by_job(connection, job_id, mode)
        if existing:
            return existing

        origin = await QCSessionRepository.get_job_origin(connection, job_id)
        if not origin or origin["project_id"] is None:
            return None

        return await QCSessionRepository.create(
            connection,
            {
                "project_id": origin["project_id"],
                "name": f"{origin['name']} · job {origin['sequence_number'] or job_id} QC",
                "mode": mode,
                "job_id": job_id,
                "config": DEFAULT_CONFIG,
                "created_by": created_by,
            },
        )

    # ------------------------------------------------------------------ queues

    @staticmethod
    async def queue(
        connection: AsyncConnection,
        session_id: UUID,
        current_user: UserBase,
        limit: int,
        include_reviewed: bool,
        annotated_only: bool,
        item_key: str | None = None,
    ) -> dict:
        """Next images for one reviewer, each with its shapes (polygons first, then boxes).

        With an `item_key` only that image, if the session covers it, also when it is judged already or has lost its annotations since.
        """
        session = await QCService.require_session(connection, session_id, current_user)
        only = None
        if item_key is not None:
            only, include_reviewed, annotated_only = _ids_in([item_key]), True, False
        remaining, page = await QCItemRepository.image_queue(
            connection, session, current_user.id, limit, include_reviewed, annotated_only, only
        )
        image_ids = [img["id"] for img in page]

        shapes: dict[str, list[dict]] = {str(i): [] for i in image_ids}
        if image_ids:
            for row in await QCItemRepository.polygons_for_images(connection, image_ids):
                shapes[str(row["image_id"])].append(
                    {
                        "id": str(row["id"]),
                        "type": "polygon",
                        "polygon": row["polygon"],
                        **_label_fields(row),
                        "confidence": row["confidence"],
                    }
                )
            for row in await QCItemRepository.boxes_for_images(connection, image_ids):
                shapes[str(row["image_id"])].append(
                    {
                        "id": str(row["id"]),
                        "type": "bbox",
                        "bbox": [row["x_min"], row["y_min"], row["x_max"], row["y_max"]],
                        **_label_fields(row),
                        "confidence": row["confidence"],
                    }
                )

        pictures, people = {}, {}
        if page:
            pictures = await QCItemRepository.pictures_of(connection, image_ids)
            people = await QCItemRepository.annotators_of(connection, image_ids)
        items = [
            {
                "item_key": str(img["id"]),
                "image_id": str(img["id"]),
                "job_id": img["job_id"],
                "filename": img["filename"],
                "s3_key": img["s3_key"],
                "width": img["width"],
                "height": img["height"],
                "thumbnail_url": (
                    thumbnail_url(pictures[img["id"]].file_path) if img["id"] in pictures else None
                ),
                "annotated_by": (name_of(people[img["id"]]) if img["id"] in people else None),
                "shapes": shapes[str(img["id"])],
            }
            for img in page
        ]
        return {"items": items, "remaining": remaining, "mode": session["mode"]}

    @staticmethod
    async def roi_tiles(
        connection: AsyncConnection,
        session_id: UUID,
        current_user: UserBase,
        limit: int,
        label_id: UUID | None,
        include_reviewed: bool,
        item_keys: list[str] | None = None,
    ) -> dict:
        """Crops for one reviewer, each with a signed URL, plus the session's class counts.

        With `item_keys` only those crops, as far as the session covers them, also when they are judged already, and all of them whatever the limit.
        """
        session = await QCService.require_session(connection, session_id, current_user)
        only = None
        if item_keys is not None:
            only, include_reviewed, limit = _ids_in(item_keys), True, len(item_keys)
        remaining, rows = await QCItemRepository.roi_queue(
            connection, session, current_user.id, limit, label_id, include_reviewed, only
        )
        tiles = [
            {
                "item_key": str(row["id"]),
                "image_id": str(row["image_id"]),
                "filename": row["filename"],
                **_label_fields(row),
                "confidence": row["confidence"],
                "crop_url": (
                    f"/api/v1/qc/crop/{row['id']}?token={create_qc_crop_token(str(row['id']))}"
                ),
            }
            for row in rows
        ]
        classes = [
            {**_label_fields(row), "count": row["n"]}
            for row in await QCItemRepository.class_counts(connection, session)
        ]
        return {"tiles": tiles, "remaining": remaining, "classes": classes}

    @staticmethod
    async def crop(connection: AsyncConnection, annotation_id: UUID, token: str | None) -> Path:
        """Authorise a crop request by its signed token and return the cached JPEG."""
        # A missing token gets the same 403 as a bad one: whether the annotation exists is itself information an anonymous caller should not get, so this comes before any query
        if not token or not verify_qc_crop_token(token, str(annotation_id)):
            raise HTTPException(status_code=403, detail="Invalid or expired crop token")

        row = await QCItemRepository.crop_source(connection, annotation_id)
        if not row:
            raise HTTPException(status_code=404, detail="Annotation not found")

        bbox = bbox_of(row)
        if bbox is None:
            raise HTTPException(status_code=422, detail="Annotation has no usable geometry")

        try:
            return await roi_crop_service.get_or_create(str(annotation_id), row["s3_key"], bbox)
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc))
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc))

    @staticmethod
    async def refine_queue(
        connection: AsyncConnection, session_id: UUID, current_user: UserBase
    ) -> dict:
        session = await QCService.require_session(connection, session_id, current_user)
        items = [
            {
                "item_key": r["item_key"],
                "image_id": str(r["image_id"]) if r["image_id"] else None,
                "filename": r["filename"],
                "s3_key": r["s3_key"],
                "job_id": r["job_id"],
                "n_votes": r["n_votes"],
                "agreement": r["agreement"],
            }
            for r in await QCVerdictRepository.list_refine(connection, session)
        ]
        return {"session": {"id": str(session["id"]), "name": session["name"]}, "items": items}

    @staticmethod
    async def items_by_verdict(
        connection: AsyncConnection,
        session_id: UUID,
        current_user: UserBase,
        verdicts: list[str],
        limit: int,
        offset: int,
        tag: str | None = None,
    ) -> dict:
        """The images, or in roi mode the crops, that ended up with one of these verdicts, and how often each reason was given for these verdicts.

        A `tag` narrows the items and their total to one reason, but not the reasons, so that another one can be chosen. Each picture has what is drawn on that image and not in another job on the same picture.

        An item whose image is gone, or no longer in the session's scope, stays in the list without an image, so that the list always holds as many items as the session's statistics count.
        """
        session = await QCService.require_session(connection, session_id, current_user)
        total, rows = await QCVerdictRepository.page_by_verdict(
            connection, session_id, verdicts, tag, limit, offset
        )
        reasons = await QCVerdictRepository.count_by_tag(connection, session_id, verdicts)
        # Clients choose the item key, so not every key is an id
        ids = {row["item_key"]: item_id for row in rows if (item_id := _as_uuid(row["item_key"]))}
        found = (
            await QCItemRepository.images_of(connection, session, list(ids.values())) if ids else {}
        )
        pictures = {}
        if found:
            image_ids = {image["image_id"] for image in found.values()}
            pictures = await previews_of_job_images(
                connection, await QCItemRepository.pictures_of(connection, image_ids)
            )
        items = []
        for row in rows:
            image = found.get(ids.get(row["item_key"]))
            crop_url = None
            if image and session["mode"] == "roi":
                item_id = str(image["item_id"])
                crop_url = f"/api/v1/qc/crop/{item_id}?token={create_qc_crop_token(item_id)}"
            items.append(
                {
                    "item_key": row["item_key"],
                    "verdict": row["verdict"],
                    "tag": row["tag"],
                    "image_id": str(image["image_id"]) if image else None,
                    "job_id": image["job_id"] if image else None,
                    "filename": image["filename"] if image else None,
                    "s3_key": image["s3_key"] if image else None,
                    "crop_url": crop_url,
                    "picture": pictures.get(image["image_id"]) if image else None,
                }
            )
        return {"items": items, "total": total, "reasons": reasons}

    # ------------------------------------------------------------------ verdicts

    @staticmethod
    async def record_verdicts(
        connection: AsyncConnection, session: dict, reviewer_id: UUID, verdicts: list[dict]
    ) -> list[dict]:
        """Upsert one reviewer's verdicts, then recompute the consolidation of the items they touch.

        Each entry has item_key and verdict, and optionally image_id, tag, corrected_label_id and note. Returns one consolidation per entry, in order.
        """
        # One row per item: a repeated item takes the later vote but keeps the image the first one named
        rows: dict[str, dict] = {}
        for entry in verdicts:
            key = entry["item_key"]
            image_id = rows[key]["image_id"] if key in rows else entry.get("image_id")
            rows[key] = {
                "session_id": session["id"],
                "item_key": key,
                "image_id": image_id,
                "reviewer_id": reviewer_id,
                "verdict": entry["verdict"],
                "tag": entry.get("tag"),
                "corrected_label_id": entry.get("corrected_label_id"),
                "note": entry.get("note"),
            }
        await QCService._require_in_session(connection, session, list(rows.values()))
        await QCVerdictRepository.upsert(connection, list(rows.values()))

        votes = await QCVerdictRepository.list_for_items(connection, session["id"], list(rows))
        image_ids = {key: row["image_id"] for key, row in rows.items()}
        consolidated = await QCService._reconsolidate(connection, session, image_ids, votes)
        return [consolidated[entry["item_key"]] for entry in verdicts]

    @staticmethod
    async def _require_in_session(
        connection: AsyncConnection, session: dict, rows: list[dict]
    ) -> None:
        """Refuse verdicts that name an image the session does not cover or a label of another project.

        Syncing writes to what a verdict names, so without this a reviewer of one project could change another's rows.
        """
        image_ids = {row["image_id"] for row in rows if row["image_id"]}
        if image_ids:
            found = await QCItemRepository.images_in_scope(connection, session, list(image_ids))
            if missing := image_ids - found:
                raise HTTPException(
                    status_code=400,
                    detail=f"Image {min(missing, key=str)} is not part of this QC session",
                )

        label_ids = {row["corrected_label_id"] for row in rows if row["corrected_label_id"]}
        if label_ids:
            found = await QCItemRepository.labels_of_project(
                connection, session["project_id"], list(label_ids)
            )
            if missing := label_ids - found:
                raise HTTPException(
                    status_code=400,
                    detail=f"Label {min(missing, key=str)} does not belong to this project",
                )

    @staticmethod
    async def _reconsolidate(
        connection: AsyncConnection, session: dict, image_ids: dict, votes: list[dict]
    ) -> dict[str, dict]:
        """Rewrite the consolidated rows of `image_ids`' items from their raw votes."""
        config = session.get("config") or DEFAULT_CONFIG
        by_item: dict[str, list[dict]] = {key: [] for key in image_ids}
        for vote in votes:
            by_item[vote["item_key"]].append(vote)
        consolidated = {
            key: consolidate_votes(item_votes, config) for key, item_votes in by_item.items()
        }
        await QCVerdictRepository.upsert_consolidated(
            connection,
            [
                {"session_id": session["id"], "item_key": key, "image_id": image_ids[key], **result}
                for key, result in consolidated.items()
            ],
        )
        return {key: {"item_key": key, **result} for key, result in consolidated.items()}

    @staticmethod
    async def undo_verdict(
        connection: AsyncConnection, session: dict, item_key: str, reviewer_id: UUID
    ) -> dict:
        """Remove this reviewer's verdict for an item and reconsolidate."""
        await QCVerdictRepository.delete(connection, session["id"], item_key, reviewer_id)
        votes = await QCVerdictRepository.list_for_items(connection, session["id"], [item_key])
        if not votes:
            await QCVerdictRepository.delete_consolidated(connection, session["id"], item_key)
            return {"item_key": item_key, "n_votes": 0, "verdict": None}
        image_ids = {item_key: votes[0]["image_id"]}
        return (await QCService._reconsolidate(connection, session, image_ids, votes))[item_key]

    @staticmethod
    async def stats_by_session(
        connection: AsyncConnection, session_ids: list[UUID]
    ) -> dict[UUID, dict[str, Any]]:
        counts = await QCVerdictRepository.count_by_verdict(connection, session_ids)
        totals = await QCVerdictRepository.totals(connection, session_ids)
        stats = {}
        for session_id in session_ids:
            by_verdict = counts.get(session_id, {})
            total = totals.get(session_id, {})
            stats[session_id] = {
                "by_verdict": by_verdict,
                "reviewed": total.get("reviewed", 0),
                "settled": total.get("settled", 0),
                "disputed": by_verdict.get("disputed", 0),
                "avg_agreement": round(float(total.get("avg_agreement", 0)), 3),
            }
        return stats

    @staticmethod
    async def stats(connection: AsyncConnection, session_id: UUID) -> dict[str, Any]:
        return (await QCService.stats_by_session(connection, [session_id]))[session_id]

    # ------------------------------------------------------------------ results

    @staticmethod
    async def apply_verdicts(
        connection: AsyncConnection, session: dict, current_user: UserBase
    ) -> tuple[dict, dict[int, Work]]:
        """Write consolidated verdicts onto the reviewed rows.

        Instance mode tags images; ROI mode tags segmentations and applies any
        label reassignment, keeping the original so the swap stays reversible.
        Nothing is deleted. Comes with how many annotations changed in each job.
        """
        rows = await QCVerdictRepository.list_consolidated(connection, session["id"])
        if session["mode"] == "instance":
            return await QCService._tag_images(connection, session, rows), {}
        return await QCService._tag_segmentations(connection, session, rows, current_user)

    @staticmethod
    async def _tag_images(connection: AsyncConnection, session: dict, rows: list[dict]) -> dict:
        image_ids = [row["image_id"] for row in rows if row["image_id"]]
        covered = (
            await QCItemRepository.images_in_scope(connection, session, image_ids)
            if image_ids
            else set()
        )
        with_image = [row for row in rows if row["image_id"] in covered]
        verdicts = {row["image_id"]: row["verdict"] for row in with_image}
        for verdict in set(verdicts.values()):
            image_ids = [image_id for image_id, v in verdicts.items() if v == verdict]
            await QCItemRepository.set_image_verdict(connection, session, image_ids, verdict)
        return {"mode": "instance", "tagged": len(with_image), "relabelled": 0}

    @staticmethod
    async def _tag_segmentations(
        connection: AsyncConnection, session: dict, rows: list[dict], current_user: UserBase
    ) -> tuple[dict, dict[int, Work]]:
        # ROI mode: the item key is the segmentation id
        items = [(key, row) for row in rows if (key := _as_uuid(row["item_key"]))]
        if not items:
            return {"mode": "roi", "tagged": 0, "relabelled": 0}, {}

        # By UUID, as one can be written in several ways: what is checked below must be what is written
        votes = await QCItemRepository.list_corrections(connection, session)
        corrections = {_as_uuid(key): label for key, label in agreed_labels(rows, votes).items()}
        current = await QCItemRepository.segmentation_labels(
            connection, session, [i for i, _ in items]
        )

        # An annotator may sync a review of their own, but not change accepted work through it
        relabels_approved = any(
            existing["job_status"] == statuses.APPROVED
            and corrections.get(segmentation_id) not in (None, existing["label_id"])
            for segmentation_id, existing in current.items()
        )
        if relabels_approved:
            role, _ = await resolve_project_access(connection, session["project_id"], current_user)
            if not has_role(role, "maintainer"):
                raise HTTPException(status_code=409, detail=APPROVED_IS_CLOSED)

        tagged = 0
        relabelled = 0
        work: dict[int, Work] = {}
        changes: dict[UUID, dict] = {}
        for segmentation_id, row in items:
            existing = current.get(segmentation_id)
            if not existing:
                continue
            tagged += 1
            values = changes.setdefault(segmentation_id, {})
            values["qc_verdict"] = row["verdict"]
            new_label = corrections.get(segmentation_id)
            if new_label and existing["label_id"] != new_label:
                if existing["qc_original_label_id"] is None:
                    values["qc_original_label_id"] = existing["qc_original_label_id"] = existing[
                        "label_id"
                    ]
                values["label_id"] = existing["label_id"] = new_label
                relabelled += 1
                work.setdefault(existing["job_id"], Counter())["changed"] += 1

        # One UPDATE for all segmentations that end up with the same values
        groups: dict[tuple, list[UUID]] = {}
        for segmentation_id, values in changes.items():
            groups.setdefault(tuple(sorted(values.items())), []).append(segmentation_id)
        for values, segmentation_ids in groups.items():
            await QCItemRepository.update_segmentations(connection, segmentation_ids, dict(values))
            if "label_id" in dict(values):
                await PredictionRepository.compare_labels(
                    connection, segmentation_ids, current_user.id
                )

        return {"mode": "roi", "tagged": tagged, "relabelled": relabelled}, work

    @staticmethod
    async def manifest(connection: AsyncConnection, session_id: UUID) -> list[dict]:
        """Flat export of settled verdicts, shaped for writing next to the data."""
        return [
            {
                "item": r["item_key"],
                "verdict": r["verdict"],
                "tag": r["tag"],
                "n_votes": r["n_votes"],
                "agreement": r["agreement"],
                "consensus": r["consensus"],
                "settled": r["settled"],
                "votes": r["votes"],
            }
            for r in await QCVerdictRepository.list_consolidated(connection, session_id)
        ]

    @staticmethod
    async def manifest_view(
        connection: AsyncConnection, session_id: UUID, current_user: UserBase, settled_only: bool
    ) -> dict:
        session = await QCService.require_session(connection, session_id, current_user)
        entries = await QCService.manifest(connection, session_id)
        if settled_only:
            entries = [e for e in entries if e["settled"]]
        return {
            "session": _session_ref(session),
            "config": session["config"],
            "entries": entries,
            "refine": _refine_items(entries),
        }

    @staticmethod
    def _write_manifest(row: dict, key: str, document: dict) -> str:
        """PUT the document into the connection's bucket and return the stored key."""
        try:
            return S3Service(row).put_json(key, document)
        except Exception:
            # boto3 errors quote endpoint, bucket and credential detail; keep them in the log.
            logger.exception(f"Manifest write failed for storage connection {row['id']}")
            raise HTTPException(status_code=502, detail="Manifest write failed")

    @staticmethod
    async def publish(
        connection: AsyncConnection,
        session_id: UUID,
        connection_id: UUID,
        current_user: UserBase,
        key: str | None,
        settled_only: bool,
    ) -> dict:
        """Write the verdict manifest into a bucket the caller may use."""
        session = await QCService.require_session(
            connection, session_id, current_user, "maintainer", creator_role="annotator"
        )
        row = await StorageConnectionService.require_usable(connection, connection_id, current_user)

        document = await QCService._manifest_document(connection, session, settled_only)
        written = QCService._write_manifest(row, manifest_key(key, session), document)
        return {
            "bucket": row["bucket"],
            "key": written,
            "entries": len(document["entries"]),
            "counts": document["counts"],
        }

    @staticmethod
    async def _manifest_document(
        connection: AsyncConnection, session: dict, settled_only: bool
    ) -> dict:
        """What publishing writes and downloading hands out."""
        entries = await QCService.manifest(connection, session["id"])
        if settled_only:
            entries = [e for e in entries if e["settled"]]
        return {
            "session": _session_ref(session),
            "config": session["config"],
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "counts": _verdict_counts(entries),
            "entries": entries,
            "refine": _refine_items(entries),
        }

    @staticmethod
    async def manifest_file(
        connection: AsyncConnection, session_id: UUID, current_user: UserBase, settled_only: bool
    ) -> tuple[str, bytes]:
        """The published manifest as a file for whoever may publish it: its name and its contents."""
        session = await QCService.require_session(
            connection, session_id, current_user, "maintainer", creator_role="annotator"
        )
        document = await QCService._manifest_document(connection, session, settled_only)
        name = manifest_key(None, session).removeprefix("qc/")
        # The same spelling as S3Service.put_json
        return name, json.dumps(document, indent=2, default=str).encode()

    @staticmethod
    async def _require_job_status_role(
        connection: AsyncConnection, session: dict, target: str, current_user: UserBase
    ) -> None:
        """Ask for the role the jobs router asks for, so that syncing is not a way around it.

        There an annotator may start a job (/start) and complete it (/complete); every other change of status needs a maintainer (/approve and PATCH).
        """
        origin = await QCSessionRepository.get_job_origin(connection, session["job_id"])
        if not origin or origin["project_id"] != session["project_id"]:
            raise HTTPException(status_code=404, detail="Job not found in this project")
        job = await JobStatusService.get(connection, session["job_id"])
        change = (job["status"], target)
        annotator_changes = {
            (statuses.PENDING, statuses.IN_PROGRESS),
            (statuses.ASSIGNED, statuses.IN_PROGRESS),
            (statuses.IN_PROGRESS, statuses.COMPLETED),
        }
        # An unknown status or no change at all is left for JobStatusService to answer
        if target in statuses.STATUSES and job["status"] != target:
            role, _ = await resolve_project_access(connection, session["project_id"], current_user)
            _require_role(role, "annotator" if change in annotator_changes else "maintainer")

    @staticmethod
    async def sync(
        connection: AsyncConnection,
        session_id: UUID,
        current_user: UserBase,
        job_status: str | None,
        connection_id: UUID | None,
        key: str | None,
    ) -> dict:
        """Tag the reviewed rows, move the session's job on and optionally publish.

        Any failure raises, so the request's transaction rolls all of it back.
        """
        session = await QCService.require_session(
            connection, session_id, current_user, "maintainer", creator_role="annotator"
        )
        if job_status and session["job_id"]:
            await QCService._require_job_status_role(connection, session, job_status, current_user)
        applied, work = await QCService.apply_verdicts(connection, session, current_user)

        job_result = None
        if job_status and session["job_id"]:
            before = await HistoryRepository.before(connection, jobs, session["job_id"])
            try:
                job = await JobStatusService.set_status(connection, session["job_id"], job_status)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc))
            task = await TaskRepository.get_by_id(connection, job["task_id"])
            await record_job_change(connection, current_user.id, task, before, job)
            job_result = {"id": job["id"], "status": job["status"]}
        await record_work(connection, session["project_id"], current_user.id, work)

        published = None
        if connection_id:
            row = await StorageConnectionService.require_usable(
                connection, connection_id, current_user
            )
            entries = await QCService.manifest(connection, session_id)
            document = {
                "session": _session_ref(session),
                "config": session["config"],
                "generated_at": datetime.now(timezone.utc).isoformat(),
                "applied": applied,
                "job": job_result,
                "counts": _verdict_counts(entries),
                "entries": entries,
                "refine": _refine_items(entries),
            }
            written = QCService._write_manifest(row, manifest_key(key, session), document)
            published = {"bucket": row["bucket"], "key": written, "entries": len(entries)}

        return {"applied": applied, "job": job_result, "published": published}
