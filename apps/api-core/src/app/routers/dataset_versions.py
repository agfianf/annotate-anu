"""Frozen versions of a project's dataset."""

from typing import Annotated
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status

from app.dependencies.auth import get_current_active_user, only_reads
from app.dependencies.database import TransactionConn
from app.dependencies.previews import PreviewLimit, SessionPreviewIds
from app.dependencies.rbac import ProjectPermission, has_role
from app.helpers.response_api import JsonResponse
from app.schemas.auth import UserBase
from app.schemas.dataset_version import (
    ChangePreview,
    ChangeRequest,
    ComparedImages,
    Comparison,
    DatasetVersion,
    DatasetVersions,
    DownloadRequest,
    Group,
    ImageComparison,
    Kind,
    VersionCreate,
    VersionDetails,
    VersionDownload,
    VersionEdit,
    VersionPreview,
    VersionRules,
)
from app.schemas.preview import PreviewPicture
from app.services.dataset_version import DatasetVersionService

router = APIRouter(prefix="/api/v1/projects/{project_id}/versions", tags=["Dataset versions"])

CurrentUser = Annotated[UserBase, Depends(get_current_active_user)]
# A version covers the whole project, so nobody who is limited to some of its jobs sees one
Viewer = Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))]
Maintainer = Annotated[dict, Depends(ProjectPermission("maintainer", whole_project=True))]
Before = Annotated[UUID, Query(alias="from", description="The version to compare with")]


def _ok(data, message: str, code: int = status.HTTP_200_OK) -> JsonResponse:
    return JsonResponse(data=data, message=message, status_code=code)


@router.post("/preview", response_model=JsonResponse[VersionPreview, None])
@only_reads
async def preview_version(payload: VersionRules, project: Maintainer, connection: TransactionConn):
    """What a version would hold if it was made now, and what it leaves out. Nothing is kept."""
    preview = await DatasetVersionService.preview(connection, project["id"], payload)
    return _ok(preview, f"{preview['images']} image(s)")


@router.post("/preview/changes", response_model=JsonResponse[ChangePreview, None])
@only_reads
async def preview_changes(payload: ChangeRequest, project: Maintainer, connection: TransactionConn):
    """How a choice differs from the newest version, with some of the images."""
    changes = await DatasetVersionService.preview_changes(connection, project["id"], payload)
    return _ok(changes, f"{len(changes['pictures'])} image(s)")


@router.post("", response_model=JsonResponse[DatasetVersion, None])
async def create_version(
    payload: VersionCreate,
    project: Maintainer,
    current_user: CurrentUser,
    connection: TransactionConn,
):
    """Freeze the images and labels of the project as they are now, in the background."""
    version = await DatasetVersionService.create(
        connection, project["id"], payload, current_user.id
    )
    return _ok(version, f"Version {version.number} is being made", status.HTTP_201_CREATED)


@router.get("", response_model=JsonResponse[DatasetVersions, None])
async def list_versions(
    project: Viewer,
    connection: TransactionConn,
    search: Annotated[str | None, Query(max_length=200)] = None,
    person: Annotated[UUID | None, Query(description="Who made it")] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 30,
    offset: Annotated[int, Query(ge=0)] = 0,
):
    """Newest first."""
    found = await DatasetVersionService.list_versions(
        connection, project["id"], search, person, limit, offset
    )
    return _ok(found, f"{found['total']} version(s)")


@router.get("/previews", response_model=JsonResponse[dict[UUID, list[PreviewPicture]], None])
async def list_version_pictures(
    ids: SessionPreviewIds, project: Viewer, connection: TransactionConn, limit: PreviewLimit = 3
):
    """Some pictures of each version with the labels they have in it."""
    pictures = await DatasetVersionService.pictures(connection, project["id"], ids, limit)
    return _ok(pictures, f"{len(pictures)} version(s)")


@router.get("/{version_id}", response_model=JsonResponse[DatasetVersion, None])
async def get_version(version_id: UUID, project: Viewer, connection: TransactionConn):
    return _ok(
        await DatasetVersionService.get(connection, project["id"], version_id), "Version found"
    )


