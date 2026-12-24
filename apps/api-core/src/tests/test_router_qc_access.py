"""Who may do what with a QC session: project roles, the session's creator, and memberships limited to tasks or jobs."""

import uuid

import pytest

from app.models.annotation import segmentations
from app.models.image import images
from app.models.job import jobs
from app.models.project import project_members
from app.models.qc import qc_consolidated, qc_sessions, qc_verdicts
from app.models.storage import storage_connections
from app.services.storage_s3 import S3Service, encrypt_secret
from tests.router_support import World, error, http_client

MISSING_SESSION = error(404, "QC session not found")
MISSING_PROJECT = error(404, "Project not found")
MISSING_JOB = error(404, "Job not found in this project")
RANK = {"viewer": 1, "annotator": 2, "maintainer": 3}
ENDPOINTS = [
    ("GET", "", "viewer"),
    ("GET", "/queue", "viewer"),
    ("GET", "/roi-tiles", "viewer"),
    ("GET", "/queue?item_key=x", "viewer"),
    ("GET", "/roi-tiles?item_key=x&item_key=y", "viewer"),
    ("GET", "/refine-queue", "viewer"),
    ("GET", "/manifest", "viewer"),
    ("GET", "/items?verdict=bad", "viewer"),
    ("GET", "/items?verdict=bad&verdict=refine&tag=x", "viewer"),
    ("GET", "/manifest/file", "maintainer"),
    ("POST", "/verdict", "annotator"),
    ("POST", "/verdicts/bulk", "annotator"),
    ("POST", "/undo", "annotator"),
    ("POST", "/sync", "maintainer"),
    ("POST", "/publish", "maintainer"),
    ("DELETE", "", "maintainer"),
]


def too_low(role: str) -> dict:
    return error(403, f"This action requires at least '{role}' role")


@pytest.fixture(scope="module")
def world(db_engine):
    return World(db_engine)


@pytest.fixture
async def api(db_engine):
    async for client in http_client(db_engine):
        yield client


@pytest.fixture(autouse=True)
def bucket(monkeypatch):
    """Stands in for S3 so that publishing never touches the network."""
    monkeypatch.setattr(S3Service, "put_json", lambda self, key, payload: key)


def setup(world, **session) -> dict:
    """A team, a job in review with one polygon, a QC session on it and a bucket the whole project may use."""
    data = world.team()
    task = world.task(data["project"])
    data["task"] = task
    data["job"] = world.job(task, status="review")
    data["image"] = world.image(data["job"], sequence_number=0)
    data["polygon"] = world.polygon(data["image"], world.label(data["project"]))
    values = {"project_id": data["project"]["id"], "name": "s", "job_id": data["job"]["id"]}
    data["session"] = world.insert(qc_sessions, **(values | session))
    data["connection"] = world.insert(
        storage_connections,
        name=uuid.uuid4().hex,
        bucket="b",
        access_key="ak",
        secret_key=encrypt_secret("sk"),
        created_by=data["owner"]["id"],
        project_id=data["project"]["id"],
    )
    return data


async def call(api, data, user, method, suffix):
    item = str(data["image"]["id"])
    body = {
        "/verdict": {"item_key": item, "verdict": "good", "image_id": item},
        "/verdicts/bulk": {"items": [{"item_key": item, "verdict": "good"}]},
        "/undo": {"item_key": item},
        "/sync": {},
        "/publish": {"connection_id": str(data["connection"]["id"])},
    }.get(suffix)
    return await api.request(
        method,
        f"/api/v1/qc/sessions/{data['session']['id']}{suffix}",
        json=body,
        headers=user["headers"],
    )


def answer(response) -> tuple:
    return response.status_code, response.json()


async def session_ids(api, user, **params) -> set[str]:
    response = await api.get("/api/v1/qc/sessions", params=params, headers=user["headers"])
    assert response.status_code == 200, response.text
    return {s["id"] for s in response.json()["data"]}


@pytest.mark.parametrize("method,suffix,needs", ENDPOINTS)
async def test_each_endpoint_needs_its_project_role(api, world, method, suffix, needs):
    data = setup(world)

    assert answer(await call(api, data, data["outsider"], method, suffix)) == (
        404,
        MISSING_SESSION,
    )
    for role in ("viewer", "annotator", "maintainer"):
        if RANK[role] < RANK[needs]:
            refused = await call(api, data, data[role], method, suffix)
            assert answer(refused) == (403, too_low(needs)), role
    assert world.count(qc_sessions, qc_sessions.c.id == data["session"]["id"]) == 1

    allowed = await call(api, data, data[needs], method, suffix)
    assert allowed.status_code == 200, allowed.text


