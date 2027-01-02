"""Job router with CRUD and workflow operations."""

from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncConnection

from app.dependencies.auth import get_admin_user, get_current_active_user
from app.dependencies.database import TransactionConn
from app.dependencies.previews import PreviewIds, PreviewLimit
from app.dependencies.rbac import JobPermission, TaskPermission, allows_job, require_open
from app.helpers.response_api import JsonResponse
from app.models.job import jobs as jobs_table
from app.repositories.history import HistoryRepository
from app.repositories.job import JobRepository
from app.repositories.project import ProjectMemberRepository
from app.repositories.task import TaskRepository
from app.schemas.annotation import ImageAnnotationsResponse, ImagesAnnotationsRequest
from app.schemas.auth import UserBase
from app.schemas.job import (
    JobApprove,
    JobAssign,
    JobCreate,
    JobDetailResponse,
    JobResponse,
    JobUpdate,
    MyWork,
)
from app.schemas.job_sync import JobSyncRequest
from app.schemas.preview import PreviewPicture
from app.services.annotation import AnnotationService
from app.services.history import record, record_job_change
from app.services.my_work import list_my_work
from app.services.preview import list_previews
from app.tasks.object_crop import prepare_when_done

router = APIRouter(prefix="/api/v1", tags=["Jobs"])


async def _held(connection: AsyncConnection, job_id: int) -> dict:
    """The job as it is now, which nobody else can change until this request is over. So a button pressed twice changes it once."""
    job = await HistoryRepository.before(connection, jobs_table, job_id)
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")
    return job


@router.get("/tasks/{task_id}/jobs", response_model=JsonResponse[list[JobResponse], None])
async def list_jobs(
    task: Annotated[dict, Depends(TaskPermission("viewer"))],
    connection: TransactionConn,
    job_status: str | None = None,
    include_archived: bool = False,
):
    """List the jobs of a task, leaving out those a restricted member may not open."""
    jobs = await JobRepository.list_for_task(
        connection, task["id"], status=job_status, include_archived=include_archived
    )
    jobs = [j for j in jobs if allows_job(task.get("_membership"), task["id"], j["id"])]
    return JsonResponse(
        data=[JobResponse(**j) for j in jobs],
        message=f"Found {len(jobs)} job(s)",
        status_code=status.HTTP_200_OK,
    )


@router.post("/tasks/{task_id}/jobs", response_model=JsonResponse[JobResponse, None])
async def create_job(
    payload: JobCreate,
    task: Annotated[dict, Depends(TaskPermission("maintainer"))],
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """Create a new job. Requires maintainer role."""
    job = await JobRepository.create(connection, task["id"], payload.model_dump())
    await record(
        connection,
        task["project_id"],
        current_user.id,
        "job",
        "created",
        task=task,
        job=job,
        detail={"to": await HistoryRepository.name_of(connection, job["assignee_id"])},
    )
    return JsonResponse(
        data=JobResponse(**job),
        message="Job created successfully",
        status_code=status.HTTP_201_CREATED,
    )


@router.post("/tasks/{task_id}/jobs/bulk", response_model=JsonResponse[list[JobResponse], None])
async def create_jobs_bulk(
    task: Annotated[dict, Depends(TaskPermission("maintainer"))],
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
    count: int = 1,
):
    """Create multiple jobs at once (chunking). Requires maintainer role."""
    if count < 1 or count > 100:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Count must be between 1 and 100",
        )

    jobs = await JobRepository.create_bulk(
        connection, [{"task_id": task["id"], "sequence_number": i} for i in range(count)]
    )
    await record(
        connection,
        task["project_id"],
        current_user.id,
        "job",
        "created",
        task=task,
        detail={"count": count},
    )
    return JsonResponse(
        data=[JobResponse(**j) for j in jobs],
        message=f"Created {len(jobs)} job(s)",
        status_code=status.HTTP_201_CREATED,
    )


