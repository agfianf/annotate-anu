"""Behaviour of the task endpoints, including creating tasks with their jobs and images."""

import hashlib
import uuid

import pytest
from PIL import Image

from app.models.activity import project_activity
from app.models.data_management import project_images, shared_images
from app.models.image import images
from app.models.job import jobs
from app.models.task import tasks
from tests.router_support import World, error, http_client

TASK_FIELDS = {
    "id",
    "project_id",
    "name",
    "description",
    "assignee_id",
    "assignee",
    "job_assignees",
    "status",
    "is_archived",
    "is_approved",
    "approved_by",
    "approved_at",
    "version",
    "split",
    "total_images",
    "annotated_images",
    "created_at",
    "updated_at",
}
ROLES = ["outsider", "viewer", "annotator", "maintainer", "owner", "admin"]


@pytest.fixture(scope="module")
def world(db_engine):
    return World(db_engine)


@pytest.fixture
async def api(db_engine):
    async for client in http_client(db_engine):
        yield client


@pytest.fixture
def share(tmp_path, monkeypatch):
    # Imported here: the module builds its services on import, which router_support prepares for
    from app.services import task_creation

    monkeypatch.setattr(task_creation._filesystem, "base_path", tmp_path)
    monkeypatch.setattr(task_creation._thumbnails, "base_path", tmp_path)
    return tmp_path


def new_file(share) -> str:
    name = f"{uuid.uuid4().hex}.png"
    Image.new("RGB", (64, 48), (1, 2, 3)).save(share / name)
    return name


def mock_images(count: int) -> list[dict]:
    return [{"filename": f"f{i}.JPG"} for i in range(count)]


PROJECT_ENDPOINTS = [
    ("GET", "/tasks", None, "viewer"),
    ("POST", "/tasks", {"name": "t"}, "maintainer"),
    ("POST", "/tasks/preview", {"name": "t", "images": mock_images(1)}, "maintainer"),
    ("POST", "/tasks/create-with-images", {"name": "t", "images": mock_images(1)}, "maintainer"),
    ("POST", "/tasks/create-with-file-paths", {"name": "t", "file_paths": ["a.png"]}, "maintainer"),
]
TASK_ENDPOINTS = [
    ("GET", "", None, "viewer"),
    ("PATCH", "", {}, "maintainer"),
    ("POST", "/assign", {}, "maintainer"),
]


def allowed(role: str, required: str) -> bool:
    order = ["outsider", "viewer", "annotator", "maintainer", "owner", "admin"]
    return order.index(role) >= order.index(required)


def refusal(role: str, required: str, outsider_message: str) -> dict | None:
    if allowed(role, required):
        return None
    if role == "outsider":
        return error(403, outsider_message)
    return error(403, f"This action requires at least '{required}' role")


@pytest.mark.parametrize("role", ROLES)
@pytest.mark.parametrize("method,suffix,body,required", PROJECT_ENDPOINTS)
async def test_project_task_permissions(api, world, share, method, suffix, body, required, role):
    Image.new("RGB", (8, 8)).save(share / "a.png")
    team = world.team()
    response = await api.request(
        method,
        f"/api/v1/projects/{team['project']['id']}{suffix}",
        json=body,
        headers=team[role]["headers"],
    )
    refused = refusal(role, required, "You don't have access to this project")
    if refused:
        assert response.json() == refused
    else:
        assert response.status_code == 200, response.text


@pytest.mark.parametrize("role", ROLES)
@pytest.mark.parametrize("method,suffix,body,required", TASK_ENDPOINTS)
async def test_task_permissions(api, world, method, suffix, body, required, role):
    team = world.team()
    task = world.task(team["project"])
    response = await api.request(
        method, f"/api/v1/tasks/{task['id']}{suffix}", json=body, headers=team[role]["headers"]
    )
    refused = refusal(role, required, "You don't have access to this task")
    if refused:
        assert response.json() == refused
    else:
        assert response.status_code == 200, response.text