@pytest.mark.parametrize("who", ["owner", "admin"])
@pytest.mark.parametrize("method,suffix,needs", ENDPOINTS)
async def test_the_owner_and_an_admin_may_do_everything(api, world, who, method, suffix, needs):
    data = setup(world)
    response = await call(api, data, data[who], method, suffix)
    assert response.status_code == 200, response.text


@pytest.mark.parametrize("method,suffix", [("POST", "/sync"), ("POST", "/publish"), ("DELETE", "")])
async def test_a_creator_manages_their_session_while_they_are_an_annotator(
    api, world, method, suffix
):
    data = setup(world)
    creator = data["annotator"]
    world.execute(
        qc_sessions.update()
        .where(qc_sessions.c.id == data["session"]["id"])
        .values(created_by=creator["id"])
    )
    membership = project_members.c.user_id == creator["id"]

    world.execute(project_members.update().where(membership).values(role="viewer"))
    demoted = await call(api, data, creator, method, suffix)
    world.execute(project_members.delete().where(membership))
    removed = await call(api, data, creator, method, suffix)
    world.member(data["project"], creator, "annotator")
    restored = await call(api, data, creator, method, suffix)

    assert answer(demoted) == (403, too_low("annotator"))
    assert answer(removed) == (404, MISSING_SESSION)
    assert restored.status_code == 200, restored.text


# ---------------------------------------------------------------------------
# Listing
# ---------------------------------------------------------------------------
async def test_the_list_holds_only_the_callers_projects(api, world):
    mine, other = setup(world), setup(world)
    mine_id, other_id = str(mine["session"]["id"]), str(other["session"]["id"])

    for who in ("owner", "maintainer", "annotator", "viewer"):
        listed = await session_ids(api, mine[who])
        assert mine_id in listed and other_id not in listed, who
    assert await session_ids(api, mine["outsider"]) == set()
    assert {mine_id, other_id} <= await session_ids(api, mine["admin"])
    project_id = mine["project"]["id"]
    assert await session_ids(api, mine["viewer"], project_id=project_id) == {mine_id}
    # Somebody else's project answers like one that does not exist
    assert await session_ids(api, other["viewer"], project_id=project_id) == set()
    assert await session_ids(api, other["viewer"], project_id=999999) == set()


async def test_a_membership_with_an_unknown_role_reads_nothing(api, world):
    data = setup(world)
    stranger = world.user()
    world.member(data["project"], stranger, "boss")

    assert await session_ids(api, stranger) == set()
    assert answer(await call(api, data, stranger, "GET", "")) == (403, too_low("viewer"))


# ---------------------------------------------------------------------------
# Memberships limited to tasks or jobs
# ---------------------------------------------------------------------------
def restrictions(data) -> list[tuple[dict, bool]]:
    """Membership restrictions, and whether the session's job stays open under each."""
    task, job = data["task"]["id"], data["job"]["id"]
    return [
        ({"allowed_task_ids": [task]}, True),
        ({"allowed_job_ids": [job]}, True),
        ({"allowed_task_ids": [task], "allowed_job_ids": [job]}, True),
        ({"allowed_task_ids": [], "allowed_job_ids": []}, True),
        ({"allowed_task_ids": [task + 1000]}, False),
        ({"allowed_job_ids": [job + 1000]}, False),
        ({"allowed_task_ids": [task + 1000], "allowed_job_ids": [job]}, False),
        ({"allowed_task_ids": [task], "allowed_job_ids": [job + 1000]}, False),
    ]


async def test_a_restricted_member_reaches_only_sessions_on_their_jobs(api, world):
    data = setup(world)
    for limits, opens in restrictions(data):
        member = world.user()
        world.member(data["project"], member, "maintainer", **limits)

        listed = await session_ids(api, member)
        read = await call(api, data, member, "GET", "/queue")

        assert listed == ({str(data["session"]["id"])} if opens else set()), limits
        assert read.status_code == (200 if opens else 404), limits
        if not opens:
            assert read.json() == MISSING_SESSION
            for method, suffix, _ in ENDPOINTS:
                refused = await call(api, data, member, method, suffix)
                assert answer(refused) == (404, MISSING_SESSION), (limits, suffix)


async def test_a_project_wide_session_is_closed_to_restricted_members(api, world):
    data = setup(world, job_id=None)
    limited = world.user()
    world.member(data["project"], limited, "maintainer", allowed_task_ids=[data["task"]["id"]])

    assert await session_ids(api, limited) == set()
    assert answer(await call(api, data, limited, "GET", "/queue")) == (404, MISSING_SESSION)
    assert (await call(api, data, data["viewer"], "GET", "/queue")).status_code == 200