# These two come before /jobs/{job_id}, which would take the word for an id
@router.get("/jobs/mine", response_model=JsonResponse[MyWork, None])
async def get_my_work(
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """The open jobs assigned to the caller, most urgent first, and the finished ones in the caller's own projects that wait for a decision."""
    work = await list_my_work(connection, current_user)
    return JsonResponse(
        data=work,
        message=f"Found {len(work.next)} job(s) to do and {len(work.to_review)} to review",
        status_code=status.HTTP_200_OK,
    )


@router.get("/jobs/previews", response_model=JsonResponse[dict[int, list[PreviewPicture]], None])
async def list_job_previews(
    ids: PreviewIds,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
    limit: PreviewLimit = 3,
):
    """A few pictures of each job, annotated ones first. A job without pictures, or one the caller does not see in its list, is left out."""
    pictures = await list_previews(connection, "jobs", ids, limit, current_user)
    return JsonResponse(
        data=pictures,
        message=f"Found pictures for {len(pictures)} job(s)",
        status_code=status.HTTP_200_OK,
    )


@router.get("/jobs/{job_id}", response_model=JsonResponse[JobDetailResponse, None])
async def get_job(
    job: Annotated[dict, Depends(JobPermission("viewer"))],
    connection: TransactionConn,
):
    """Get job details with image count and project labels for annotation mode."""
    from app.repositories.project import LabelRepository, ProjectRepository
    from app.schemas.project import LabelResponse

    # Get image count
    image_count = await JobRepository.get_image_count(connection, job["id"])

    # Traverse job -> task -> project to get labels and allowed models
    project_id = None
    labels = []
    allowed_model_ids = None
    model_settings = {}

    task = await TaskRepository.get_by_id(connection, job["task_id"])
    if task:
        project_id = task["project_id"]
        project_labels = await LabelRepository.list_for_project(connection, project_id)
        labels = [LabelResponse(**lb) for lb in project_labels]

        # What the project says about models
        project = await ProjectRepository.get_by_id(connection, project_id)
        if project:
            allowed_model_ids = project.get("allowed_model_ids")
            model_settings = project["model_settings"]

    response = JobDetailResponse(
        **{k: v for k, v in job.items() if not k.startswith("_")},
        image_count=image_count,
        project_id=project_id,
        labels=labels,
        allowed_model_ids=allowed_model_ids,
        model_settings=model_settings,
    )

    return JsonResponse(
        data=response,
        message="Job retrieved successfully",
        status_code=status.HTTP_200_OK,
    )


@router.patch("/jobs/{job_id}", response_model=JsonResponse[JobResponse, None])
async def update_job(
    payload: JobUpdate,
    job: Annotated[dict, Depends(JobPermission("maintainer"))],
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
    background: BackgroundTasks,
):
    """Update a job. Requires maintainer role."""
    update_data = payload.model_dump(exclude_unset=True)
    if not update_data:
        return JsonResponse(
            data=JobResponse(**{k: v for k, v in job.items() if not k.startswith("_")}),
            message="No changes",
            status_code=status.HTTP_200_OK,
        )

    before = await _held(connection, job["id"])
    updated = await JobRepository.update(connection, job["id"], update_data)
    await record_job_change(connection, current_user.id, job["_task"], before, updated)
    if updated["status"] != before["status"]:
        prepare_when_done(background, updated)
    return JsonResponse(
        data=JobResponse(**updated),
        message="Job updated successfully",
        status_code=status.HTTP_200_OK,
    )


@router.post("/jobs/{job_id}/archive", response_model=JsonResponse[JobResponse, None])
async def archive_job(
    job_id: int,
    current_user: Annotated[UserBase, Depends(get_admin_user)],
    connection: TransactionConn,
):
    """Archive a job. Requires admin role."""
    job = await _held(connection, job_id)
    task = await TaskRepository.get_by_id(connection, job["task_id"])
    updated = await JobRepository.update(connection, job_id, {"is_archived": True})
    await record_job_change(connection, current_user.id, task, job, updated)
    return JsonResponse(
        data=JobResponse(**updated),
        message="Job archived successfully",
        status_code=status.HTTP_200_OK,
    )


@router.post("/jobs/{job_id}/unarchive", response_model=JsonResponse[JobResponse, None])
async def unarchive_job(
    job_id: int,
    current_user: Annotated[UserBase, Depends(get_admin_user)],
    connection: TransactionConn,
):
    """Unarchive a job. Requires admin role."""
    job = await _held(connection, job_id)
    task = await TaskRepository.get_by_id(connection, job["task_id"])
    updated = await JobRepository.update(connection, job_id, {"is_archived": False})
    await record_job_change(connection, current_user.id, task, job, updated)
    return JsonResponse(
        data=JobResponse(**updated),
        message="Job unarchived successfully",
        status_code=status.HTTP_200_OK,
    )


@router.delete("/jobs/{job_id}")
async def delete_job(
    job_id: int,
    current_user: Annotated[UserBase, Depends(get_admin_user)],
    connection: TransactionConn,
):
    """Delete a job. Requires admin role and archived status."""
    job = await _held(connection, job_id)
    task = await TaskRepository.get_by_id(connection, job["task_id"])
    if not job["is_archived"]:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="Job must be archived before deletion"
        )

    await JobRepository.delete(connection, job_id)
    await record(
        connection, task["project_id"], current_user.id, "job", "deleted", task=task, job=job
    )
    return JsonResponse(
        data={"deleted": True},
        message="Job deleted successfully",
        status_code=status.HTTP_200_OK,
    )