@router.get("/{version_id}/details", response_model=JsonResponse[VersionDetails, None])
async def get_version_details(
    version_id: UUID, project: Viewer, current_user: CurrentUser, connection: TransactionConn
):
    """The buckets a version was sent to."""
    details = await DatasetVersionService.details(
        connection, project["id"], version_id, current_user
    )
    return _ok(details, f"In {len(details['buckets'])} bucket(s)")


@router.patch("/{version_id}", response_model=JsonResponse[DatasetVersion, None])
async def edit_version(
    version_id: UUID, payload: VersionEdit, project: Maintainer, connection: TransactionConn
):
    """Change the note. Nothing else about a version can be changed."""
    version = await DatasetVersionService.edit(
        connection, project["id"], version_id, payload.note, project["_user_id"]
    )
    return _ok(version, "Note saved")


@router.delete("/{version_id}", response_model=JsonResponse[None, None])
async def delete_version(version_id: UUID, project: Maintainer, connection: TransactionConn):
    """Delete a version with its downloads, or stop one that is being made."""
    number = await DatasetVersionService.remove(
        connection, project["id"], version_id, project["_user_id"]
    )
    return _ok(None, f"Version {number} deleted")


@router.post("/{version_id}/check", response_model=JsonResponse[DatasetVersion, None])
async def check_version_files(version_id: UUID, project: Maintainer, connection: TransactionConn):
    """Read all its image files again and tell which are not the ones that were frozen."""
    version = await DatasetVersionService.check_files(connection, project["id"], version_id)
    return _ok(version, "The files are being checked")


@router.get("/{version_id}/compare", response_model=JsonResponse[Comparison, None])
async def compare_versions(
    version_id: UUID, before: Before, project: Viewer, connection: TransactionConn
):
    """How a version differs from another one."""
    found = await DatasetVersionService.compare(connection, project["id"], before, version_id)
    return _ok(found, f"{found['counts']['changed']} image(s) changed")


@router.get("/{version_id}/compare/images", response_model=JsonResponse[ComparedImages, None])
async def list_compared_images(
    version_id: UUID,
    before: Before,
    project: Viewer,
    connection: TransactionConn,
    group: Annotated[Group, Query()] = "changed",
    kind: Annotated[Kind | None, Query(description="Only changed images with this change")] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 30,
    offset: Annotated[int, Query(ge=0)] = 0,
):
    found = await DatasetVersionService.compared_images(
        connection, project["id"], before, version_id, group, kind, limit, offset
    )
    return _ok(found, f"{found['total']} image(s)")


@router.get(
    "/{version_id}/compare/images/{image_id}", response_model=JsonResponse[ImageComparison, None]
)
async def compare_image(
    version_id: UUID, image_id: UUID, before: Before, project: Viewer, connection: TransactionConn
):
    """One image in both versions: the labels that are the same, and each change."""
    found = await DatasetVersionService.compare_image(
        connection, project["id"], before, version_id, image_id
    )
    return _ok(found, f"{len(found['changes'])} change(s)")


@router.get("/{version_id}/compare/list")
async def download_comparison(
    version_id: UUID, before: Before, project: Viewer, connection: TransactionConn
):
    """Every image that differs, as a CSV file."""
    name, content = await DatasetVersionService.compared_list(
        connection, project["id"], before, version_id
    )
    return Response(
        content,
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}"},
    )


@router.post("/{version_id}/downloads", response_model=JsonResponse[VersionDownload, None])
async def request_download(
    version_id: UUID,
    payload: DownloadRequest,
    project: Viewer,
    current_user: CurrentUser,
    connection: TransactionConn,
):
    """Build the files of a version in a format, or give those that are there already. Sending them to a bucket needs the maintainer role."""
    if payload.connection_id and not has_role(project["_user_role"], "maintainer"):
        raise HTTPException(403, "Only maintainers can send a version to a bucket")
    download = await DatasetVersionService.request_download(
        connection, project["id"], version_id, payload, current_user
    )
    return _ok(download, f"The download is {download['status']}")


@router.get(
    "/{version_id}/downloads/{download_id}", response_model=JsonResponse[VersionDownload, None]
)
async def get_download(
    version_id: UUID, download_id: UUID, project: Viewer, connection: TransactionConn
):
    download = await DatasetVersionService.get_download(
        connection, project["id"], version_id, download_id
    )
    return _ok(download, f"The download is {download['status']}")