# ---------------------------------------------------------------------------
# Creating
# ---------------------------------------------------------------------------
async def create(api, user, project_id, **body):
    return await api.post(
        "/api/v1/qc/sessions",
        json={"project_id": project_id, "name": "new"} | body,
        headers=user["headers"],
    )


async def test_creating_a_session_needs_an_annotator_of_the_project(api, world):
    data = setup(world)
    project_id = data["project"]["id"]
    before = world.count(qc_sessions)

    assert answer(await create(api, data["outsider"], project_id)) == (404, MISSING_PROJECT)
    assert answer(await create(api, data["outsider"], 999999)) == (404, MISSING_PROJECT)
    assert answer(await create(api, data["admin"], 999999)) == (404, MISSING_PROJECT)
    assert answer(await create(api, data["viewer"], project_id)) == (403, too_low("annotator"))
    assert world.count(qc_sessions) == before
    created = await create(api, data["annotator"], project_id, job_id=data["job"]["id"])
    assert created.status_code == 201, created.text


async def test_a_session_cannot_be_built_on_another_projects_job(api, world):
    mine, theirs = setup(world), setup(world)
    project_id = mine["project"]["id"]
    before = world.count(qc_sessions)

    for user in (mine["owner"], mine["admin"]):
        for job_id in (theirs["job"]["id"], 999999):
            response = await create(api, user, project_id, job_id=job_id)
            assert answer(response) == (404, MISSING_JOB)
    assert world.count(qc_sessions) == before


async def test_an_existing_session_on_another_projects_job_serves_nothing(api, world):
    mine, theirs = setup(world), setup(world)
    crossed = world.insert(
        qc_sessions, project_id=mine["project"]["id"], name="x", job_id=theirs["job"]["id"]
    )
    url = f"/api/v1/qc/sessions/{crossed['id']}"
    headers = mine["owner"]["headers"]

    one = (await api.get(url, headers=headers)).json()["data"]
    queue = (await api.get(f"{url}/queue", headers=headers)).json()["data"]
    tiles = (await api.get(f"{url}/roi-tiles", headers=headers)).json()["data"]

    assert one["total_items"] == 0
    assert (queue["items"], tiles["tiles"], tiles["classes"]) == ([], [], [])


async def test_a_restricted_annotator_creates_sessions_only_on_their_jobs(api, world):
    data = setup(world)
    other_job = world.job(data["task"], sequence_number=1)
    limited = world.user()
    world.member(data["project"], limited, "annotator", allowed_job_ids=[data["job"]["id"]])
    project_id = data["project"]["id"]

    wide = await create(api, limited, project_id)
    outside = await create(api, limited, project_id, job_id=other_job["id"])
    inside = await create(api, limited, project_id, job_id=data["job"]["id"])

    assert wide.status_code == 403
    assert "job_id" in wide.json()["message"]
    assert answer(outside) == (404, MISSING_JOB)
    assert inside.status_code == 201, inside.text


# ---------------------------------------------------------------------------
# Moving the job from sync
# ---------------------------------------------------------------------------
@pytest.mark.parametrize(
    "current,target,annotator_may",
    [
        ("pending", "in_progress", True),
        ("assigned", "in_progress", True),
        ("in_progress", "completed", True),
        ("review", "approved", False),
        ("review", "rejected", False),
        ("completed", "review", False),
        ("rejected", "in_progress", False),
        ("completed", "in_progress", False),
        ("assigned", "pending", False),
    ],
)
async def test_sync_moves_a_job_only_as_far_as_the_jobs_router_would_let_the_caller(
    api, world, current, target, annotator_may
):
    data = setup(world)
    creator = data["annotator"]
    world.execute(
        qc_sessions.update()
        .where(qc_sessions.c.id == data["session"]["id"])
        .values(created_by=creator["id"])
    )
    world.execute(jobs.update().where(jobs.c.id == data["job"]["id"]).values(status=current))
    judged = await call(api, data, creator, "POST", "/verdict")
    assert judged.status_code == 200, judged.text
    url = f"/api/v1/qc/sessions/{data['session']['id']}/sync"

    response = await api.post(url, json={"job_status": target}, headers=creator["headers"])

    if annotator_may:
        assert response.status_code == 200, response.text
        assert world.row(jobs, data["job"]["id"])["status"] == target
        assert world.row(images, data["image"]["id"])["qc_verdict"] == "good"
    else:
        assert answer(response) == (403, too_low("maintainer"))
        assert world.row(jobs, data["job"]["id"])["status"] == current
        assert world.row(images, data["image"]["id"])["qc_verdict"] is None
        by_maintainer = await api.post(
            url, json={"job_status": target}, headers=data["maintainer"]["headers"]
        )
        assert by_maintainer.status_code == 200, by_maintainer.text