async def test_members_limited_to_other_tasks(api, world):
    team = world.team()
    task = world.task(team["project"])
    limited = world.user()
    world.member(team["project"], limited, "maintainer", allowed_task_ids=[task["id"] + 1000])

    response = await api.get(f"/api/v1/tasks/{task['id']}", headers=limited["headers"])

    assert response.json() == error(403, "You don't have access to this specific task")


async def test_unknown_task(api, world):
    headers = world.user("admin")["headers"]
    requests = [("GET", ""), ("PATCH", ""), ("DELETE", "")]
    requests += [("POST", "/archive"), ("POST", "/unarchive"), ("POST", "/assign")]
    for method, suffix in requests:
        response = await api.request(
            method, f"/api/v1/tasks/999999{suffix}", json={}, headers=headers
        )
        assert response.json() == error(404, "Task not found"), (method, suffix)


async def test_list_tasks(api, world):
    team = world.team()
    project = team["project"]
    who = team["annotator"]
    plain = world.task(project, name="plain")
    mine = world.task(project, name="mine", assignee_id=who["id"], status="completed")
    archived = world.task(project, name="old", is_archived=True)
    url = f"/api/v1/projects/{project['id']}/tasks"
    headers = team["viewer"]["headers"]

    body = (await api.get(url, headers=headers)).json()

    assert body["message"] == "Found 2 task(s)"
    listed = {t["id"]: t for t in body["data"]}
    assert set(listed) == {plain["id"], mine["id"]}
    assert set(listed[plain["id"]]) == TASK_FIELDS
    assert listed[plain["id"]]["assignee"] is None
    assert listed[mine["id"]]["assignee"] == {
        "id": str(who["id"]),
        "email": who["email"],
        "username": who["username"],
        "full_name": who["full_name"],
    }
    done = await api.get(url, params={"task_status": "completed"}, headers=headers)
    assert [t["id"] for t in done.json()["data"]] == [mine["id"]]
    every = await api.get(url, params={"include_archived": True}, headers=headers)
    assert archived["id"] in [t["id"] for t in every.json()["data"]]


async def test_create_get_update_assign(api, world):
    team = world.team()
    project_id = team["project"]["id"]
    headers = team["maintainer"]["headers"]

    created = (
        await api.post(
            f"/api/v1/projects/{project_id}/tasks",
            json={"name": "New", "split": "val"},
            headers=headers,
        )
    ).json()
    assert (created["message"], created["status_code"]) == ("Task created successfully", 201)
    task = created["data"]
    assert (task["name"], task["split"], task["status"]) == ("New", "val", "pending")
    assert world.count(project_activity, project_activity.c.project_id == project_id) == 0
    url = f"/api/v1/tasks/{task['id']}"

    world.job(task)
    detail = (await api.get(url, headers=headers)).json()
    assert detail["message"] == "Task retrieved successfully"
    assert set(detail["data"]) == TASK_FIELDS | {"job_count"}
    assert detail["data"]["job_count"] == 1

    same = (await api.patch(url, json={}, headers=headers)).json()
    # The job that was added since counts as a change of its task
    task["updated_at"] = detail["data"]["updated_at"]
    assert (same["message"], same["data"]) == ("No changes", task)
    changed = (await api.patch(url, json={"status": "review"}, headers=headers)).json()
    assert changed["message"] == "Task updated successfully"
    assert changed["data"]["status"] == "review"

    who = str(team["annotator"]["id"])
    assigned = (await api.post(f"{url}/assign", json={"assignee_id": who}, headers=headers)).json()
    assert assigned["message"] == "Task assigned successfully"
    assert (assigned["data"]["assignee_id"], assigned["data"]["assignee"]) == (who, None)
    cleared = (await api.post(f"{url}/assign", json={}, headers=headers)).json()
    assert cleared["message"] == "Task unassigned successfully"
    assert cleared["data"]["assignee_id"] is None


