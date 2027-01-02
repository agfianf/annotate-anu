"""Projects and what hangs off them: labels, members and the raw activity log.

Role checks by project live in :mod:`app.dependencies.rbac`; the rules here are the rest.
"""

from collections.abc import Mapping
from datetime import datetime, time, timedelta, timezone
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from fastapi import HTTPException, status
from sqlalchemy import Table
from sqlalchemy.ext.asyncio import AsyncConnection

from app.dependencies.rbac import (
    ROLE_HIERARCHY,
    allows_job,
    allows_task,
    has_role,
    resolve_projects_access,
)
from app.models.project import labels, project_members, projects
from app.repositories.activity import ProjectActivityRepository
from app.repositories.annotation_activity import AnnotationActivityRepository
from app.repositories.history import HistoryRepository
from app.repositories.image_class import ImageClassRepository
from app.repositories.job import JobRepository
from app.repositories.project import LabelRepository, ProjectMemberRepository, ProjectRepository
from app.repositories.tag_category import TagCategoryRepository
from app.repositories.task import TaskRepository
from app.repositories.user import UserAsyncRepository
from app.schemas.auth import UserBase, UserRole
from app.services.annotation import AnnotationService
from app.services.history import (
    record,
    record_label_change,
    record_member,
    record_project_change,
)
from app.services.job_status import OPEN_STATUSES

PROJECT_CREATOR_ROLES = (UserRole.ADMIN, UserRole.MEMBER)
#: People an overview names; the rest are only counted
OVERVIEW_MEMBERS = 4
#: Open jobs an overview lists for one member; the rest are only counted
OVERVIEW_JOBS = 20


