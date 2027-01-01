"""QC review router: sessions, review queue, verdicts and manifest export."""

from typing import Annotated, Literal
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, Query, status
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field

from app.core.security import QC_CROP_TOKEN_EXPIRE_MINUTES
from app.dependencies.auth import get_current_active_user
from app.dependencies.database import TransactionConn
from app.dependencies.previews import MAX_PREVIEW_PICTURES, PreviewLimit, SessionPreviewIds
from app.helpers.response_api import JsonResponse
from app.schemas.auth import UserBase
from app.schemas.preview import PreviewPicture
from app.services.qc import QCService
from app.tasks.object_crop import prepare_when_done

router = APIRouter(prefix="/api/v1/qc", tags=["QC"])


MAX_TAG_LENGTH = 255
#: Crops that can be asked for by name at once
MAX_CROPS_BY_KEY = 200


class SessionCreate(BaseModel):
    project_id: int
    name: str = Field(..., min_length=1, max_length=255)
    mode: str = Field(default="instance", pattern="^(instance|roi)$")
    job_id: int | None = None
    config: dict | None = None
    source: dict | None = None


class VerdictCreate(BaseModel):
    item_key: str
    verdict: str = Field(..., pattern="^(good|refine|bad)$")
    image_id: UUID | None = None
    tag: str | None = Field(
        default=None, max_length=MAX_TAG_LENGTH, description="Why, in a few words"
    )
    corrected_label_id: UUID | None = None
    note: str | None = None


class SyncRequest(BaseModel):
    job_status: str | None = Field(default=None, description="Move the linked job to this status")
    connection_id: UUID | None = Field(default=None, description="Publish the manifest here too")
    key: str | None = None


class PublishRequest(BaseModel):
    connection_id: UUID
    key: str | None = None
    settled_only: bool = False


class BulkVerdictCreate(BaseModel):
    items: list[VerdictCreate] = Field(..., min_length=1, max_length=500)


class UndoRequest(BaseModel):
    item_key: str


