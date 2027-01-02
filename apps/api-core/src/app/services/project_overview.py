"""The overview of a project: the board of each person, and the figures its panels need.

Who may ask for what is decided in the router. Nothing here shows more than the role of the caller opens elsewhere.
"""

from collections.abc import Sequence
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import HTTPException, status
from sqlalchemy.ext.asyncio import AsyncConnection

from app.dependencies.rbac import LIMITED_ACCESS, allows_task, has_role, is_restricted
from app.repositories.annotation_activity import AnnotationActivityRepository
from app.repositories.project import ProjectMemberRepository, ProjectRepository
from app.repositories.project_overview import BoardRepository, NoteRepository, WorkRepository
from app.repositories.task import TaskRepository
from app.schemas.project_overview import (
    Board,
    BoardPanel,
    BoardSave,
    Note,
    ObjectsByDay,
    OverviewJob,
    OverviewJobs,
    OverviewTask,
    Pace,
    PaceWeek,
    PeopleAtWork,
    PersonAtWork,
)
from app.services.project import name_of

#: Whose start each choice of `save_for` changes
ROLES_OF = {
    "annotators": ("annotator",),
    "maintainers": ("maintainer",),
    "viewers": ("viewer",),
    "everybody": ("annotator", "maintainer", "viewer"),
}
#: Somebody who saved this recently is at work now
NOW = timedelta(minutes=10)


def _person(account_id, row) -> dict | None:
    return {"id": account_id, "name": name_of(row)} if account_id else None


def _job_name(job_id: int) -> dict:
    """The app calls a job by its id everywhere. Its place in the task starts at 0 and is shown nowhere."""
    return {"id": job_id, "number": job_id}


def _starts_of(dates: Sequence[date], time_zone: ZoneInfo) -> list[datetime]:
    """When these days begin. In UTC, because Postgres does not have to know the time zone, and a day can have 23 or 25 hours."""
    return [datetime.combine(day, time(), time_zone).astimezone(timezone.utc) for day in dates]


class BoardService:
    @staticmethod
    async def read(connection: AsyncConnection, project: dict) -> Board:
        """The user's own board, else the start that a maintainer saved for the role."""
        role = project["_user_role"]
        # The owner and admins start where maintainers do
        start = "maintainer" if has_role(role, "maintainer") else role
        row = await BoardRepository.first(connection, project["id"], project["_user_id"], start)
        return Board(panels=row and row["panels"], is_own=bool(row and row["user_id"]))

    @staticmethod
    async def save(connection: AsyncConnection, project: dict, payload: BoardSave) -> Board:
        """Save the board of the user, or where everybody with a role starts. The second changes no board of a person, the user's own included."""
        if payload.save_for != "me":
            BoardService._require_say_over_others(project)
        await BoardService._require_filters(connection, project["id"], payload.panels)
        panels = [panel.model_dump(mode="json") for panel in payload.panels]
        place = (connection, project["id"])
        if payload.save_for == "me":
            await BoardRepository.save_own(*place, project["_user_id"], panels)
        else:
            await BoardRepository.save_for_roles(
                *place, ROLES_OF[payload.save_for], panels, project["_user_id"]
            )
        return await BoardService.read(connection, project)

    @staticmethod
    def _require_say_over_others(project: dict) -> None:
        if not has_role(project["_user_role"], "maintainer"):
            raise HTTPException(
                status.HTTP_403_FORBIDDEN, "Only a maintainer can change where others start"
            )
        if is_restricted(project.get("_membership")):
            raise HTTPException(status.HTTP_403_FORBIDDEN, LIMITED_ACCESS)

    @staticmethod
    async def _require_filters(
        connection: AsyncConnection, project_id: int, panels: list[BoardPanel]
    ) -> None:
        wanted = {panel.filter_id for panel in panels if panel.filter_id}
        if wanted and await BoardRepository.count_filters(connection, project_id, wanted) < len(
            wanted
        ):
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "A saved filter on this board is not in the project any more. Take its panel off first",
            )

    @staticmethod
    async def reset(connection: AsyncConnection, project: dict) -> Board:
        await BoardRepository.delete_own(connection, project["id"], project["_user_id"])
        return await BoardService.read(connection, project)


class NoteService:
    @staticmethod
    async def read(connection: AsyncConnection, project: dict) -> Note:
        body = await NoteRepository.read(connection, project["id"], project["_user_id"])
        return Note(body=body or "")

    @staticmethod
    async def save(connection: AsyncConnection, project: dict, note: Note) -> Note:
        place = (connection, project["id"], project["_user_id"])
        if note.body.strip():
            await NoteRepository.save(*place, note.body)
            return note
        await NoteRepository.delete(*place)
        return Note(body="")


