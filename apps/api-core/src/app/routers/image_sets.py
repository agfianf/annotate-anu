"""Router for sets: images out of many jobs of a project, to annotate them together.

It only reads. What people change is saved through the job an image is in (`POST /jobs/{job_id}/annotations/sync`), which checks who may do so.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, status

from app.dependencies.auth import only_reads
from app.dependencies.database import TransactionConn
from app.dependencies.rbac import ProjectPermission
from app.helpers.response_api import JsonResponse
from app.schemas.annotation import ImageAnnotationsResponse, ImagesAnnotationsRequest
from app.schemas.image_set import ResolvedSet, SetRequest
from app.services.annotation import AnnotationService
from app.services.image_set import ImageSetService

router = APIRouter(prefix="/api/v1/projects", tags=["Image Sets"])


@router.post("/{project_id}/sets/resolve", response_model=JsonResponse[ResolvedSet, None])
@only_reads
async def resolve_set(
    payload: SetRequest,
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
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
    project: Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))],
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