# ============================================================================
# Workflow Operations
# ============================================================================
@router.post("/jobs/{job_id}/start", response_model=JsonResponse[JobResponse, None])
async def start_job(
    job: Annotated[dict, Depends(JobPermission("annotator"))],
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """Start working on a job, or take up one that a reviewer returned. Requires annotator role."""
    before = await _held(connection, job["id"])
    if before["status"] not in ["pending", "assigned", "rejected"]:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot start job with status '{before['status']}'",
        )

    updated = await JobRepository.start_work(connection, job["id"])
    await record_job_change(connection, current_user.id, job["_task"], before, updated)
    return JsonResponse(
        data=JobResponse(**updated),
        message="Job started",
        status_code=status.HTTP_200_OK,
    )


@router.post("/jobs/{job_id}/complete", response_model=JsonResponse[JobResponse, None])
async def complete_job(
    job: Annotated[dict, Depends(JobPermission("annotator"))],
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
    background: BackgroundTasks,
):
    """Mark job as completed. Requires annotator role."""
    before = await _held(connection, job["id"])
    if before["status"] != "in_progress":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot complete job with status '{before['status']}'",
        )

    updated = await JobRepository.complete_work(connection, job["id"])
    await record_job_change(connection, current_user.id, job["_task"], before, updated)
    prepare_when_done(background, updated)
    return JsonResponse(
        data=JobResponse(**updated),
        message="Job completed",
        status_code=status.HTTP_200_OK,
    )


@router.post("/jobs/{job_id}/approve", response_model=JsonResponse[JobResponse, None])
async def approve_job(
    payload: JobApprove,
    job: Annotated[dict, Depends(JobPermission("maintainer"))],
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """Approve or reject a job. Requires maintainer role."""
    before = await _held(connection, job["id"])
    # An approval given by mistake can be taken back
    decidable = (
        ["completed", "review"] if payload.is_approved else ["completed", "review", "approved"]
    )
    if before["status"] not in decidable:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot approve/reject job with status '{before['status']}'",
        )

    updated = await JobRepository.approve(
        connection,
        job["id"],
        approved_by=current_user.id,
        is_approved=payload.is_approved,
        rejection_reason=payload.rejection_reason,
    )
    await record_job_change(connection, current_user.id, job["_task"], before, updated)

    action = "approved" if payload.is_approved else "rejected"
    return JsonResponse(
        data=JobResponse(**updated),
        message=f"Job {action}",
        status_code=status.HTTP_200_OK,
    )


# =============================================================================
# Job Assignment Operations
# =============================================================================