class WorkService:
    @staticmethod
    async def jobs(connection: AsyncConnection, project: dict) -> OverviewJobs:
        """The tasks of the list of tasks with their jobs, as far as the caller may open them. The counts of a task are those of that list."""
        membership = project.get("_membership")
        last = await WorkRepository.last_by_job(connection, project["id"])
        jobs_of: dict[int, list[OverviewJob]] = {}
        for job in await WorkRepository.list_jobs(connection, project["id"], membership):
            worked = last.get(job["id"])
            jobs_of.setdefault(job["task_id"], []).append(
                OverviewJob(
                    **{
                        **job,
                        **_job_name(job["id"]),
                        "assignee": _person(job["assignee_id"], job),
                        "worked_at": worked and worked["last_at"],
                        "worked_by": worked and _person(worked["user_id"], worked),
                    }
                )
            )
        only_with_jobs = bool((membership or {}).get("allowed_job_ids"))
        return OverviewJobs(
            tasks=[
                OverviewTask(**{**task, "jobs": jobs_of.get(task["id"], [])})
                for task in await TaskRepository.list_for_project(connection, project["id"])
                if allows_task(membership, task["id"])
                and (task["id"] in jobs_of or not only_with_jobs)
            ]
        )

    @staticmethod
    async def _objects(
        connection: AsyncConnection, project: dict, days: int, time_zone: ZoneInfo
    ) -> tuple[list[date], dict]:
        """The last `days` days, today last, and how many objects each person made on each of them. Those of nobody known are under None."""
        today = datetime.now(time_zone).date()
        dates = [today - timedelta(days=ago) for ago in range(days - 1, -2, -1)]
        edges = _starts_of(dates, time_zone)
        changed = await AnnotationActivityRepository.jobs_changed_since(
            connection, [project["id"]], edges[0]
        )
        counts: dict = {}
        for row in await WorkRepository.count_by_person(
            connection, [job.id for job in changed], edges
        ):
            counts.setdefault(row.created_by, [0] * days)[row.period - 1] += row.objects
        return dates[:-1], counts

    @staticmethod
    async def people(
        connection: AsyncConnection, project: dict, days: int, time_zone: ZoneInfo
    ) -> PeopleAtWork:
        """Every member and the owner, the busiest of these days first."""
        owner = (await ProjectRepository.owners_of(connection, [project["id"]]))[project["id"]]
        # The owner is often a member too, and does not have to be one
        accounts = {
            member["user_id"]: (member["role"], member["user"])
            for member in await ProjectMemberRepository.list_with_users(connection, project["id"])
        } | {owner["id"]: ("owner", owner)}
        last = await WorkRepository.last_by_person(connection, project["id"])
        _, counts = await WorkService._objects(connection, project, days, time_zone)
        now = datetime.now(timezone.utc)

        people = []
        for user_id, (role, account) in accounts.items():
            work = last.get(user_id)
            people.append(
                PersonAtWork(
                    **_person(user_id, account),
                    role=role,
                    is_me=user_id == project["_user_id"],
                    is_now=bool(work and now - work["last_at"] <= NOW),
                    last_at=work and work["last_at"],
                    last_job=work and {**work, **_job_name(work["job_id"])},
                    days=counts.get(user_id, [0] * days),
                )
            )
        people.sort(
            key=lambda person: (
                -sum(person.days),
                -person.last_at.timestamp() if person.last_at else 0,
                person.name.lower(),
            )
        )
        return PeopleAtWork(people=people)

    @staticmethod
    async def objects_by_day(
        connection: AsyncConnection, project: dict, days: int, time_zone: ZoneInfo
    ) -> ObjectsByDay:
        dates, counts = await WorkService._objects(connection, project, days, time_zone)
        return ObjectsByDay(
            days=dates,
            mine=counts.get(project["_user_id"], [0] * days),
            all=[sum(of_day) for of_day in zip([0] * days, *counts.values())],
        )

    @staticmethod
    async def pace(
        connection: AsyncConnection, project: dict, weeks: int, time_zone: ZoneInfo
    ) -> Pace:
        """How many images were annotated by the end of each of the last `weeks` weeks, this one last. A picture in two jobs is two images."""
        today = datetime.now(time_zone).date()
        monday = today - timedelta(days=today.weekday())
        starts = [monday - timedelta(weeks=ago) for ago in range(weeks - 1, -1, -1)]
        rows = {
            row.period: row
            for row in await WorkRepository.count_by_first_annotation(
                connection, project["id"], _starts_of(starts, time_zone)
            )
        }
        total = sum(row.images for row in rows.values())
        rows.pop(None, None)
        annotated = rows[0].images if 0 in rows else 0
        found = []
        for period, start in enumerate(starts, start=1):
            row = rows.get(period)
            annotated += row.images if row else 0
            found.append(
                PaceWeek(start=start, images=annotated, by_people=row.by_people if row else 0)
            )
        return Pace(total_images=total, annotated_images=annotated, weeks=found)