async def test_archive_unarchive_delete(api, world):
    admin = world.user("admin")
    task = world.task(world.project(admin))
    url = f"/api/v1/tasks/{task['id']}"
    headers = admin["headers"]

    early = await api.delete(url, headers=headers)
    assert early.json() == error(400, "Task must be archived before deletion")
    archived = (await api.post(f"{url}/archive", headers=headers)).json()
    assert (archived["message"], archived["data"]["is_archived"]) == (
        "Task archived successfully",
        True,
    )
    back = (await api.post(f"{url}/unarchive", headers=headers)).json()
    assert (back["message"], back["data"]["is_archived"]) == ("Task unarchived successfully", False)
    await api.post(f"{url}/archive", headers=headers)
    gone = (await api.delete(url, headers=headers)).json()
    assert (gone["data"], gone["message"]) == ({"deleted": True}, "Task deleted successfully")
    assert world.row(tasks, task["id"]) is None


async def test_preview(api, world):
    team = world.team()
    response = await api.post(
        f"/api/v1/projects/{team['project']['id']}/tasks/preview",
        json={"name": "p", "chunk_size": 2, "images": mock_images(5)},
        headers=team["owner"]["headers"],
    )
    body = response.json()
    assert body["message"] == "3 job(s) will be created"
    assert body["data"] == {
        "task_name": "p",
        "total_images": 5,
        "chunk_size": 2,
        "distribution_order": "sequential",
        "jobs": [
            {"sequence_number": 0, "image_count": 2},
            {"sequence_number": 1, "image_count": 2},
            {"sequence_number": 2, "image_count": 1},
        ],
    }


async def test_create_with_images(api, world):
    team = world.team()
    project = team["project"]
    who = str(team["annotator"]["id"])
    payload = {
        "name": "bulk",
        "description": "d",
        "assignee_id": who,
        "chunk_size": 2,
        "images": mock_images(2) + [{"filename": "last.png", "checksum_sha256": "c" * 64}],
    }

    response = await api.post(
        f"/api/v1/projects/{project['id']}/tasks/create-with-images",
        json=payload,
        headers=team["maintainer"]["headers"],
    )

    body = response.json()
    assert (body["message"], body["status_code"]) == (
        "Task created with 2 job(s) and 3 image(s)",
        201,
    )
    data = body["data"]
    task_id = data["task"]["id"]
    assert (data["task"]["total_images"], data["task"]["assignee_id"]) == (3, who)
    assert (data["total_images"], data["duplicate_count"], data["duplicate_filenames"]) == (
        3,
        0,
        [],
    )
    assert [(j["sequence_number"], j["total_images"], j["assignee_id"]) for j in data["jobs"]] == [
        (0, 2, who),
        (1, 1, who),
    ]
    first, second = [j["id"] for j in data["jobs"]]
    rows = sorted(world.rows(images, images.c.job_id == second), key=lambda r: r["sequence_number"])
    assert [(r["filename"], r["checksum_sha256"]) for r in rows] == [("last.png", "c" * 64)]
    row = min(world.rows(images, images.c.job_id == first), key=lambda r: r["sequence_number"])
    key = f"{project['slug']}/tasks/{task_id}/jobs/{first}/f0.JPG"
    assert (row["s3_key"], row["s3_bucket"], row["mime_type"]) == (key, "annotate-anu", "image/jpg")
    assert (row["width"], row["height"]) == (1920, 1080)
    plain = f"{project['slug']}/{task_id}/{first}/f0.JPG"
    assert row["checksum_sha256"] == hashlib.sha256(plain.encode()).hexdigest()


