"""Lists that are paged or cut off must order rows with equal sort keys by id, so that pages cannot skip or repeat."""

import uuid
from datetime import datetime, timezone

import pytest

from app.models.activity import project_activity
from app.models.qc import qc_sessions
from tests.router_support import World, http_client

SAME_TIME = datetime(2026, 1, 1, tzinfo=timezone.utc)


@pytest.fixture(scope="module")
def world(db_engine):
    return World(db_engine)


@pytest.fixture
async def api(db_engine):
    async for client in http_client(db_engine):
        yield client


def descending_ids(count: int) -> list[uuid.UUID]:
    """Ids handed out in the order opposite to the one they sort in."""
    return sorted((uuid.uuid4() for _ in range(count)), reverse=True)


def session_on_a_new_job(world, mode: str) -> tuple[dict, dict, dict]:
    owner = world.user("member")
    project = world.project(owner)
    job = world.job(world.task(project))
    session = world.insert(
        qc_sessions, project_id=project["id"], name="s", job_id=job["id"], mode=mode
    )
    return owner, job, session


async def test_queue_orders_ties_by_image_id(api, world):
    """Images of different jobs can share their sequence number and creation time."""
    owner = world.user("member")
    project = world.project(owner)
    task = world.task(project)
    session = world.insert(qc_sessions, project_id=project["id"], name="all")
    ids = descending_ids(6)
    for number, image_id in enumerate(ids):
        job = world.job(task, sequence_number=number)
        world.image(job, id=image_id, sequence_number=0, created_at=SAME_TIME)
    url = f"/api/v1/qc/sessions/{session['id']}/queue"

    for limit in (2, 6):
        response = await api.get(
            url, params={"limit": limit, "annotated_only": False}, headers=owner["headers"]
        )
        served = [i["image_id"] for i in response.json()["data"]["items"]]
        assert served == [str(i) for i in sorted(ids)[:limit]]


async def test_roi_tiles_order_ties_by_annotation_id(api, world):
    owner, job, session = session_on_a_new_job(world, "roi")
    image = world.image(job, sequence_number=0)
    label = world.label({"id": session["project_id"]})
    ids = descending_ids(6)
    for annotation_id in ids:
        world.polygon(image, label, id=annotation_id, confidence=0.5)
    url = f"/api/v1/qc/sessions/{session['id']}/roi-tiles"

    for limit in (2, 6):
        response = await api.get(url, params={"limit": limit}, headers=owner["headers"])
        served = [t["item_key"] for t in response.json()["data"]["tiles"]]
        assert served == [str(i) for i in sorted(ids)[:limit]]


async def test_activity_pages_neither_skip_nor_repeat_entries_of_the_same_moment(api, world):
    owner = world.user("member")
    project = world.project(owner)
    ids = sorted(uuid.uuid4() for _ in range(7))
    for entry_id in ids:
        world.insert(
            project_activity,
            id=entry_id,
            project_id=project["id"],
            entity_type="task",
            entity_id=uuid.uuid4(),
            entity_name="t",
            action="created",
            actor_id=owner["id"],
            actor_name="someone",
            created_at=SAME_TIME,
        )
    url = f"/api/v1/projects/{project['id']}/activity"

    served = []
    for offset in range(0, len(ids), 2):
        response = await api.get(
            url, params={"limit": 2, "offset": offset}, headers=owner["headers"]
        )
        served += [e["id"] for e in response.json()["data"]]

    assert served == [str(i) for i in reversed(ids)]


async def test_recent_assignments_of_the_same_moment_are_chosen_and_ordered_by_id(api, world):
    admin, user = world.user("admin"), world.user()
    project = world.project(admin)
    holder = world.task(project)
    mine = {"assignee_id": user["id"], "updated_at": SAME_TIME}
    tasks = [world.task(project, **mine)["id"] for _ in range(6)]
    jobs = [world.job(holder, sequence_number=i, **mine)["id"] for i in range(6)]

    response = await api.get(f"/api/v1/admin/users/{user['id']}/activity", headers=admin["headers"])

    served = [(i["type"], i["id"]) for i in response.json()["data"]["recent_items"]]
    newest_jobs = [("job", i) for i in sorted(jobs, reverse=True)[:5]]
    newest_tasks = [("task", i) for i in sorted(tasks, reverse=True)[:5]]
    assert served == newest_jobs + newest_tasks
