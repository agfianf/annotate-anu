"""Router for the overview of a project: the board of each person, a private note, and figures about the work."""

from typing import Annotated
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Query, status

from app.dependencies.database import TransactionConn
from app.dependencies.rbac import ProjectPermission
from app.helpers.response_api import JsonResponse
from app.schemas.project_overview import (
    Board,
    BoardSave,
    Note,
    ObjectsByDay,
    OverviewJobs,
    Pace,
    PeopleAtWork,
)
from app.services.project_overview import BoardService, NoteService, WorkService

router = APIRouter(prefix="/api/v1/projects", tags=["Project Overview"])

Viewer = Annotated[dict, Depends(ProjectPermission("viewer"))]
#: For figures about the whole project, which a member limited to some tasks or jobs does not get
ViewerOfAll = Annotated[dict, Depends(ProjectPermission("viewer", whole_project=True))]
MaintainerOfAll = Annotated[dict, Depends(ProjectPermission("maintainer", whole_project=True))]
Days = Annotated[int, Query(ge=1, le=366, description="How many days, today included")]
TimeZone = Annotated[
    ZoneInfo, Query(description="Where a day begins and ends, such as Asia/Jakarta")
]
UTC = ZoneInfo("UTC")


@router.get("/{project_id}/board", response_model=JsonResponse[Board, None])
async def read_board(project: Viewer, connection: TransactionConn):
    """The caller's panels: their own, else the start that a maintainer saved for their role, else null."""
    board = await BoardService.read(connection, project)
    return JsonResponse(data=board, message="Board found", status_code=status.HTTP_200_OK)


@router.put("/{project_id}/board", response_model=JsonResponse[Board, None])
async def save_board(payload: BoardSave, project: Viewer, connection: TransactionConn):
    """Save the caller's own board, or as a maintainer where everybody with a role starts. Boards that people changed themselves stay as they are. The answer is the caller's board."""
    board = await BoardService.save(connection, project, payload)
    return JsonResponse(data=board, message="Board saved", status_code=status.HTTP_200_OK)


@router.delete("/{project_id}/board", response_model=JsonResponse[Board, None])
async def reset_board(project: Viewer, connection: TransactionConn):
    """Forget the caller's own board, and go back to the start of their role."""
    board = await BoardService.reset(connection, project)
    return JsonResponse(data=board, message="Board reset", status_code=status.HTTP_200_OK)


@router.get("/{project_id}/note", response_model=JsonResponse[Note, None])
async def read_note(project: Viewer, connection: TransactionConn):
    """The caller's private note. Nobody can read that of somebody else, whatever their role."""
    note = await NoteService.read(connection, project)
    return JsonResponse(data=note, message="Note found", status_code=status.HTTP_200_OK)


@router.put("/{project_id}/note", response_model=JsonResponse[Note, None])
async def save_note(payload: Note, project: Viewer, connection: TransactionConn):
    """Save the caller's private note. An empty one is deleted."""
    note = await NoteService.save(connection, project, payload)
    return JsonResponse(data=note, message="Note saved", status_code=status.HTTP_200_OK)


@router.get("/{project_id}/overview/jobs", response_model=JsonResponse[OverviewJobs, None])
async def list_jobs_by_task(project: Viewer, connection: TransactionConn):
    """The tasks and their jobs without archived ones, with who last worked in each. A limited member gets only those open to them."""
    found = await WorkService.jobs(connection, project)
    return JsonResponse(
        data=found, message=f"Found {len(found.tasks)} task(s)", status_code=status.HTTP_200_OK
    )


@router.get("/{project_id}/overview/people", response_model=JsonResponse[PeopleAtWork, None])
async def list_people_at_work(
    project: MaintainerOfAll,
    connection: TransactionConn,
    days: Days = 14,
    time_zone: TimeZone = UTC,
):
    """Every member and the owner with what they made on each day, and where they last worked. For maintainers."""
    found = await WorkService.people(connection, project, days, time_zone)
    return JsonResponse(
        data=found, message=f"Found {len(found.people)} person(s)", status_code=status.HTTP_200_OK
    )


@router.get(
    "/{project_id}/overview/objects-by-day", response_model=JsonResponse[ObjectsByDay, None]
)
async def count_objects_by_day(
    project: ViewerOfAll,
    connection: TransactionConn,
    days: Days = 14,
    time_zone: TimeZone = UTC,
):
    """Objects made on each day by the caller and by everybody, without imported ones and those a model made by itself."""
    counts = await WorkService.objects_by_day(connection, project, days, time_zone)
    return JsonResponse(
        data=counts,
        message=f"Counted the objects of {days} day(s)",
        status_code=status.HTTP_200_OK,
    )


@router.get("/{project_id}/overview/pace", response_model=JsonResponse[Pace, None])
async def read_pace(
    project: ViewerOfAll,
    connection: TransactionConn,
    weeks: Annotated[int, Query(ge=1, le=104, description="How many weeks, with this one")] = 8,
    time_zone: TimeZone = UTC,
):
    """How many images were annotated at the end of each week, which begins on Monday. An image counts since its oldest annotation that is still there."""
    pace = await WorkService.pace(connection, project, weeks, time_zone)
    return JsonResponse(
        data=pace, message=f"Counted {weeks} week(s)", status_code=status.HTTP_200_OK
    )