async def test_create_with_images_in_random_order_keeps_every_image(api, world):
    team = world.team()
    response = await api.post(
        f"/api/v1/projects/{team['project']['id']}/tasks/create-with-images",
        json={
            "name": "r",
            "chunk_size": 4,
            "distribution_order": "random",
            "images": mock_images(9),
        },
        headers=team["owner"]["headers"],
    )
    job_ids = [j["id"] for j in response.json()["data"]["jobs"]]
    rows = world.rows(images, images.c.job_id.in_(job_ids))
    assert sorted(r["filename"] for r in rows) == [f"f{i}.JPG" for i in range(9)]


async def test_create_with_file_paths(api, world, share):
    team = world.team()
    project = team["project"]
    known, fresh = new_file(share), new_file(share)
    registered = world.insert(
        shared_images, file_path=known, filename=known, width=None, height=None
    )
    url = f"/api/v1/projects/{project['id']}/tasks/create-with-file-paths"

    response = await api.post(
        url,
        json={"name": "files", "chunk_size": 1, "file_paths": [known, fresh, "gone.png", "../up"]},
        headers=team["maintainer"]["headers"],
    )

    body = response.json()
    assert (body["message"], body["status_code"]) == (
        "Task created with 2 job(s) and 2 image(s)",
        201,
    )
    data = body["data"]
    assert (data["total_images"], data["duplicate_count"]) == (2, 2)
    assert data["duplicate_filenames"] == ["gone.png", "../up"]
    new_row = world.rows(shared_images, shared_images.c.file_path == fresh)[0]
    assert (new_row["width"], new_row["height"], new_row["mime_type"]) == (64, 48, "image/png")
    assert new_row["registered_by"] == team["maintainer"]["id"]
    pool = world.rows(project_images, project_images.c.project_id == project["id"])
    assert {p["shared_image_id"] for p in pool} == {registered["id"], new_row["id"]}
    frames = [world.rows(images, images.c.job_id == j["id"])[0] for j in data["jobs"]]
    assert [(f["s3_key"], f["s3_bucket"], f["width"], f["height"]) for f in frames] == [
        (known, "file-share", 1920, 1080),
        (fresh, "file-share", 64, 48),
    ]
    assert [f["shared_image_id"] for f in frames] == [registered["id"], new_row["id"]]


async def test_create_with_file_paths_keeps_the_order_across_jobs(api, world, share):
    team = world.team()
    project_id = team["project"]["id"]
    names = [new_file(share) for _ in range(7)]
    paths = [*names, names[0]]
    response = await api.post(
        f"/api/v1/projects/{project_id}/tasks/create-with-file-paths",
        json={"name": "order", "chunk_size": 3, "file_paths": paths},
        headers=team["maintainer"]["headers"],
    )
    jobs_made = response.json()["data"]["jobs"]
    assert [(j["sequence_number"], j["total_images"]) for j in jobs_made] == [
        (0, 3),
        (1, 3),
        (2, 2),
    ]
    stored = [
        row["s3_key"]
        for job in jobs_made
        for row in sorted(
            world.rows(images, images.c.job_id == job["id"]), key=lambda r: r["sequence_number"]
        )
    ]
    assert stored == paths
    # The file named twice is two images of the task, but one of the project
    assert world.count(project_images, project_images.c.project_id == project_id) == 7


async def test_create_with_no_usable_file_path(api, world, share):
    team = world.team()
    project_id = team["project"]["id"]
    response = await api.post(
        f"/api/v1/projects/{project_id}/tasks/create-with-file-paths",
        json={"name": "none", "file_paths": ["gone.png"]},
        headers=team["owner"]["headers"],
    )
    assert response.json() == error(400, "No valid images found in the provided file paths")
    assert world.count(tasks, tasks.c.project_id == project_id) == 0


@pytest.mark.parametrize("path", ["create-with-images", "create-with-file-paths"])
async def test_creating_a_task_with_images_keeps_its_split(api, world, share, path):
    team = world.team()
    body = {"name": "s", "split": "val"}
    if path == "create-with-images":
        body["images"] = mock_images(1)
    else:
        body["file_paths"] = [new_file(share)]

    response = await api.post(
        f"/api/v1/projects/{team['project']['id']}/tasks/{path}",
        json=body,
        headers=team["owner"]["headers"],
    )

    task = response.json()["data"]["task"]
    assert task["split"] == "val"
    assert world.row(tasks, task["id"])["split"] == "val"


