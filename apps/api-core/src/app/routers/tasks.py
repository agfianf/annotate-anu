"""Task router with CRUD operations."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncConnection

from app.dependencies.auth import get_admin_user, get_current_active_user, only_reads
from app.dependencies.database import TransactionConn
from app.dependencies.previews import PreviewIds, PreviewLimit
from app.dependencies.rbac import ProjectPermission, TaskPermission, allows_task
from app.helpers.response_api import JsonResponse
from app.models.data_management import project_images as project_images_table
from app.models.data_management import shared_images as shared_images_table
from app.models.image import images as images_table
from app.models.job import jobs as jobs_table
from app.models.task import tasks as tasks_table
from app.repositories.history import HistoryRepository
from app.repositories.job import JobRepository
from app.repositories.task import TaskRepository
from app.schemas.auth import UserBase
from app.schemas.data_management import TaskCreateWithFilePaths
from app.schemas.job import JobResponse
from app.schemas.preview import PreviewPicture
from app.schemas.task import (
    JobPreview,
    TaskCreate,
    TaskCreateWithMockImages,
    TaskCreationPreview,
    TaskDetailResponse,
    TaskResponse,
    TaskUpdate,
    TaskWithJobsResponse,
)
from app.services.history import record, record_task_change
from app.services.image_file import require_relative_path
from app.services.preview import list_previews
from app.services.project import require_user, require_values
from app.services.table_statistics import analyze_after_large_write
from app.services.task_creation import TaskCreationService, job_sizes

router = APIRouter(prefix="/api/v1", tags=["Tasks"])


async def _held(connection: AsyncConnection, task_id: int) -> dict:
    """The task as it is before a change, which nobody else can change until this request is over."""
    task = await HistoryRepository.before(connection, tasks_table, task_id)
    if not task:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Task not found")
    return task


@router.get("/projects/{project_id}/tasks", response_model=JsonResponse[list[TaskResponse], None])
async def list_tasks(
    project: Annotated[dict, Depends(ProjectPermission("viewer"))],
    connection: TransactionConn,
    task_status: str | None = None,
    include_archived: bool = False,
):
    """List the project's tasks, leaving out those a restricted member may not open."""
    tasks = await TaskRepository.list_for_project(
        connection, project["id"], status=task_status, include_archived=include_archived
    )
    membership = project.get("_membership")
    tasks = [t for t in tasks if allows_task(membership, t["id"])]
    if allowed_jobs := (membership or {}).get("allowed_job_ids"):
        with_allowed_job = await JobRepository.tasks_of(connection, allowed_jobs)
        tasks = [t for t in tasks if t["id"] in with_allowed_job]
    return JsonResponse(
        data=[TaskResponse(**t) for t in tasks],
        message=f"Found {len(tasks)} task(s)",
        status_code=status.HTTP_200_OK,
    )