def _not_found(what: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{what} not found")


def _bad_request(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=detail)


def _unprocessable(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)


def require_values(table: Table, data: dict) -> None:
    """Refuse an explicit null for a column of `table` that cannot hold one."""
    for field, value in data.items():
        if value is None and field in table.c and not table.c[field].nullable:
            raise _unprocessable(f"{field}: cannot be null")


async def require_user(connection: AsyncConnection, user_id: UUID) -> None:
    """Refuse a request body that names a user who does not exist."""
    if not await UserAsyncRepository.get_by_id(connection, user_id):
        raise _bad_request("User not found")


def _require_known_role(role: str) -> None:
    if role not in ROLE_HIERARCHY:
        raise _unprocessable(f"role: must be one of {', '.join(ROLE_HIERARCHY)}")


def name_of(account: dict) -> str:
    """The name to show for an account."""
    return account["full_name"] or account["username"]


def _person(account: dict) -> dict:
    return {"id": account["id"], "name": name_of(account)}


class ProjectService:
    """Business rules for projects, labels, members and activity."""

    # ------------------------------------------------------------------ projects

    @staticmethod
    async def list_for_user(
        connection: AsyncConnection, user_id: UUID, include_archived: bool
    ) -> list[dict]:
        return await ProjectRepository.list_for_user(connection, user_id, include_archived)

    @staticmethod
    async def list_overviews(
        connection: AsyncConnection, user: UserBase, include_archived: bool
    ) -> list[dict]:
        """What a list shows of each of the user's projects besides its name, in the order of `list_for_user`.

        The counts add up the tasks that `GET /projects/{id}/tasks` lists for this user: without archived ones, and for a member limited to some tasks or jobs without the others.
        """
        found = await ProjectRepository.list_for_user(connection, user.id, include_archived)
        access = await resolve_projects_access(connection, [p["id"] for p in found], user)
        ids = [project["id"] for project in found if project["id"] in access]
        changed = {project["id"]: project["updated_at"] for project in found}
        overviews = {
            project_id: {
                "project_id": project_id,
                "task_count": 0,
                "total_images": 0,
                "annotated_images": 0,
                "changed_at": changed[project_id],
                "labels": [],
                "member_count": 0,
                "members": [],
                "can_manage": has_role(access[project_id][0], "maintainer"),
            }
            for project_id in ids
        }
        if not ids:
            return []

        for task in await ProjectService._listed_tasks(
            connection, {project_id: access[project_id][1] for project_id in ids}
        ):
            overview = overviews[task["project_id"]]
            overview["task_count"] += 1
            overview["total_images"] += task["total_images"]
            overview["annotated_images"] += task["annotated_images"]
            overview["changed_at"] = max(overview["changed_at"], task["updated_at"])
        for label in await LabelRepository.list_names(connection, ids):
            overviews[label["project_id"]]["labels"].append(label)

        # The owner is often a member too, and does not have to be one
        owners = await ProjectRepository.owners_of(connection, ids)
        for project_id, owner in owners.items():
            overviews[project_id]["members"].append(_person(owner))
        for member in await ProjectMemberRepository.list_first(connection, ids, OVERVIEW_MEMBERS):
            project_id = member["project_id"]
            overviews[project_id]["member_count"] = member["member_count"]
            people = overviews[project_id]["members"]
            if len(people) < OVERVIEW_MEMBERS and member["id"] != owners[project_id]["id"]:
                people.append(_person(member))
        return list(overviews.values())

    @staticmethod
    async def count_annotations_by_day(
        connection: AsyncConnection, user: UserBase, days: int, time_zone: ZoneInfo
    ) -> list[dict]:
        """How many annotations the user and everybody else made on each of the last `days` days in this time zone, today last.

        It covers the projects of `list_overviews`, without archived projects and tasks. A member limited to some tasks or jobs gets only the annotations in those. Suggestions of a model count from when somebody accepts them, deleted annotations not at all, and imported ones neither, as an import would be one huge day. Older annotations have no author and count for the person their job is assigned to.
        """
        today = datetime.now(time_zone).date()
        dates = [today - timedelta(days=ago) for ago in range(days - 1, -2, -1)]
        # In UTC, because Postgres does not have to know the time zone, and a day can have 23 or 25 hours
        edges = [
            datetime.combine(date, time(), time_zone).astimezone(timezone.utc) for date in dates
        ]
        counts = [{"date": date, "mine": 0, "others": 0} for date in dates[:-1]]

        found = await ProjectRepository.list_for_user(connection, user.id)
        access = await resolve_projects_access(connection, [p["id"] for p in found], user)
        open_jobs = [
            job
            for job in await AnnotationActivityRepository.jobs_changed_since(
                connection, access, edges[0]
            )
            if allows_job(access[job.project_id][1], job.task_id, job.id)
        ]
        if open_jobs:
            for row in await AnnotationActivityRepository.count_by_period(
                connection,
                [job.id for job in open_jobs],
                [job.id for job in open_jobs if job.assignee_id == user.id],
                edges,
                user.id,
            ):
                day = counts[row.period - 1]
                day["mine"] += row.mine
                day["others"] += row.total - row.mine
        return counts

    @staticmethod
    async def _listed_tasks(
        connection: AsyncConnection, memberships: dict[int, dict | None]
    ) -> list[Mapping]:
        """The tasks of these projects that a user with these memberships gets in the task lists."""
        # A member limited to some jobs sees the tasks those are in
        allowed_jobs = {
            project_id: membership["allowed_job_ids"]
            for project_id, membership in memberships.items()
            if membership and membership["allowed_job_ids"]
        }
        open_tasks = {}
        if allowed_jobs:
            task_by_job = await JobRepository.task_by_job(
                connection, set().union(*allowed_jobs.values())
            )
            open_tasks = {
                project_id: {task_by_job.get(job_id) for job_id in job_ids}
                for project_id, job_ids in allowed_jobs.items()
            }
        return [
            task
            for task in await TaskRepository.list_progress(connection, memberships)
            if allows_task(memberships[task["project_id"]], task["id"])
            and task["id"] in open_tasks.get(task["project_id"], (task["id"],))
        ]

    @staticmethod
    async def create(connection: AsyncConnection, data: dict, current_user: UserBase) -> dict:
        """Create a project with its creator as maintainer and the default tag category."""
        if current_user.role not in PROJECT_CREATOR_ROLES:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only admins and members can create projects",
            )
        try:
            project = await ProjectRepository.create(
                connection, {**data, "owner_id": current_user.id}
            )
            await ProjectMemberRepository.create(
                connection, project["id"], {"user_id": current_user.id, "role": "maintainer"}
            )
            await TagCategoryRepository.create(
                connection,
                project["id"],
                {
                    "id": uuid4(),
                    "name": "uncategorized",
                    "display_name": "Uncategorized",
                    "color": "#9CA3AF",
                    "sidebar_order": -1,  # Show first
                    "created_at": datetime.now(timezone.utc),
                },
            )
        except ValueError as e:
            raise _bad_request(str(e))
        return project

    @staticmethod
    async def describe(connection: AsyncConnection, project: dict) -> dict:
        """The project plus its labels, member and task counts and the caller's role."""
        project_id = project["id"]
        return {
            **{k: v for k, v in project.items() if not k.startswith("_")},
            "labels": await LabelRepository.list_for_project(connection, project_id),
            "member_count": await ProjectMemberRepository.get_member_count(connection, project_id),
            "task_count": await ProjectRepository.get_task_count(connection, project_id),
            "user_role": project.get("_user_role", "viewer"),
        }

    @staticmethod
    async def update(
        connection: AsyncConnection, project: dict, data: dict, current_user: UserBase
    ) -> dict:
        """Change a project. Archiving or unarchiving this way takes the same right as /archive."""
        require_values(projects, data)
        project = await ProjectService._held(connection, project["id"])
        archived = data.get("is_archived", project["is_archived"])
        if archived != project["is_archived"] and current_user.role != UserRole.ADMIN:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN, detail="Admin access required"
            )
        if "model_settings" in data:
            data["model_settings"] = await ProjectService._merged_settings(
                connection, project, data["model_settings"]
            )
        updated = await ProjectRepository.update(connection, project["id"], data)
        await record_project_change(connection, current_user.id, project, updated)
        return updated

    @staticmethod
    async def _merged_settings(connection: AsyncConnection, project: dict, changes: dict) -> dict:
        """The settings of all models after these changes. Two people can change different ones at once, so the rest stays as it is in `project`, which nobody else can change meanwhile."""
        merged = dict(project["model_settings"])
        wanted: list[dict] = []
        for model_id, change in changes.items():
            if change is None:
                merged.pop(model_id, None)
                continue
            if classes := change.get("classes"):
                wanted += [{"label_id": label_id} for label_id in classes.values()]
                change["classes"] = {
                    name: label_id and str(label_id) for name, label_id in classes.items()
                }
            before = merged.get(model_id, {})
            if "question" in change:
                change["question"] = change["question"] and str(change["question"])
                if change["question"] != before.get("question"):
                    # They were answers to another question
                    change.setdefault("answers", None)
            if change.get("answers"):
                change["answers"] = {
                    name: tag_id and str(tag_id) for name, tag_id in change["answers"].items()
                }
            settings = {**before, **change}
            if change.get("question") or change.get("answers"):
                await ProjectService._check_question(connection, project["id"], settings)
            merged[model_id] = {
                field: value for field, value in settings.items() if value is not None
            }
        await AnnotationService.validate_labels(connection, project["id"], wanted)
        return merged

    @staticmethod
    async def _check_question(connection: AsyncConnection, project_id: int, settings: dict) -> None:
        """What a model answers has to be a category of the project, and its classes tags of that category."""
        choices = settings.get("question") and await ImageClassRepository.choices(
            connection, project_id, UUID(settings["question"])
        )
        if not choices:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Choose a tag category of the project")
        there = {str(choice["id"]) for choice in choices if choice["id"]}
        if {tag_id for tag_id in (settings.get("answers") or {}).values() if tag_id} - there:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST, "Not every tag belongs to the chosen category"
            )

    @staticmethod
    async def require(connection: AsyncConnection, project_id: int) -> dict:
        project = await ProjectRepository.get_by_id(connection, project_id)
        if not project:
            raise _not_found("Project")
        return project

    @staticmethod
    async def _held(connection: AsyncConnection, project_id: int) -> dict:
        project = await HistoryRepository.before(connection, projects, project_id)
        if not project:
            raise _not_found("Project")
        return project

    @staticmethod
    async def set_archived(
        connection: AsyncConnection, project_id: int, archived: bool, actor_id: UUID
    ) -> dict:
        project = await ProjectService._held(connection, project_id)
        updated = await ProjectRepository.update(connection, project_id, {"is_archived": archived})
        await record_project_change(connection, actor_id, project, updated)
        return updated

    @staticmethod
    async def delete(connection: AsyncConnection, project_id: int) -> None:
        """Delete an archived project and everything under it."""
        project = await ProjectService.require(connection, project_id)
        if not project["is_archived"]:
            raise _bad_request("Project must be archived before deletion")
        await ProjectRepository.delete(connection, project_id)

    # ------------------------------------------------------------------ labels

    @staticmethod
    async def list_labels(connection: AsyncConnection, project_id: int) -> list[dict]:
        return await LabelRepository.list_for_project(connection, project_id)

    @staticmethod
    async def create_label(
        connection: AsyncConnection, project_id: int, data: dict, actor_id: UUID
    ) -> dict:
        try:
            label = await LabelRepository.create(connection, project_id, data)
        except ValueError as e:
            raise _bad_request(str(e))
        await record(
            connection,
            project_id,
            actor_id,
            "label",
            "created",
            entity_id=label["id"],
            name=label["name"],
        )
        return label

    @staticmethod
    async def require_label(connection: AsyncConnection, project_id: int, label_id: UUID) -> dict:
        """A label of this project; one belonging to another project counts as missing."""
        label = await LabelRepository.get_by_id(connection, label_id)
        if not label or label["project_id"] != project_id:
            raise _not_found("Label")
        return label

    @staticmethod
    async def update_label(
        connection: AsyncConnection, label_id: UUID, data: dict, actor_id: UUID
    ) -> dict:
        require_values(labels, data)
        before = await HistoryRepository.before(connection, labels, label_id)
        if not before:
            raise _not_found("Label")
        try:
            updated = await LabelRepository.update(connection, label_id, data)
        except ValueError as e:
            raise _bad_request(str(e))
        await record_label_change(connection, actor_id, before, updated)
        return updated

    @staticmethod
    async def delete_label(
        connection: AsyncConnection, project_id: int, label_id: UUID, actor_id: UUID
    ) -> None:
        label = await ProjectService.require_label(connection, project_id, label_id)
        if await LabelRepository.delete(connection, label_id):
            await record(
                connection,
                project_id,
                actor_id,
                "label",
                "deleted",
                entity_id=label_id,
                name=label["name"],
            )

    # ------------------------------------------------------------------ members

    @staticmethod
    async def list_members(connection: AsyncConnection, project_id: int) -> list[dict]:
        return await ProjectMemberRepository.list_with_users(connection, project_id)

    @staticmethod
    async def list_member_overviews(
        connection: AsyncConnection, project_id: int, membership: dict | None
    ) -> list[dict]:
        """The open jobs of every member in the order of `list_members`, as far as a caller with this membership may open them."""
        overviews = {
            member["user_id"]: {
                "user_id": member["user_id"],
                "open_job_count": 0,
                "total_images": 0,
                "annotated_images": 0,
                "jobs": [],
            }
            for member in await ProjectMemberRepository.list_for_project(connection, project_id)
        }
        for job in await JobRepository.list_assigned(
            connection, project_id, membership, OPEN_STATUSES, OVERVIEW_JOBS
        ):
            # A job can still be assigned to somebody who left the project
            if overview := overviews.get(job["assignee_id"]):
                overview["open_job_count"] = job["job_count"]
                overview["total_images"] = job["images_in_all"]
                overview["annotated_images"] = job["annotated_in_all"]
                overview["jobs"].append(job)
        return list(overviews.values())

    @staticmethod
    async def list_available_users(connection: AsyncConnection, project_id: int) -> list[dict]:
        return await UserAsyncRepository.list_active_outside_project(connection, project_id)

    @staticmethod
    async def add_member(
        connection: AsyncConnection, project_id: int, data: dict, actor_id: UUID
    ) -> dict:
        _require_known_role(data["role"])
        await require_user(connection, data["user_id"])
        try:
            member = await ProjectMemberRepository.create(connection, project_id, data)
        except ValueError as e:
            raise _bad_request(str(e))
        await record_member(connection, actor_id, None, member)
        return member

    @staticmethod
    async def require_member(connection: AsyncConnection, project_id: int, member_id: UUID) -> dict:
        """A membership of this project; one belonging to another project counts as missing."""
        member = await ProjectMemberRepository.get_by_id(connection, member_id)
        if not member or member["project_id"] != project_id:
            raise _not_found("Member")
        return member

    @staticmethod
    async def update_member(
        connection: AsyncConnection, member_id: UUID, data: dict, actor_id: UUID
    ) -> dict:
        require_values(project_members, data)
        if "role" in data:
            _require_known_role(data["role"])
        before = await HistoryRepository.before(connection, project_members, member_id)
        if not before:
            raise _not_found("Member")
        updated = await ProjectMemberRepository.update(connection, member_id, data)
        await record_member(connection, actor_id, before, updated)
        return updated

    @staticmethod
    async def remove_member(
        connection: AsyncConnection, project_id: int, member_id: UUID, actor_id: UUID
    ) -> None:
        member = await ProjectService.require_member(connection, project_id, member_id)
        if await ProjectMemberRepository.delete(connection, member_id):
            await record_member(connection, actor_id, member, None)

    # ------------------------------------------------------------------ activity

    @staticmethod
    async def list_activity(
        connection: AsyncConnection, project_id: int, limit: int, offset: int
    ) -> tuple[list[dict], int]:
        """One page of activity, newest first, and the number of entries in all."""
        activities = await ProjectActivityRepository.list_for_project(
            connection, project_id, limit=limit, offset=offset
        )
        return activities, await ProjectActivityRepository.count_for_project(connection, project_id)