async def test_an_assignee_who_does_not_exist_is_refused_everywhere(api, world):
    team = world.team()
    project_url = f"/api/v1/projects/{team['project']['id']}/tasks"
    task = world.task(team["project"])
    unknown = str(uuid.uuid4())
    before = world.count(tasks)

    for method, url, body in [
        ("POST", project_url, {"name": "t"}),
        ("POST", f"{project_url}/create-with-images", {"name": "t", "images": mock_images(1)}),
        ("POST", f"{project_url}/create-with-file-paths", {"name": "t", "file_paths": ["a.png"]}),
        ("PATCH", f"/api/v1/tasks/{task['id']}", {}),
        ("POST", f"/api/v1/tasks/{task['id']}/assign", {}),
    ]:
        response = await api.request(
            method, url, json=body | {"assignee_id": unknown}, headers=team["owner"]["headers"]
        )
        assert (response.status_code, response.json()) == (400, error(400, "User not found")), url
    assert world.count(tasks) == before
    assert world.row(tasks, task["id"])["assignee_id"] is None


@pytest.mark.parametrize("assignee_id", ["someone", "", 7, ["x"]])
async def test_assign_refuses_something_that_is_not_a_user_id(api, world, assignee_id):
    team = world.team()
    task = world.task(team["project"])
    response = await api.post(
        f"/api/v1/tasks/{task['id']}/assign",
        json={"assignee_id": assignee_id},
        headers=team["owner"]["headers"],
    )
    assert (response.status_code, response.json()) == (
        422,
        error(422, "assignee_id: must be a user id or null"),
    )


@pytest.mark.parametrize("field", ["name", "status"])
async def test_clearing_a_required_task_field_is_a_client_error(api, world, field):
    team = world.team()
    task = world.task(team["project"])
    response = await api.patch(
        f"/api/v1/tasks/{task['id']}", json={field: None}, headers=team["owner"]["headers"]
    )
    assert (response.status_code, response.json()) == (422, error(422, f"{field}: cannot be null"))


async def test_task_list_leaves_out_what_a_restricted_member_may_not_open(api, world):
    team = world.team()
    allowed, other = world.task(team["project"]), world.task(team["project"])
    url = f"/api/v1/projects/{team['project']['id']}/tasks"
    limited, unlimited = world.user(), world.user()
    world.member(team["project"], limited, "annotator", allowed_task_ids=[allowed["id"]])
    world.member(team["project"], unlimited, "annotator", allowed_task_ids=[])

    async def listed(user):
        response = await api.get(url, headers=user["headers"])
        assert response.status_code == 200, response.text
        return {t["id"] for t in response.json()["data"]}

    assert await listed(limited) == {allowed["id"]}
    for user in (unlimited, team["annotator"], team["owner"], team["admin"]):
        assert await listed(user) == {allowed["id"], other["id"]}


@pytest.mark.parametrize("path", ["preview", "create-with-images"])
@pytest.mark.parametrize(
    "filename", ["../../../../etc/x.png", "a/../../x.png", "..", "/etc/x.png", "a\\b.png"]
)
async def test_image_filenames_cannot_point_elsewhere(api, world, path, filename):
    team = world.team()
    response = await api.post(
        f"/api/v1/projects/{team['project']['id']}/tasks/{path}",
        json={"name": "t", "images": [{"filename": "ok.png"}, {"filename": filename}]},
        headers=team["owner"]["headers"],
    )

    assert response.status_code == 400
    assert response.json()["message"].startswith(f"Invalid filename '{filename}'")
    assert world.count(tasks, tasks.c.project_id == team["project"]["id"]) == 0


