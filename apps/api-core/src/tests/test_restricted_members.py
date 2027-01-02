"""A member limited to some tasks or jobs sees nothing of the others."""

import re
import uuid

import pytest
from fastapi.routing import iter_route_contexts

from app.dependencies.rbac import LIMITED_ACCESS
from app.models.data_management import project_images, shared_images
from tests.router_support import World, app, error, http_client

#: Project routes a restricted member may still read: the project's setup and its own list of tasks, the history, the overviews of labels and members, and what needs a look, which are narrowed
NARROWED_OR_SETUP = {
    "",
    "/attributes/schemas",
    "/attributes/schemas/{schema_id}",
    "/available-users",
    "/board",
    "/history",
    "/labels",
    "/labels/overview",
    "/members",
    "/members/overview",
    "/note",
    "/overview/jobs",
    "/overview/look",
    "/overview/look/{kind}",
    "/saved-filters",
    "/saved-filters/{filter_id}",
    "/tag-categories",
    "/tag-categories/{category_id}",
    "/tags",
    "/tags/{tag_id}",
    "/tasks",
}
PREFIX = "/api/v1/projects/{project_id}"


def project_reads() -> list[str]:
    return [
        route.path.removeprefix(PREFIX)
        for route in iter_route_contexts(app.routes)
        if getattr(route, "path", "").startswith(PREFIX) and "GET" in (route.methods or ())
    ]


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        yield client


@pytest.fixture(scope="module")
def world(db_engine):
    world = World(db_engine)
    owner = world.user("member")
    project = world.project(owner)
    shared = world.insert(shared_images, file_path="r/a.jpg", filename="a.jpg")
    world.insert(project_images, project_id=project["id"], shared_image_id=shared["id"])

    open_task, closed_task = world.task(project), world.task(project)
    jobs = [
        world.job(open_task, sequence_number=0),
        world.job(open_task, sequence_number=1),
        world.job(closed_task, sequence_number=0),
    ]
    for job in jobs:
        world.image(job, shared_image_id=shared["id"], sequence_number=0)

    by_task, by_job = world.user(), world.user()
    world.member(project, by_task, "maintainer", allowed_task_ids=[open_task["id"]])
    world.member(project, by_job, "maintainer", allowed_job_ids=[jobs[1]["id"]])
    free = world.user()
    world.member(project, free, "maintainer")

    world.owner, world.free, world.by_task, world.by_job = owner, free, by_task, by_job
    world.project_id, world.shared_id = project["id"], shared["id"]
    world.open_task, world.closed_task, world.jobs = open_task, closed_task, jobs
    world.stranger = world.user()
    return world


#: The id of nothing. Always the same, because it is in the names of the tests, and pytest-xdist needs those to be equal in every worker.
NOBODYS_ID = "00000000-0000-4000-8000-000000000000"


@pytest.mark.parametrize("path", [p for p in project_reads() if p not in NARROWED_OR_SETUP])
async def test_a_project_wide_read_is_refused_to_a_restricted_member(client, world, path):
    url = PREFIX.format(project_id=world.project_id) + re.sub(r"\{[^}]+\}", str(uuid.uuid4()), path)
    for member in (world.by_task, world.by_job):
        response = await client.get(url, headers=member["headers"])
        assert response.json() == error(403, LIMITED_ACCESS), path
    response = await client.get(url, headers=world.free["headers"])
    assert response.status_code != 403, path


@pytest.mark.parametrize(
    "method, path",
    [
        ("POST", "/analytics/start-quality-job"),
        ("POST", "/analytics/sync-quality"),
        ("POST", "/exports/preview"),
        ("POST", "/exports"),
        ("POST", "/images"),
        ("DELETE", "/images"),
        ("POST", "/images/bulk-tag"),
        ("POST", "/images/bulk-attributes"),
        ("DELETE", f"/labels/{NOBODYS_ID}"),
        ("PATCH", f"/labels/{NOBODYS_ID}"),
        ("PATCH", f"/tags/{NOBODYS_ID}"),
        ("DELETE", f"/tags/{NOBODYS_ID}"),
        ("PATCH", f"/tag-categories/{NOBODYS_ID}"),
        ("POST", "/tag-categories/reorder"),
        ("DELETE", f"/tag-categories/{NOBODYS_ID}"),
        ("PATCH", f"/attributes/schemas/{NOBODYS_ID}"),
        ("DELETE", f"/attributes/schemas/{NOBODYS_ID}"),
    ],
)
async def test_a_project_wide_write_is_refused_to_a_restricted_member(client, world, method, path):
    url = PREFIX.format(project_id=world.project_id) + path
    for member in (world.by_task, world.by_job):
        response = await client.request(method, url, json={}, headers=member["headers"])
        assert response.json() == error(403, LIMITED_ACCESS)
    response = await client.request(method, url, json={}, headers=world.free["headers"])
    assert response.status_code != 403


async def test_the_job_list_holds_only_the_jobs_the_member_may_open(client, world):
    async def listed(user, task):
        response = await client.get(f"/api/v1/tasks/{task['id']}/jobs", headers=user["headers"])
        return [job["id"] for job in response.json()["data"] or []], response.status_code

    first, second, third = (job["id"] for job in world.jobs)
    assert await listed(world.owner, world.open_task) == ([first, second], 200)
    assert await listed(world.by_task, world.open_task) == ([first, second], 200)
    assert await listed(world.by_job, world.open_task) == ([second], 200)
    assert await listed(world.by_task, world.closed_task) == ([], 403)


async def test_a_job_outside_the_restriction_cannot_be_opened(client, world):
    for job, expected in [(world.jobs[1], 200), (world.jobs[0], 403), (world.jobs[2], 403)]:
        for url in (f"/api/v1/jobs/{job['id']}", f"/api/v1/jobs/{job['id']}/images"):
            response = await client.get(url, headers=world.by_job["headers"])
            assert response.status_code == expected, (url, response.text)


async def test_the_jobs_of_a_shared_image_are_those_the_caller_may_open(client, world):
    async def seen(user):
        response = await client.get(
            f"/api/v1/shared-images/{world.shared_id}/jobs", headers=user["headers"]
        )
        return sorted(job["job_id"] for job in response.json()["data"])

    first, second, third = (job["id"] for job in world.jobs)
    assert await seen(world.owner) == [first, second, third]
    assert await seen(world.free) == [first, second, third]
    assert await seen(world.by_task) == [first, second]
    assert await seen(world.by_job) == [second]
    assert await seen(world.stranger) == []


async def test_a_member_limited_to_jobs_sees_their_tasks_and_changes_none(client, world):
    """A task holds other jobs too, so being let into one job gives no say over the task."""
    allowed, closed = world.open_task["id"], world.closed_task["id"]
    headers = world.by_job["headers"]
    listed = await client.get(f"/api/v1/projects/{world.project_id}/tasks", headers=headers)
    assert [task["id"] for task in listed.json()["data"]] == [allowed]
    assert (await client.get(f"/api/v1/tasks/{allowed}", headers=headers)).status_code == 200
    for method, path, body in [
        ("GET", f"/tasks/{closed}", None),
        ("GET", f"/tasks/{closed}/jobs", None),
        ("PATCH", f"/tasks/{allowed}", {"name": "mine now"}),
        ("POST", f"/tasks/{allowed}/jobs", {"sequence_number": 9}),
        ("POST", f"/tasks/{allowed}/jobs/bulk?count=2", None),
    ]:
        response = await client.request(method, f"/api/v1{path}", json=body, headers=headers)
        assert response.json() == error(403, LIMITED_ACCESS), (method, path)