@router.post("/sessions", response_model=JsonResponse[dict, None], status_code=201)
async def create_session(
    payload: SessionCreate,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """Create a QC session over a job or a whole project. Requires annotator role."""
    session = await QCService.create_session(connection, payload.model_dump(), current_user)
    return JsonResponse(
        data=session, message="QC session created", status_code=status.HTTP_201_CREATED
    )


@router.get("/sessions", response_model=JsonResponse[list[dict], None])
async def list_sessions(
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
    project_id: int | None = None,
):
    """List the QC sessions the caller may read, optionally filtered to one project."""
    sessions = await QCService.list_sessions(connection, current_user, project_id)
    return JsonResponse(data=sessions, message=f"Found {len(sessions)} session(s)", status_code=200)


# Before /sessions/{session_id}, which would take the word for an id
@router.get(
    "/sessions/previews", response_model=JsonResponse[dict[UUID, list[PreviewPicture]], None]
)
async def list_session_previews(
    ids: SessionPreviewIds,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
    limit: PreviewLimit = MAX_PREVIEW_PICTURES,
):
    """A few pictures of each session, those the caller still has to judge first. A session without pictures or closed to the caller is left out, like one that does not exist."""
    pictures = await QCService.list_previews(connection, ids, limit, current_user)
    return JsonResponse(
        data=pictures,
        message=f"Found pictures for {len(pictures)} session(s)",
        status_code=200,
    )


@router.get("/sessions/{session_id}", response_model=JsonResponse[dict, None])
async def get_session(
    session_id: UUID,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """One session with its current stats."""
    session = await QCService.describe_session(connection, session_id, current_user)
    return JsonResponse(data=session, message="QC session", status_code=200)


@router.delete("/sessions/{session_id}", response_model=JsonResponse[dict, None])
async def delete_session(
    session_id: UUID,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """Delete a QC session; verdicts and consolidation cascade with it. Requires maintainer role, or annotator for its creator."""
    session = await QCService.delete_session(connection, session_id, current_user)
    return JsonResponse(
        data={"deleted": str(session_id), "name": session["name"]},
        message=f"Deleted QC session '{session['name']}'",
        status_code=200,
    )


@router.get("/sessions/{session_id}/queue", response_model=JsonResponse[dict, None])
async def get_queue(
    session_id: UUID,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
    limit: int = Query(default=25, ge=1, le=200),
    include_reviewed: bool = False,
    annotated_only: bool = True,
    item_key: str | None = Query(
        default=None, description="Only this item, also when it is judged already"
    ),
):
    """Next items for this reviewer, with the shapes needed to draw overlays. With an `item_key` that is not in the review the list is empty."""
    page = await QCService.queue(
        connection, session_id, current_user, limit, include_reviewed, annotated_only, item_key
    )
    return JsonResponse(
        data=page, message=f"{len(page['items'])} item(s) to review", status_code=200
    )


@router.get("/sessions/{session_id}/roi-tiles", response_model=JsonResponse[dict, None])
async def get_roi_tiles(
    session_id: UUID,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
    label_id: UUID | None = None,
    limit: int = Query(default=120, ge=1, le=500),
    include_reviewed: bool = False,
    item_key: Annotated[
        list[str] | None,
        Query(
            min_length=1,
            max_length=MAX_CROPS_BY_KEY,
            description="Only these crops, also when they are judged already; can be given several times",
        ),
    ] = None,
):
    """Crops for one predicted class, for odd-one-out review. With `item_key` those that are not in the review are left out, and `limit` does not count."""
    page = await QCService.roi_tiles(
        connection, session_id, current_user, limit, label_id, include_reviewed, item_key
    )
    return JsonResponse(data=page, message=f"{len(page['tiles'])} crop(s)", status_code=200)


@router.get("/crop/{annotation_id}")
async def get_crop(
    annotation_id: UUID,
    connection: TransactionConn,
    token: str | None = Query(default=None, description="Signed crop token minted by /roi-tiles"),
):
    """Serve one cached ROI crop, authorised by the signed token in the URL.

    A browser <img src> cannot carry an Authorization header, so authorisation rides in the query string instead: /roi-tiles is authenticated and mints a short-lived token bound to this one annotation.
    """
    path = await QCService.crop(connection, annotation_id, token)
    # The response is only as public as the token that fetched it, so keep it out of shared caches and let it expire with the token
    return FileResponse(
        path,
        media_type="image/jpeg",
        headers={"Cache-Control": f"private, max-age={QC_CROP_TOKEN_EXPIRE_MINUTES * 60}"},
    )


@router.post("/sessions/{session_id}/verdicts/bulk", response_model=JsonResponse[dict, None])
async def record_bulk_verdicts(
    session_id: UUID,
    payload: BulkVerdictCreate,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """Record the same verdict for many items, as ROI tile review produces."""
    session = await QCService.require_session(connection, session_id, current_user, "annotator")
    results = await QCService.record_verdicts(
        connection, session, current_user.id, [item.model_dump() for item in payload.items]
    )
    stats = await QCService.stats(connection, session_id)
    return JsonResponse(
        data={"recorded": len(results), "stats": stats},
        message=f"Recorded {len(results)} verdict(s)",
        status_code=200,
    )


@router.post("/sessions/{session_id}/verdict", response_model=JsonResponse[dict, None])
async def record_verdict(
    session_id: UUID,
    payload: VerdictCreate,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """Record this reviewer's verdict and return the item's consolidation."""
    session = await QCService.require_session(connection, session_id, current_user, "annotator")
    [consolidated] = await QCService.record_verdicts(
        connection, session, current_user.id, [payload.model_dump()]
    )
    stats = await QCService.stats(connection, session_id)
    return JsonResponse(
        data={"consolidated": consolidated, "stats": stats},
        message=f"Recorded {payload.verdict}",
        status_code=200,
    )


@router.post("/sessions/{session_id}/undo", response_model=JsonResponse[dict, None])
async def undo_verdict(
    session_id: UUID,
    payload: UndoRequest,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """Withdraw this reviewer's verdict for one item."""
    session = await QCService.require_session(connection, session_id, current_user, "annotator")
    result = await QCService.undo_verdict(connection, session, payload.item_key, current_user.id)
    stats = await QCService.stats(connection, session_id)
    return JsonResponse(
        data={"consolidated": result, "stats": stats}, message="Verdict withdrawn", status_code=200
    )


@router.get("/sessions/{session_id}/refine-queue", response_model=JsonResponse[dict, None])
async def refine_queue(
    session_id: UUID,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """Items marked refine, as a work list to reopen in the annotation app."""
    work = await QCService.refine_queue(connection, session_id, current_user)
    return JsonResponse(
        data=work,
        message=f"{len(work['items'])} item(s) need refinement",
        status_code=200,
    )


@router.get("/sessions/{session_id}/items", response_model=JsonResponse[dict, None])
async def items_by_verdict(
    session_id: UUID,
    verdict: Annotated[
        list[Literal["good", "refine", "bad", "disputed"]],
        Query(min_length=1, description="Can be given several times"),
    ],
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    tag: str | None = Query(
        default=None, max_length=MAX_TAG_LENGTH, description="Only items with this reason"
    ),
):
    """The images or crops that ended up with one of these verdicts, in the order they were judged, with their pictures. `reasons` counts the tags among all of these verdicts, also when `tag` picks one."""
    page = await QCService.items_by_verdict(
        connection, session_id, current_user, verdict, limit, offset, tag
    )
    return JsonResponse(data=page, message=f"{page['total']} item(s)", status_code=200)


@router.post("/sessions/{session_id}/publish", response_model=JsonResponse[dict, None])
async def publish_manifest(
    session_id: UUID,
    payload: PublishRequest,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """Write the verdict manifest into the bucket. Source objects are never touched. Requires maintainer role, or annotator for the session's creator."""
    published = await QCService.publish(
        connection,
        session_id,
        payload.connection_id,
        current_user,
        key=payload.key,
        settled_only=payload.settled_only,
    )
    return JsonResponse(
        data=published, message=f"Published {published['entries']} verdict(s)", status_code=200
    )


@router.post("/sessions/{session_id}/sync", response_model=JsonResponse[dict, None])
async def sync_session(
    session_id: UUID,
    payload: SyncRequest,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
    background: BackgroundTasks,
):
    """Apply QC results: tag rows, move the job on, and optionally write the manifest.

    Requires maintainer role, or annotator for the session's creator; a job status change needs the role the jobs router asks for.
    """
    result = await QCService.sync(
        connection,
        session_id,
        current_user,
        job_status=payload.job_status,
        connection_id=payload.connection_id,
        key=payload.key,
    )
    prepare_when_done(background, result["job"])
    return JsonResponse(
        data=result,
        message=f"Applied {result['applied']['tagged']} verdict(s)",
        status_code=200,
    )


@router.get("/sessions/{session_id}/manifest", response_model=JsonResponse[dict, None])
async def get_manifest(
    session_id: UUID,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
    settled_only: bool = False,
):
    """Verdict manifest, the artifact written next to the data rather than moving it."""
    manifest = await QCService.manifest_view(connection, session_id, current_user, settled_only)
    return JsonResponse(
        data=manifest, message=f"{len(manifest['entries'])} entries", status_code=200
    )


@router.get("/sessions/{session_id}/manifest/file")
async def download_manifest(
    session_id: UUID,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
    settled_only: bool = False,
):
    """The document that /publish writes, as a download for people without a bucket. Requires what /publish requires."""
    name, content = await QCService.manifest_file(
        connection, session_id, current_user, settled_only
    )
    return Response(
        content,
        media_type="application/json",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}"},
    )