async def test_image_filenames_may_carry_relative_subfolders(api, world):
    team = world.team()
    names = ["sub/dir/a.jpg", "a..b.jpg", "./b.jpg"]
    response = await api.post(
        f"/api/v1/projects/{team['project']['id']}/tasks/create-with-images",
        json={"name": "t", "images": [{"filename": name} for name in names]},
        headers=team["owner"]["headers"],
    )

    assert response.json()["status_code"] == 201, response.text
    job_id = response.json()["data"]["jobs"][0]["id"]
    stored = world.rows(images, images.c.job_id == job_id)
    assert sorted(i["filename"] for i in stored) == sorted(names)
    assert all(i["s3_key"].endswith(f"/jobs/{job_id}/{i['filename']}") for i in stored)


async def test_a_task_shows_the_progress_of_its_jobs(api, world):
    team = world.team()
    headers = team["maintainer"]["headers"]
    project_id = team["project"]["id"]
    task = world.task(team["project"])

    async def seen() -> dict:
        listed = (await api.get(f"/api/v1/projects/{project_id}/tasks", headers=headers)).json()
        single = (await api.get(f"/api/v1/tasks/{task['id']}", headers=headers)).json()["data"]
        found = next(row for row in listed["data"] if row["id"] == task["id"])
        fields = ("status", "total_images", "annotated_images")
        assert [found[field] for field in fields] == [single[field] for field in fields]
        return found

    assert (await seen())["status"] == "pending"
    people = [team["annotator"], team["maintainer"]]
    first, second, third = (
        world.job(
            task,
            sequence_number=n,
            status="assigned",
            assignee_id=person["id"],
            total_images=10,
            annotated_images=done,
        )
        for n, (person, done) in enumerate([(people[0], 4), (people[0], 0), (people[1], 3)])
    )
    found = await seen()
    assert (found["status"], found["annotated_images"], found["total_images"]) == ("pending", 7, 30)
    assert {person["id"] for person in found["job_assignees"]} == {str(p["id"]) for p in people}
    assert len(found["job_assignees"]) == 2 and found["assignee"] is None

    async def act(job: dict, *actions) -> str:
        for action, body in actions:
            answer = await api.post(
                f"/api/v1/jobs/{job['id']}/{action}", json=body, headers=headers
            )
            assert answer.status_code == 200, answer.text
        return (await seen())["status"]

    start, complete = ("start", {}), ("complete", {})
    approve = ("approve", {"is_approved": True})
    refuse = ("approve", {"is_approved": False, "rejection_reason": "labels"})
    assert await act(first, start) == "in_progress"
    assert await act(first, complete) == "in_progress"
    assert await act(second, start, complete) == "in_progress"
    assert await act(third, start, complete) == "completed"
    assert await act(first, refuse) == "in_progress"
    world.execute(jobs.update().where(jobs.c.id == first["id"]).values(status="completed"))
    assert await act(first, approve) == "completed"
    await act(second, approve)
    assert await act(third, approve) == "approved"

    url = f"/api/v1/projects/{project_id}/tasks"
    for wanted, expected in (("approved", [task["id"]]), ("pending", [])):
        rows = (await api.get(url, params={"task_status": wanted}, headers=headers)).json()["data"]
        assert [row["id"] for row in rows] == expected

    # Set by hand, it stays as it was set
    kept = await api.patch(
        f"/api/v1/tasks/{task['id']}", json={"status": "review"}, headers=headers
    )
    assert kept.json()["data"]["status"] == (await seen())["status"] == "review"


async def test_several_jobs_can_be_added_to_a_task(api, world):
    owner = world.user()
    task = world.task(world.project(owner))
    response = await api.post(
        f"/api/v1/tasks/{task['id']}/jobs/bulk?count=3", headers=owner["headers"]
    )
    assert [job["sequence_number"] for job in response.json()["data"]] == [0, 1, 2]
    assert len({job["id"] for job in response.json()["data"]}) == 3