@router.post("/projects/{project_id}/tasks", response_model=JsonResponse[TaskResponse, None])
async def create_task(
    payload: TaskCreate,
    project: Annotated[dict, Depends(ProjectPermission("maintainer"))],
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """Create a new task. Requires maintainer role."""
    if payload.assignee_id:
        await require_user(connection, payload.assignee_id)
    task = await TaskRepository.create(connection, project["id"], payload.model_dump())
    await record(
        connection,
        project["id"],
        current_user.id,
        "task",
        "created",
        task=task,
        detail={"to": await HistoryRepository.name_of(connection, task["assignee_id"])},
    )
    return JsonResponse(
        data=TaskResponse(**task),
        message="Task created successfully",
        status_code=status.HTTP_201_CREATED,
    )


# Before /tasks/{task_id}, which would take the word for an id
@router.get("/tasks/previews", response_model=JsonResponse[dict[int, list[PreviewPicture]], None])
async def list_task_previews(
    ids: PreviewIds,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
    limit: PreviewLimit = 3,
):
    """A few pictures of each task, annotated ones first. A task without pictures, or one the caller does not see in its list, is left out."""
    pictures = await list_previews(connection, "tasks", ids, limit, current_user)
    return JsonResponse(
        data=pictures,
        message=f"Found pictures for {len(pictures)} task(s)",
        status_code=status.HTTP_200_OK,
    )


@router.get("/tasks/{task_id}", response_model=JsonResponse[TaskDetailResponse, None])
async def get_task(
    task: Annotated[dict, Depends(TaskPermission("viewer"))],
    connection: TransactionConn,
):
    """Get task details with job count."""
    job_count = await TaskRepository.get_job_count(connection, task["id"])

    response = TaskDetailResponse(
        **{k: v for k, v in task.items() if not k.startswith("_")},
        job_count=job_count,
    )

    return JsonResponse(
        data=response,
        message="Task retrieved successfully",
        status_code=status.HTTP_200_OK,
    )


@router.patch("/tasks/{task_id}", response_model=JsonResponse[TaskResponse, None])
async def update_task(
    payload: TaskUpdate,
    task: Annotated[dict, Depends(TaskPermission("maintainer"))],
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """Update a task. Requires maintainer role."""
    update_data = payload.model_dump(exclude_unset=True)
    if not update_data:
        return JsonResponse(
            data=TaskResponse(**{k: v for k, v in task.items() if not k.startswith("_")}),
            message="No changes",
            status_code=status.HTTP_200_OK,
        )

    require_values(tasks_table, update_data)
    if update_data.get("assignee_id"):
        await require_user(connection, update_data["assignee_id"])

    before = await _held(connection, task["id"])
    updated = await TaskRepository.update(connection, task["id"], update_data)
    await record_task_change(connection, current_user.id, before, updated)
    return JsonResponse(
        data=TaskResponse(**updated),
        message="Task updated successfully",
        status_code=status.HTTP_200_OK,
    )


@router.post("/tasks/{task_id}/archive", response_model=JsonResponse[TaskResponse, None])
async def archive_task(
    task_id: int,
    current_user: Annotated[UserBase, Depends(get_admin_user)],
    connection: TransactionConn,
):
    """Archive a task. Requires admin role."""
    task = await _held(connection, task_id)
    updated = await TaskRepository.update(connection, task_id, {"is_archived": True})
    await record_task_change(connection, current_user.id, task, updated)
    return JsonResponse(
        data=TaskResponse(**updated),
        message="Task archived successfully",
        status_code=status.HTTP_200_OK,
    )


@router.post("/tasks/{task_id}/unarchive", response_model=JsonResponse[TaskResponse, None])
async def unarchive_task(
    task_id: int,
    current_user: Annotated[UserBase, Depends(get_admin_user)],
    connection: TransactionConn,
):
    """Unarchive a task. Requires admin role."""
    task = await _held(connection, task_id)
    updated = await TaskRepository.update(connection, task_id, {"is_archived": False})
    await record_task_change(connection, current_user.id, task, updated)
    return JsonResponse(
        data=TaskResponse(**updated),
        message="Task unarchived successfully",
        status_code=status.HTTP_200_OK,
    )


@router.delete("/tasks/{task_id}")
async def delete_task(
    task_id: int,
    current_user: Annotated[UserBase, Depends(get_admin_user)],
    connection: TransactionConn,
):
    """Delete a task. Requires admin role and archived status."""
    task = await _held(connection, task_id)
    if not task["is_archived"]:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="Task must be archived before deletion"
        )

    await TaskRepository.delete(connection, task_id)
    await record(connection, task["project_id"], current_user.id, "task", "deleted", task=task)
    return JsonResponse(
        data={"deleted": True},
        message="Task deleted successfully",
        status_code=status.HTTP_200_OK,
    )


@router.post("/tasks/{task_id}/assign", response_model=JsonResponse[TaskResponse, None])
async def assign_task(
    payload: dict,
    task: Annotated[dict, Depends(TaskPermission("maintainer"))],
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """Assign a task to a user. Requires maintainer role."""
    assignee_id = payload.get("assignee_id")
    # if assignee_id is explicit null, it means unassign
    if assignee_id is not None:
        try:
            assignee_id = UUID(str(assignee_id))
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="assignee_id: must be a user id or null",
            ) from exc
        await require_user(connection, assignee_id)

    before = await _held(connection, task["id"])
    updated = await TaskRepository.update(connection, task["id"], {"assignee_id": assignee_id})
    await record_task_change(connection, current_user.id, before, updated)

    return JsonResponse(
        data=TaskResponse(**updated),
        message="Task assigned successfully" if assignee_id else "Task unassigned successfully",
        status_code=status.HTTP_200_OK,
    )


# =============================================================================
# Task Creation with Images & Job Chunking
# =============================================================================


@router.post(
    "/projects/{project_id}/tasks/preview",
    response_model=JsonResponse[TaskCreationPreview, None],
)
@only_reads
async def preview_task_creation(
    payload: TaskCreateWithMockImages,
    project: Annotated[dict, Depends(ProjectPermission("maintainer"))],
):
    """Preview task creation showing job breakdown. Does not create anything."""
    for image in payload.images:
        require_relative_path(image.filename)
    total_images = len(payload.images)
    chunk_size = payload.chunk_size

    sizes = job_sizes(total_images, chunk_size)

    return JsonResponse(
        data=TaskCreationPreview(
            task_name=payload.name,
            total_images=total_images,
            chunk_size=chunk_size,
            distribution_order=payload.distribution_order,
            jobs=[JobPreview(sequence_number=i, image_count=n) for i, n in enumerate(sizes)],
        ),
        message=f"{len(sizes)} job(s) will be created",
        status_code=status.HTTP_200_OK,
    )


@router.post(
    "/projects/{project_id}/tasks/create-with-images",
    response_model=JsonResponse[TaskWithJobsResponse, None],
)
async def create_task_with_images(
    payload: TaskCreateWithMockImages,
    request: Request,
    background: BackgroundTasks,
    project: Annotated[dict, Depends(ProjectPermission("maintainer"))],
    connection: TransactionConn,
):
    """
    Create a task with images and automatic job chunking.

    This endpoint:
    1. Creates the task
    2. Calculates job count based on chunk size
    3. Creates jobs automatically
    4. Distributes images across jobs
    5. Returns task with jobs and duplicate warnings

    Note: Image upload is mocked - real S3/MinIO integration deferred.
    """
    for image in payload.images:
        require_relative_path(image.filename)
    if payload.assignee_id:
        await require_user(connection, payload.assignee_id)

    task, created_jobs = await TaskCreationService.with_images(connection, project, payload)
    total_images = len(payload.images)
    analyze_after_large_write(background, request, total_images, images_table, jobs_table)

    return JsonResponse(
        data=TaskWithJobsResponse(
            task=TaskResponse(**task),
            jobs=[JobResponse(**j) for j in created_jobs],
            total_images=total_images,
            duplicate_count=0,  # Duplicate detection not yet implemented
            duplicate_filenames=[],
        ),
        message=f"Task created with {len(created_jobs)} job(s) and {total_images} image(s)",
        status_code=status.HTTP_201_CREATED,
    )


@router.post(
    "/projects/{project_id}/tasks/create-with-file-paths",
    response_model=JsonResponse[TaskWithJobsResponse, None],
)
async def create_task_with_file_paths(
    payload: TaskCreateWithFilePaths,
    request: Request,
    background: BackgroundTasks,
    project: Annotated[dict, Depends(ProjectPermission("maintainer"))],
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: TransactionConn,
):
    """
    Create a task with images from file share paths.

    This endpoint:
    1. Registers file paths as shared_images (if not already registered)
    2. Adds images to project pool (if not already in pool)
    3. Creates the task with job chunking
    4. Links job images to shared_images via shared_image_id

    File paths must exist in the file share directory (/data/share).
    """
    if payload.assignee_id:
        await require_user(connection, payload.assignee_id)

    created = await TaskCreationService.with_file_paths(
        connection, project, payload, current_user.id
    )
    if not created:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No valid images found in the provided file paths",
        )
    task, created_jobs, total_images, failed_paths = created

    analyze_after_large_write(
        background,
        request,
        total_images,
        shared_images_table,
        project_images_table,
        images_table,
        jobs_table,
    )

    return JsonResponse(
        data=TaskWithJobsResponse(
            task=TaskResponse(**task),
            jobs=[JobResponse(**j) for j in created_jobs],
            total_images=total_images,
            duplicate_count=len(failed_paths),
            duplicate_filenames=failed_paths,  # Reusing field for failed paths
        ),
        message=f"Task created with {len(created_jobs)} job(s) and {total_images} image(s)",
        status_code=status.HTTP_201_CREATED,
    )