async def test_sync_with_the_jobs_present_status_is_no_status_change(api, world):
    data = setup(world)
    creator = data["annotator"]
    world.execute(
        qc_sessions.update()
        .where(qc_sessions.c.id == data["session"]["id"])
        .values(created_by=creator["id"])
    )
    response = await api.post(
        f"/api/v1/qc/sessions/{data['session']['id']}/sync",
        json={"job_status": "review"},
        headers=creator["headers"],
    )
    assert response.status_code == 200, response.text
    assert world.count(qc_verdicts, qc_verdicts.c.session_id == data["session"]["id"]) == 0


# ---------------------------------------------------------------------------
# What a verdict may name
# ---------------------------------------------------------------------------
async def test_a_verdict_cannot_name_an_image_outside_the_session(api, world):
    data, theirs = setup(world), setup(world)
    url = f"/api/v1/qc/sessions/{data['session']['id']}"
    headers = data["annotator"]["headers"]
    own = str(data["image"]["id"])
    other_job = world.job(data["task"], sequence_number=1)
    elsewhere = world.image(other_job, sequence_number=0)  # same project, other job

    for image_id in (str(theirs["image"]["id"]), str(elsewhere["id"]), str(uuid.uuid4())):
        refused = error(400, f"Image {image_id} is not part of this QC session")
        one = await api.post(
            f"{url}/verdict",
            json={"item_key": image_id, "verdict": "bad", "image_id": image_id},
            headers=headers,
        )
        many = await api.post(
            f"{url}/verdicts/bulk",
            json={
                "items": [
                    {"item_key": own, "verdict": "good", "image_id": own},
                    {"item_key": image_id, "verdict": "bad", "image_id": image_id},
                ]
            },
            headers=headers,
        )
        assert answer(one) == (400, refused)
        assert answer(many) == (400, refused)
    assert world.count(qc_verdicts, qc_verdicts.c.session_id == data["session"]["id"]) == 0


async def test_a_corrected_label_must_belong_to_the_project(api, world):
    data, theirs = setup(world, mode="roi"), setup(world)
    foreign = str(theirs["polygon"]["label_id"])
    item = str(data["polygon"]["id"])

    for label_id in (foreign, str(uuid.uuid4())):
        response = await api.post(
            f"/api/v1/qc/sessions/{data['session']['id']}/verdict",
            json={"item_key": item, "verdict": "bad", "corrected_label_id": label_id},
            headers=data["annotator"]["headers"],
        )
        assert answer(response) == (
            400,
            error(400, f"Label {label_id} does not belong to this project"),
        )


async def test_sync_leaves_rows_outside_the_session_alone(api, world):
    """Verdicts naming another project's rows may already be stored, so applying them checks again."""
    data, theirs = setup(world), setup(world)
    url = f"/api/v1/qc/sessions/{data['session']['id']}"
    stored = {
        "session_id": data["session"]["id"],
        "n_votes": 1,
        "agreement": 1.0,
        "consensus": True,
        "settled": True,
        "votes": {},
        "verdict": "refine",
    }
    world.insert(qc_consolidated, item_key="a", image_id=theirs["image"]["id"], **stored)
    roi = world.insert(
        qc_sessions,
        project_id=data["project"]["id"],
        name="roi",
        mode="roi",
        job_id=data["job"]["id"],
    )
    world.insert(
        qc_consolidated,
        item_key=str(theirs["polygon"]["id"]),
        **(stored | {"session_id": roi["id"]}),
    )
    headers = data["owner"]["headers"]

    images_synced = await api.post(f"{url}/sync", json={}, headers=headers)
    shapes_synced = await api.post(
        f"/api/v1/qc/sessions/{roi['id']}/sync", json={}, headers=headers
    )
    refine = await api.get(f"{url}/refine-queue", headers=headers)

    assert images_synced.json()["data"]["applied"]["tagged"] == 0
    assert shapes_synced.json()["data"]["applied"]["tagged"] == 0
    assert world.row(images, theirs["image"]["id"])["qc_verdict"] is None
    assert world.row(segmentations, theirs["polygon"]["id"])["qc_verdict"] is None
    (item,) = refine.json()["data"]["items"]
    assert (item["filename"], item["s3_key"], item["job_id"]) == (None, None, None)