@router.post("/jobs/{job_id}/assign", response_model=JsonResponse[JobResponse, None])
async def assign_job(
    payload: JobAssign,
    job: Annotated[dict, Depends(JobPermission("maintainer"))],
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """
    Assign a job to a user. Requires maintainer role.

    Validates that the assignee is a member of the project.
    Updates status from 'pending' to 'assigned'.
    """
    # Get task to find project_id
    task = await TaskRepository.get_by_id(connection, job["task_id"])
    if not task:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Parent task not found",
        )

    # Validate assignee is a project member (or project owner)
    from app.repositories.project import ProjectRepository

    project = await ProjectRepository.get_by_id(connection, task["project_id"])
    if not project:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Parent project not found",
        )

    # Check if assignee is project owner or a member
    is_owner = project["owner_id"] == payload.assignee_id
    membership = await ProjectMemberRepository.get_by_project_and_user(
        connection, task["project_id"], payload.assignee_id
    )

    if not is_owner and not membership:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Assignee must be a project member",
        )

    before = await _held(connection, job["id"])
    updated = await JobRepository.assign(connection, job["id"], payload.assignee_id)
    if not updated:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to assign job",
        )
    await record_job_change(connection, current_user.id, task, before, updated)

    return JsonResponse(
        data=JobResponse(**updated),
        message="Job assigned successfully",
        status_code=status.HTTP_200_OK,
    )


@router.post("/jobs/{job_id}/unassign", response_model=JsonResponse[JobResponse, None])
async def unassign_job(
    job: Annotated[dict, Depends(JobPermission("maintainer"))],
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """
    Remove assignment from a job. Requires maintainer role.

    Reverts status from 'assigned' back to 'pending'.
    Cannot unassign if job is already in_progress or beyond.
    """
    before = await _held(connection, job["id"])
    if before["status"] not in ["pending", "assigned"]:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot unassign job with status '{before['status']}'. Only 'pending' or 'assigned' jobs can be unassigned.",
        )

    updated = await JobRepository.unassign(connection, job["id"])
    if not updated:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to unassign job",
        )
    await record_job_change(connection, current_user.id, job["_task"], before, updated)

    return JsonResponse(
        data=JobResponse(**updated),
        message="Job unassigned successfully",
        status_code=status.HTTP_200_OK,
    )


# =============================================================================
# Job Annotation Sync
# =============================================================================


@router.post(
    "/jobs/{job_id}/annotations/batch",
    response_model=JsonResponse[list[ImageAnnotationsResponse], None],
)
async def read_annotations_of_images(
    payload: ImagesAnnotationsRequest,
    job: Annotated[dict, Depends(JobPermission("viewer"))],
    connection: TransactionConn,
):
    """The annotations and open suggestions of up to 100 images of the job at once, in the order asked for.

    It only reads. It is a POST because so many IDs make a long address, and because a browser asks for permission once per address: with the IDs in it, every request from another origin would take two trips.
    """
    found = await AnnotationService.list_for_job_images(connection, job["id"], payload.image_ids)
    return JsonResponse(
        data=[ImageAnnotationsResponse(**annotations) for annotations in found],
        message=f"Annotations of {len(found)} image(s)",
        status_code=status.HTTP_200_OK,
    )


@router.post("/jobs/{job_id}/annotations/sync", response_model=JsonResponse[dict, None])
async def sync_annotations(
    payload: JobSyncRequest,
    job: Annotated[dict, Depends(JobPermission("annotator"))],
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """
    Sync annotations for a job across multiple images.

    Handlers creation, update, and deletion of tags, detections, segmentations, and keypoints.
    A label created with a `prediction_id` accepts that suggestion; `predictions` rejects suggestions and opens them again.
    Updates image annotation status automatically.
    """
    result = await AnnotationService.sync(connection, require_open(job), payload, current_user.id)
    return JsonResponse(
        data=result,
        message=f"Synced {result['total_operations']} changes across {len(result['synced_images'])} image(s)",
        status_code=status.HTTP_200_OK,
    )
