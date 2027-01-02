"""Router for sets: images out of many jobs of a project, to annotate them together.

A set is a list that the people of a project share. What they change on its images is saved through the job an image is in (`POST /jobs/{job_id}/annotations/sync`), which checks who may do so.
"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, status

from app.dependencies.auth import only_reads
from app.dependencies.database import TransactionConn
from app.dependencies.rbac import ProjectPermission
from app.helpers.response_api import JsonResponse
from app.schemas.annotation import ImageAnnotationsResponse, ImagesAnnotationsRequest
from app.schemas.image_set import (
    ResolvedSet,
    SetAdd,
    SetAdded,
    SetContent,
    SetCreate,
    SetInfo,
    SetLimit,
    SetList,
    SetOpened,
    SetRequest,
    SetsDelete,
    SetsDeleted,
    SetUpdate,
)
from app.services.annotation import AnnotationService
from app.services.image_set import ImageSetService
from app.services.stored_image_set import StoredImageSetService

router = APIRouter(prefix="/api/v1/projects", tags=["Image Sets"])

#: A set can hold images of any job, so a member limited to some jobs is refused, as in Explore
Viewer = Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))]
Annotator = Annotated[dict, Depends(ProjectPermission("annotator", whole_project=True))]
Maintainer = Annotated[dict, Depends(ProjectPermission("maintainer", whole_project=True))]


@router.post("/{project_id}/sets/resolve", response_model=JsonResponse[ResolvedSet, None])
@only_reads
async def resolve_set(
    payload: SetRequest,
    project: Viewer,
    connection: TransactionConn,
):
    """The job images behind filters, chosen objects or a saved list, across all tasks and jobs of the project.

    With filters about objects, such as labels or sizes, only the job images that hold an object that meets them are in the set, and `matches` names these objects.
    """
    found = await ImageSetService.resolve(connection, project, payload)
    return JsonResponse(
        data=found,
        message=f"{len(found.images)} image(s) from {len(found.jobs)} job(s)",
        status_code=status.HTTP_200_OK,
    )


@router.post(
    "/{project_id}/annotations/batch",
    response_model=JsonResponse[list[ImageAnnotationsResponse], None],
)
@only_reads
async def read_annotations_of_project_images(
    payload: ImagesAnnotationsRequest,
    project: Viewer,
    connection: TransactionConn,
):
    """The annotations and open suggestions of up to 100 job images at once, in the order asked for. As `POST /jobs/{job_id}/annotations/batch`, for images of any job of the project."""
    found = await AnnotationService.list_for_project_images(
        connection, project["id"], payload.image_ids
    )
    return JsonResponse(
        data=[ImageAnnotationsResponse(**annotations) for annotations in found],
        message=f"Annotations of {len(found)} image(s)",
        status_code=status.HTTP_200_OK,
    )


@router.get("/{project_id}/sets", response_model=JsonResponse[SetList, None])
async def list_sets(project: Viewer, connection: TransactionConn):
    """The temporary sets of the project, the newest first. One that nobody opened for 14 days is in the archive."""
    found = await StoredImageSetService.of_project(connection, project)
    return JsonResponse(
        data=found, message=f"{len(found.sets)} set(s)", status_code=status.HTTP_200_OK
    )


@router.post(
    "/{project_id}/sets",
    response_model=JsonResponse[SetInfo, None],
    status_code=status.HTTP_201_CREATED,
)
async def create_set(payload: SetCreate, project: Annotator, connection: TransactionConn):
    """Keep what `sets/resolve` finds as a set that everybody in the project sees. The images in it stay the same when they no longer meet the filters."""
    made = await StoredImageSetService.create(connection, project, payload)
    return JsonResponse(data=made, message="Set made", status_code=status.HTTP_201_CREATED)


@router.put("/{project_id}/sets/limit", response_model=JsonResponse[SetLimit, None])
async def set_limit_of_sets(payload: SetLimit, project: Maintainer, connection: TransactionConn):
    """How many sets the project can have, with those in the archive. The more there are, the longer everybody waits for the list."""
    chosen = await StoredImageSetService.set_limit(connection, project, payload)
    return JsonResponse(data=chosen, message="Limit changed", status_code=status.HTTP_200_OK)


@router.post("/{project_id}/sets/delete", response_model=JsonResponse[SetsDeleted, None])
async def delete_sets(payload: SetsDelete, project: Annotator, connection: TransactionConn):
    """Delete several lists at once, all or none. Their images and annotations stay. Maintainers can delete any, others those they made."""
    done = await StoredImageSetService.delete_several(connection, project, payload.set_ids)
    return JsonResponse(
        data=done, message=f"{done.deleted} set(s) deleted", status_code=status.HTTP_200_OK
    )


@router.get("/{project_id}/sets/{set_id}", response_model=JsonResponse[SetContent, None])
async def read_set(set_id: UUID, project: Viewer, connection: TransactionConn):
    """A set with its images, their jobs, the matches on them, and which of them the caller opened."""
    found = await StoredImageSetService.read(connection, project, set_id)
    return JsonResponse(
        data=found, message=f"{len(found.images)} image(s)", status_code=status.HTTP_200_OK
    )


@router.get("/{project_id}/sets/{set_id}/info", response_model=JsonResponse[SetInfo, None])
async def read_set_info(set_id: UUID, project: Viewer, connection: TransactionConn):
    """A set without its images, to ask whether it changed."""
    found = await StoredImageSetService.info(connection, project, set_id)
    return JsonResponse(data=found, message="Set found", status_code=status.HTTP_200_OK)


@router.patch("/{project_id}/sets/{set_id}", response_model=JsonResponse[SetInfo, None])
async def update_set(
    set_id: UUID, payload: SetUpdate, project: Annotator, connection: TransactionConn
):
    """Put a set into the archive or bring it back. For who made it, and for maintainers."""
    found = await StoredImageSetService.set_archived(
        connection, project, set_id, payload.is_archived
    )
    message = "Set archived" if payload.is_archived else "Set brought back"
    return JsonResponse(data=found, message=message, status_code=status.HTTP_200_OK)


@router.delete("/{project_id}/sets/{set_id}", response_model=JsonResponse[None, None])
async def delete_set(set_id: UUID, project: Annotator, connection: TransactionConn):
    """Delete the list. Its images and their annotations stay. For who made it, and for maintainers."""
    await StoredImageSetService.delete(connection, project, set_id)
    return JsonResponse(data=None, message="Set deleted", status_code=status.HTTP_200_OK)


@router.post(
    "/{project_id}/sets/{set_id}/additions",
    response_model=JsonResponse[SetAdded, None],
    status_code=status.HTTP_201_CREATED,
)
async def add_to_set(
    set_id: UUID, payload: SetAdd, project: Annotator, connection: TransactionConn
):
    """Put more images at the end of a set. Two people can do this at once."""
    added = await StoredImageSetService.add(connection, project, set_id, payload)
    return JsonResponse(
        data=added, message=f"{added.images} image(s) added", status_code=status.HTTP_201_CREATED
    )


@router.delete(
    "/{project_id}/sets/{set_id}/additions/{addition_id}",
    response_model=JsonResponse[SetInfo, None],
)
async def take_back_addition(
    set_id: UUID, addition_id: int, project: Annotator, connection: TransactionConn
):
    """Take back what one addition put in. Images that somebody else added too stay."""
    found = await StoredImageSetService.take_back(connection, project, set_id, addition_id)
    return JsonResponse(data=found, message="Taken back", status_code=status.HTTP_200_OK)


@router.post("/{project_id}/sets/{set_id}/opened", response_model=JsonResponse[SetInfo, None])
async def mark_opened(
    set_id: UUID, payload: SetOpened, project: Viewer, connection: TransactionConn
):
    """Remember that the caller had these images on the screen. It also keeps the set out of the archive for another 14 days."""
    found = await StoredImageSetService.mark_opened(connection, project, set_id, payload.image_ids)
    return JsonResponse(data=found, message="Remembered", status_code=status.HTTP_200_OK)
