"""What the overview of a project says about its annotations: what needs a look, its objects, and how far it is from its newest version."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query, status

from app.dependencies.database import TransactionConn
from app.dependencies.rbac import ProjectPermission
from app.helpers.response_api import JsonResponse
from app.schemas.project_look import Look, LookImages, LookKind, ProjectObjects, VersionsNow
from app.services.project_look import LookService
from app.services.project_objects import project_objects
from app.services.versions_now import versions_now

router = APIRouter(prefix="/api/v1/projects/{project_id}/overview", tags=["Project overview"])

#: Gets only what is in the jobs that are open to them
Anybody = Annotated[dict, Depends(ProjectPermission("viewer"))]
Viewer = Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))]


def _ok(data, message: str) -> JsonResponse:
    return JsonResponse(data=data, message=message, status_code=status.HTTP_200_OK)


@router.get("/look", response_model=JsonResponse[Look, None])
async def get_look(project: Anybody, connection: TransactionConn):
    """Samples of annotations and images that are probably wrong. An annotator gets what is in the jobs assigned to them.

    Asks for a new look when there is none, or when the annotations changed since the last one and that is more than two minutes ago. After one that failed it asks again from half a minute on.
    """
    run = await LookService.refresh(connection, project["id"])
    look = await LookService.read(connection, project, run)
    return _ok(look, f"{sum(kind.images for kind in look.kinds)} image(s) to look at")


@router.get("/look/{kind}", response_model=JsonResponse[LookImages, None])
async def get_look_images(
    kind: LookKind,
    project: Anybody,
    connection: TransactionConn,
    approved: Annotated[
        bool, Query(description="Only images in approved jobs, which the next version would take")
    ] = False,
):
    """All images of one kind, the worst first and at most as many as a temporary set holds, to open them in Explore or to make a set of them."""
    found = await LookService.images(connection, project, kind, only_approved=approved)
    return _ok(found, f"{len(found.job_image_ids)} image(s)")


@router.get("/objects", response_model=JsonResponse[ProjectObjects, None])
async def get_objects(project: Viewer, connection: TransactionConn):
    """How many objects there are of each label, how large they are, where they came from and how they lie together on the images. Without archived tasks and jobs."""
    found = await project_objects(connection, project["id"])
    return _ok(found, f"{sum(label.objects for label in found.labels)} object(s)")


@router.get("/versions", response_model=JsonResponse[VersionsNow, None])
async def get_versions(project: Viewer, connection: TransactionConn):
    """How the images that are approved now differ from the newest version."""
    found = await versions_now(connection, project["id"])
    return _ok(found, f"{found.since.new + found.since.changed} image(s) are new or changed")
