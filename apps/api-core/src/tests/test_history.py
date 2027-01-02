"""Who did what in a project: what is written down with each change, and how it is read."""

import asyncio
import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import delete, update
from sqlalchemy.exc import IntegrityError

from app.models.activity import annotation_work, project_activity
from app.models.annotation import detections
from app.models.data_management import shared_images
from app.models.job import jobs
from app.models.project import labels, project_members
from app.models.task import tasks
from app.models.user import users
from app.repositories.history import HistoryRepository
from app.services import history
from tests.router_support import World, http_client, recorded_statements

BOX = {"x_min": 0.1, "y_min": 0.1, "x_max": 0.5, "y_max": 0.5}
JAKARTA = "Asia/Jakarta"


@pytest.fixture
async def client(db_engine, monkeypatch):
    for module in ("project_image", "dataset_version", "export"):
        monkeypatch.setattr(f"app.services.{module}.commit_and_queue", AsyncMock(return_value=True))
    async for client in http_client(db_engine):
        yield client


class Place(World):
    """A project with somebody of every role, and one task with a job of two images."""

    def __init__(self, engine, client):
        super().__init__(engine)
        self.client = client
        self.people = self.team()
        self.id = self.people["project"]["id"]
        self.task_row = self.task(self.people["project"], name="Street")
        self.job_row = self.job(self.task_row, sequence_number=3)
        self.pictures = [self.image(self.job_row, sequence_number=n) for n in range(2)]
        self.car = self.label(self.people["project"], "car")

    def name(self, who) -> str:
        return self.people[who]["full_name"]

    async def call(self, method, path, body=None, who="owner", status=(200, 201), **params):
        if path.startswith("/"):
            path = f"s/{self.id}{path}" if path != "/" else f"s/{self.id}"
            path = f"/api/v1/project{path}"
        else:
            path = f"/api/v1/{path}"
        answer = await self.client.request(
            method, path, json=body, params=params, headers=self.people[who]["headers"]
        )
        assert answer.status_code in (status if isinstance(status, tuple) else (status,)), (
            answer.text
        )
        return answer.json()["data"]

    async def page(self, who="owner", **params) -> dict:
        return await self.call("GET", "/history", who=who, **params)

    async def read(self, who="owner", **params) -> list[dict]:
        return (await self.page(who, **params))["entries"]

    async def said(self, who="owner", **params) -> list[tuple]:
        """What happened, the first first, with the details that there are."""
        return [
            (
                f"{entry['entity']} {entry['action']}",
                entry["name"],
                {key: value for key, value in entry["detail"].items() if value is not None},
            )
            for entry in reversed(await self.read(who, limit=100, **params))
        ]

    def boxes(self, number, **more) -> list[dict]:
        return [
            {
                "label_id": str(self.car["id"]),
                **BOX,
                "attributes": {"createKey": uuid.uuid4().hex},
                **more,
            }
            for _ in range(number)
        ]

    async def save(self, who="annotator", picture=0, job=None, **changes):
        image = self.pictures[picture]["id"]
        return await self.call(
            "POST",
            f"jobs/{(job or self.job_row)['id']}/annotations/sync",
            {"images": {str(image): {"detections": changes}}},
            who,
        )

    def work(self, who="annotator") -> tuple[int, int, int] | None:
        return self.work_of(self.people[who], self.job_row)

    def worked(self, who, at: datetime, job=None, **counts) -> dict:
        period = history.period_of(at)
        return self.insert(
            annotation_work,
            project_id=self.id,
            job_id=(job or self.job_row)["id"],
            user_id=self.people[who]["id"],
            period=period,
            last_at=at,
            **({"created": 1} | counts),
        )

    def happened(self, at: datetime, entity="label", action="created", **values) -> dict:
        return self.insert(
            project_activity,
            project_id=self.id,
            entity_type=entity,
            action=action,
            created_at=at,
            **values,
        )


@pytest.fixture
def place(db_engine, client) -> Place:
    return Place(db_engine, client)


# ---------------------------------------------------------------------------
# What is written down
# ---------------------------------------------------------------------------
async def test_tasks(place):
    made = await place.call("POST", "/tasks", {"name": "Night"})
    path = f"tasks/{made['id']}"
    annotator = str(place.people["annotator"]["id"])
    await place.call("PATCH", path, {"name": "Night 2", "description": "x"})
    await place.call("PATCH", path, {"name": "Night 2"})
    await place.call("PATCH", path, {"description": "y"})
    await place.call("POST", f"{path}/assign", {"assignee_id": annotator})
    await place.call("POST", f"{path}/assign", {"assignee_id": annotator})
    await place.call("POST", f"{path}/assign", {"assignee_id": None})
    await place.call("POST", f"{path}/archive", who="admin")
    await place.call("POST", f"{path}/archive", who="admin")
    await place.call("POST", f"{path}/unarchive", who="admin")
    await place.call("POST", f"{path}/archive", who="admin")
    await place.call("DELETE", path, who="admin")

    assert await place.said(kind="work") == [
        ("task created", "Night", {}),
        ("task renamed", "Night 2", {"from": "Night", "to": "Night 2"}),
        ("task assigned", "Night 2", {"to": place.name("annotator")}),
        ("task unassigned", "Night 2", {"from": place.name("annotator")}),
        ("task archived", "Night 2", {}),
        ("task restored", "Night 2", {}),
        ("task archived", "Night 2", {}),
        ("task deleted", "Night 2", {}),
    ]
    entries = await place.read()
    assert {(entry["task_id"], entry["job"], entry["exists"]) for entry in entries} == {
        (made["id"], None, False)
    }
    admin = place.people["admin"]
    assert entries[0]["actor"] == {"id": str(admin["id"]), "name": admin["full_name"]}
    assert [entry["is_me"] for entry in entries] == [False] * 4 + [True] * 4


async def test_a_task_with_images_is_one_entry(place):
    pictures = [{"filename": f"{n}.jpg", "width": 10, "height": 10} for n in range(5)]
    await place.call(
        "POST",
        "/tasks/create-with-images",
        {
            "name": "Rain",
            "images": pictures,
            "chunk_size": 2,
            "assignee_id": str(place.people["annotator"]["id"]),
        },
        "maintainer",
    )
    assert await place.said() == [
        ("task created", "Rain", {"count": 5, "jobs": 3, "to": place.name("annotator")})
    ]


async def test_jobs(place):
    made = await place.call("POST", f"tasks/{place.task_row['id']}/jobs", {"sequence_number": 7})
    empty = place.task(place.people["project"], name="Empty")
    await place.call("POST", f"tasks/{empty['id']}/jobs/bulk", count=30)
    path = f"jobs/{made['id']}"
    annotator = place.people["annotator"]
    for _ in range(2):
        await place.call("POST", f"{path}/assign", {"assignee_id": str(annotator["id"])})
    await place.call("POST", f"{path}/unassign")
    await place.call("POST", f"{path}/unassign")
    await place.call("PATCH", path, {"assignee_id": str(annotator["id"]), "status": "assigned"})
    await place.call("POST", f"{path}/start", who="annotator")
    await place.call("POST", f"{path}/start", who="annotator", status=400)
    await place.call("POST", f"{path}/complete", who="annotator")
    returned = {"is_approved": False, "rejection_reason": "Two cars are missing"}
    await place.call("POST", f"{path}/approve", returned, "maintainer")
    await place.call("POST", f"{path}/start", who="annotator")
    await place.call("POST", f"{path}/complete", who="annotator")
    await place.call("POST", f"{path}/approve", {"is_approved": True}, "maintainer")
    await place.call("POST", f"{path}/archive", who="admin")
    await place.call("POST", f"{path}/unarchive", who="admin")
    await place.call("POST", f"{path}/archive", who="admin")
    await place.call("DELETE", path, who="admin")

    to = {"to": annotator["full_name"]}
    assert await place.said() == [
        ("job created", "Street", {}),
        ("job created", "Empty", {"count": 30}),
        ("job assigned", "Street", to),
        ("job unassigned", "Street", {"from": annotator["full_name"]}),
        ("job assigned", "Street", to),
        ("job started", "Street", {}),
        ("job sent", "Street", {}),
        ("job returned", "Street", {"reason": "Two cars are missing"}),
        ("job started", "Street", {}),
        ("job sent", "Street", {}),
        ("job approved", "Street", {}),
        ("job archived", "Street", {}),
        ("job restored", "Street", {}),
        ("job archived", "Street", {}),
        ("job deleted", "Street", {}),
    ]
    *of_job, several, first = await place.read()
    assert all(
        entry["job"] == {"id": made["id"], "number": made["id"]} for entry in [*of_job, first]
    )
    assert not any(entry["exists"] for entry in [*of_job, first])
    assert (several["job"], several["task_id"]) == (None, empty["id"])
    assert several["exists"]


@pytest.mark.parametrize(
    "before,after,action",
    [
        ("pending", "in_progress", "started"),
        ("in_progress", "pending", None),
        ("in_progress", "review", "sent"),
        ("completed", "review", None),
        ("completed", "in_progress", "returned"),
        ("approved", "completed", "returned"),
        ("review", "approved", "approved"),
        ("review", "rejected", "returned"),
    ],
)
async def test_a_status_that_is_set_by_hand(place, before, after, action):
    place.execute(update(jobs).where(jobs.c.id == place.job_row["id"]).values(status=before))
    for _ in range(2):
        await place.call("PATCH", f"jobs/{place.job_row['id']}", {"status": after})
    assert [entry["action"] for entry in await place.read()] == ([action] if action else [])


async def test_a_review_that_is_finished_sets_the_status_of_its_job(place):
    world = place.reviewable()
    place.people["reviewer"], place.id = world["owner"], world["project"]["id"]
    session = await place.call(
        "POST",
        "qc/sessions",
        {"project_id": place.id, "job_id": world["job"]["id"], "mode": "instance", "name": "x"},
        "reviewer",
    )
    for _ in range(2):
        await place.call(
            "POST", f"qc/sessions/{session['id']}/sync", {"job_status": "approved"}, "reviewer"
        )
    assert await place.said("reviewer") == [("job approved", "Task", {})]


async def test_labels_members_and_the_project(place):
    made = await place.call("POST", "/labels", {"name": "bus"})
    await place.call("PATCH", f"/labels/{made['id']}", {"color": "#123456"})
    await place.call("PATCH", f"/labels/{made['id']}", {"color": "#123456"})
    await place.call("PATCH", f"/labels/{made['id']}", {"name": "coach"})
    await place.call("DELETE", f"/labels/{made['id']}")
    await place.call("DELETE", f"/labels/{made['id']}", status=404)

    new = place.people["outsider"]
    member = await place.call("POST", "/members", {"user_id": str(new["id"]), "role": "viewer"})
    await place.call("PATCH", f"/members/{member['id']}", {"role": "annotator"})
    await place.call("PATCH", f"/members/{member['id']}", {"role": "annotator"})
    await place.call("DELETE", f"/members/{member['id']}")

    old = place.people["project"]["name"]
    await place.call("PATCH", "/", {"name": "Roads", "description": "x"})
    await place.call("PATCH", "/", {"description": "y"})
    for action in ("archive", "archive", "unarchive"):
        await place.call("POST", f"/{action}", who="admin")
    await place.call("PATCH", "/", {"is_archived": True}, "admin")

    assert await place.said(kind="data") == [
        ("label created", "bus", {}),
        ("label changed", "bus", {}),
        ("label renamed", "coach", {"from": "bus", "to": "coach"}),
        ("label deleted", "coach", {}),
        ("member added", new["full_name"], {"to": "viewer"}),
        ("member changed", new["full_name"], {"from": "viewer", "to": "annotator"}),
        ("member removed", new["full_name"], {"from": "annotator"}),
        ("project renamed", "Roads", {"from": old, "to": "Roads"}),
        ("project archived", "Roads", {}),
        ("project restored", "Roads", {}),
        ("project archived", "Roads", {}),
    ]
    assert await place.said(kind="work") == []
    exists = {(e["entity"], e["exists"]) for e in await place.read()}
    assert exists == {("label", False), ("member", False), ("project", True)}


async def test_images_sets_versions_and_exports(place):
    shared = []
    for number in range(3):
        path = f"{uuid.uuid4().hex}/{number}.jpg"
        shared.append(
            place.insert(
                shared_images,
                file_path=path,
                filename="a.jpg",
                registered_by=place.people["owner"]["id"],
            )
        )
    in_pool = {"shared_image_ids": [str(row["id"]) for row in shared]}
    await place.call("POST", "/images", in_pool)
    await place.call("POST", "/images", in_pool)
    await place.call("DELETE", "/images", {"shared_image_ids": in_pool["shared_image_ids"][:2]})
    await place.call("DELETE", "/images", {"shared_image_ids": in_pool["shared_image_ids"][:2]})
    await place.call("DELETE", f"shared-images/{shared[2]['id']}", who="admin")
    picture = {"filename": "b.jpg", "s3_key": "b.jpg", "width": 10, "height": 10}
    job = f"jobs/{place.job_row['id']}"
    several = [picture | {"sequence_number": number} for number in (5, 6)]
    await place.call("POST", f"{job}/images/bulk", {"images": several})
    added = await place.call("POST", f"{job}/images", picture | {"sequence_number": 7})
    await place.call("DELETE", f"images/{added['id']}")
    assert await place.said() == [
        ("images added", None, {"count": 3}),
        ("images removed", None, {"count": 2}),
        ("images removed", None, {"count": 1}),
        ("images added", "Street", {"count": 2}),
        ("images added", "Street", {"count": 1}),
        ("images removed", "Street", {"count": 1}),
    ]
    of_job = (await place.read())[0]
    assert (of_job["kind"], of_job["job"]["id"], of_job["exists"]) == (
        "data",
        place.job_row["id"],
        True,
    )

    place.execute(delete(project_activity).where(project_activity.c.project_id == place.id))
    request = {"job_image_ids": [str(row["id"]) for row in place.pictures]}
    sets = [
        await place.call("POST", "/sets", {"request": request, "name": name}, "annotator")
        for name in ("one", "two", "three")
    ]
    await place.call("DELETE", f"/sets/{sets[0]['id']}", who="annotator")
    await place.call("POST", "/sets/delete", {"set_ids": [row["id"] for row in sets]}, "annotator")
    version = await place.call("POST", "/versions", {"note": "first"})
    for note in ("first", "better"):
        await place.call("PATCH", f"/versions/{version['id']}", {"note": note})
    await place.call("DELETE", f"/versions/{version['id']}")
    export = {"export_mode": "detection", "output_format": "coco_json", "filter_snapshot": {}}
    await place.call("POST", "/exports", export | {"name": "For Rina"})
    assert await place.said(kind="data") == [
        ("set created", "one", {"count": 2}),
        ("set created", "two", {"count": 2}),
        ("set created", "three", {"count": 2}),
        ("set deleted", "one", {}),
        ("set deleted", None, {"count": 2}),
        ("version created", "Version 1", {}),
        ("version changed", "Version 1", {}),
        ("version deleted", "Version 1", {}),
        ("export created", "For Rina", {}),
    ]
    assert [entry["exists"] for entry in await place.read()] == [True] + [False] * 8


async def test_an_entry_exists_exactly_when_the_change_does(place, monkeypatch):
    async def broken(*_, **__):
        raise IntegrityError("INSERT", {}, Exception("no"))

    monkeypatch.setattr(HistoryRepository, "add", broken)
    await place.call("PATCH", f"tasks/{place.task_row['id']}", {"name": "Lost"}, status=(409, 500))
    assert place.row(tasks, place.task_row["id"])["name"] == "Street"

    monkeypatch.setattr(HistoryRepository, "add_work", broken)
    image = str(place.pictures[0]["id"])
    body = {"images": {image: {"detections": {"created": place.boxes(1)}}}}
    await place.call(
        "POST", f"jobs/{place.job_row['id']}/annotations/sync", body, status=(409, 500)
    )
    assert place.count(detections, detections.c.image_id == place.pictures[0]["id"]) == 0


async def test_two_people_press_the_same_button(place):
    path = f"jobs/{place.job_row['id']}/start"
    await asyncio.gather(
        *(place.call("POST", path, who=who, status=(200, 400)) for who in ("owner", "annotator"))
    )
    assert [entry["action"] for entry in await place.read()] == ["started"]


async def test_old_entries_are_deleted(place, monkeypatch):
    monkeypatch.setattr(history, "KEPT", 10)
    monkeypatch.setattr(history, "randrange", lambda _: 1)
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    for number in range(15):
        place.happened(start + timedelta(hours=number), entity_name=str(number))
    other = World(place.engine)
    foreign = other.project(place.people["owner"])
    other.insert(
        project_activity,
        project_id=foreign["id"],
        entity_type="label",
        action="created",
        created_at=start,
    )
    await place.call("POST", "/labels", {"name": "a"})
    assert len(await place.read(limit=100)) == 16
    monkeypatch.setattr(history, "randrange", lambda _: 0)
    await place.call("POST", "/labels", {"name": "b"})
    names = [entry["name"] for entry in await place.read(limit=100)]
    assert names == ["b", "a", *(str(number) for number in range(14, 6, -1))]
    assert place.count(project_activity, project_activity.c.project_id == foreign["id"]) == 1


# ---------------------------------------------------------------------------
# Work on annotations
# ---------------------------------------------------------------------------
async def test_a_save_adds_to_the_work_of_a_person_with_one_statement(place):
    with recorded_statements() as statements:
        await place.save(created=place.boxes(3))
    of_work = [sql for sql in statements if "annotation_work" in sql or "project_activity" in sql]
    assert len(of_work) == 1
    assert statements[-1] == of_work[0]
    assert place.work() == (3, 0, 0)

    rows = place.rows(detections, detections.c.image_id == place.pictures[0]["id"])
    moved = [
        {
            "id": str(row["id"]),
            "label_id": str(row["label_id"]),
            **BOX,
            "attributes": row["attributes"],
        }
        for row in rows
    ]
    moved[0]["x_max"] = 0.9
    # The second time nothing is different, and of the other two nothing was
    for _ in range(2):
        await place.save(updated=moved)
    assert place.work() == (3, 1, 0)
    for _ in range(2):
        await place.save(deleted=[str(row["id"]) for row in rows[:2]])
    assert place.work() == (3, 1, 2)
    with recorded_statements() as statements:
        await place.save(deleted=[str(rows[0]["id"])])
    assert not [sql for sql in statements if "annotation_work" in sql]

    (entry,) = await place.read()
    assert entry["work"] == {"created": 3, "changed": 1, "deleted": 2}
    assert (entry["entity"], entry["action"], entry["kind"]) == ("job", "annotated", "annotations")
    assert (entry["name"], entry["task_id"]) == ("Street", place.task_row["id"])
    assert entry["job"] == dict.fromkeys(("id", "number"), place.job_row["id"])


async def test_a_save_that_is_sent_again_is_counted_once(place):
    boxes = place.boxes(4)
    for _ in range(2):
        await place.save(created=boxes)
    assert place.work() == (4, 0, 0)
    # Both at once, as when an answer is lost
    boxes = place.boxes(4)
    await asyncio.gather(*(place.save(created=boxes) for _ in range(4)))
    assert place.work() == (8, 0, 0)
    assert place.count(detections, detections.c.image_id == place.pictures[0]["id"]) == 8


async def test_saves_at_the_same_moment(place):
    """Two people in one job, each with several tabs, on the same and on different images."""
    saves = [
        place.save(who, picture, created=place.boxes(2))
        for who in ("annotator", "maintainer")
        for picture in (0, 1)
        for _ in range(4)
    ]
    await asyncio.wait_for(asyncio.gather(*saves), 60)
    assert (place.work("annotator"), place.work("maintainer")) == ((16, 0, 0), (16, 0, 0))


async def test_the_addresses_for_one_image_count_too(place):
    path = f"images/{place.pictures[0]['id']}/annotations"
    (box,) = place.boxes(1)
    made = await place.call("POST", f"{path}/detections", box, "annotator")
    for change in ({"x_max": 0.7}, {"x_max": 0.7}, {}):
        await place.call("PATCH", f"{path}/detections/{made['id']}", change, "annotator")
    await place.call("DELETE", f"{path}/detections/{made['id']}", who="annotator")
    assert place.work() == (1, 1, 1)


# ---------------------------------------------------------------------------
# Reading
# ---------------------------------------------------------------------------
async def test_a_day_is_one_of_the_time_zone(place):
    """17:00 in UTC is midnight in Jakarta."""
    day = datetime.now(timezone.utc).date() - timedelta(days=3)
    midnight = datetime(day.year, day.month, day.day, 17, tzinfo=timezone.utc)
    before, after = midnight - timedelta(minutes=1), midnight + timedelta(minutes=1)
    place.worked("annotator", before, created=5)
    place.worked("annotator", after, created=7, changed=1)

    def seen(entries):
        return [(datetime.fromisoformat(e["at"]), e["work"]["created"]) for e in entries]

    assert seen(await place.read(time_zone="UTC")) == [(after, 12)]
    assert seen(await place.read(time_zone=JAKARTA)) == [(after, 7), (before, 5)]
    # An old name that Postgres may not know
    assert len(await place.read(time_zone="Asia/Calcutta")) == 1


async def all_pages(place, who="owner", limit=1, between=None, **params) -> list[dict]:
    found, before = [], None
    while True:
        page = await place.page(
            who, limit=limit, **params, **({"before": before} if before else {})
        )
        assert len(page["entries"]) <= limit
        found += page["entries"]
        before = page["next"]
        if not before:
            return found
        if between:
            between()


@pytest.mark.parametrize("limit", [1, 2, 3, 7])
@pytest.mark.parametrize("zone", ["UTC", JAKARTA])
async def test_pages_neither_repeat_nor_lose_anything(place, limit, zone):
    other = place.job(place.task_row, sequence_number=4)
    start = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    for hours in range(0, 60, 5):
        at = start - timedelta(hours=hours + 1)
        # All of these at the very same moment
        for who in ("annotator", "maintainer"):
            for job in (place.job_row, other):
                place.worked(who, at, job)
        place.happened(at, entity_name="a")
        place.happened(at, entity_name="b")
    whole = await place.read(limit=100, time_zone=zone)
    assert {entry["kind"] for entry in whole} == {"annotations", "data"}
    times = [entry["at"] for entry in whole]
    assert times == sorted(times, reverse=True)
    assert await all_pages(place, limit=limit, time_zone=zone) == whole


async def test_work_of_long_ago_is_found(place):
    now = datetime.now(timezone.utc)
    for days in (1, 2, 90, 800):
        place.worked("annotator", now - timedelta(days=days), created=days)
    for entries in (await place.read(), await all_pages(place)):
        assert [entry["work"]["created"] for entry in entries] == [1, 2, 90, 800]


async def test_work_that_goes_on_while_somebody_reads(place):
    """What was shown does not come again, and what was not shown is not lost because it moved to the top."""
    now = datetime.now(timezone.utc)
    other = place.job(place.task_row, sequence_number=4)
    third = place.job(place.task_row, sequence_number=5)
    for number, job in enumerate((place.job_row, other, third)):
        # So long ago that it is another period, and may be another day
        place.worked("annotator", now - timedelta(minutes=20 + number), job)
    place.happened(now - timedelta(minutes=30), entity_name="label")
    expected = {entry["id"] for entry in await place.read(limit=100)}

    def goes_on():
        later = datetime.now(timezone.utc)
        for job in (place.job_row, other, third):
            now = (
                annotation_work.c.job_id == job["id"],
                annotation_work.c.period == history.period_of(later),
            )
            if place.rows(annotation_work, *now):
                place.execute(update(annotation_work).where(*now).values(last_at=later))
            else:
                place.worked("annotator", later, job)

    found = [entry["id"] for entry in await all_pages(place, between=goes_on)]
    assert len(found) == len(set(found))
    assert expected <= set(found)


async def test_who_sees_the_numbers(place):
    await place.save("annotator", created=place.boxes(2))
    await place.save("maintainer", created=place.boxes(5))

    async def numbers(who):
        return {
            entry["actor"]["name"]: entry["work"] and entry["work"]["created"]
            for entry in await place.read(who)
        }

    annotator, maintainer = place.name("annotator"), place.name("maintainer")
    for who in ("admin", "owner", "maintainer"):
        assert await numbers(who) == {annotator: 2, maintainer: 5}
    assert await numbers("annotator") == {annotator: 2, maintainer: None}
    assert await numbers("viewer") == {annotator: None, maintainer: None}


async def test_who_may_read(place):
    await place.page("viewer")
    answer = await place.client.get(
        f"/api/v1/projects/{place.id}/history", headers=place.people["outsider"]["headers"]
    )
    assert answer.status_code == 403
    assert (await place.client.get(f"/api/v1/projects/{place.id}/history")).status_code == 401


@pytest.mark.parametrize("limited_to", ["task", "job"])
async def test_a_limited_member_gets_what_is_about_their_work(place, limited_to):
    elsewhere = place.task(place.people["project"], name="Elsewhere")
    hidden = place.job(elsewhere)
    sibling = place.job(place.task_row, sequence_number=4)
    allowed = {"task": {"allowed_task_ids": [place.task_row["id"]]}}.get(
        limited_to, {"allowed_job_ids": [place.job_row["id"]]}
    )
    place.execute(
        update(project_members)
        .where(
            project_members.c.project_id == place.id,
            project_members.c.user_id == place.people["annotator"]["id"],
        )
        .values(**allowed)
    )
    for task in (place.task_row, elsewhere):
        await place.call("PATCH", f"tasks/{task['id']}", {"name": f"{task['name']} 2"})
    for job in (place.job_row, sibling, hidden):
        await place.call("PATCH", f"jobs/{job['id']}", {"status": "in_progress"})
        place.worked("maintainer", datetime.now(timezone.utc) - timedelta(hours=1), job)
    await place.call("POST", "/labels", {"name": "bus"})

    seen = await place.read("annotator")
    jobs_seen = {place.job_row["id"]} | ({sibling["id"]} if limited_to == "task" else set())
    assert {entry["job"]["id"] for entry in seen if entry["job"]} == jobs_seen
    assert {entry["task_id"] for entry in seen} == {place.task_row["id"]}
    assert len(seen) == 1 + 2 * len(jobs_seen)
    assert await place.read("annotator", kind="data") == []
    assert len(await all_pages(place, "annotator")) == len(seen)


async def test_mine(place):
    await place.save("annotator", created=place.boxes(1))
    await place.save("maintainer", created=place.boxes(1))
    annotator = place.people["annotator"]
    place.execute(
        update(jobs)
        .where(jobs.c.id == place.job_row["id"])
        .values(assignee_id=annotator["id"], status="completed")
    )
    other = place.job(place.task_row, sequence_number=4, status="completed")
    for job in (place.job_row, other):
        returned = {"is_approved": False, "rejection_reason": "No"}
        await place.call("POST", f"jobs/{job['id']}/approve", returned)
    # What others did with a job of mine is mine too, but not their annotations
    assert [(e["action"], e["is_me"]) for e in await place.read("annotator", mine=True)] == [
        ("returned", False),
        ("annotated", True),
    ]


async def test_whether_things_are_there_is_one_query(place):
    for number in range(5):
        await place.call("POST", "/labels", {"name": f"l{number}"})
        await place.call("POST", "/tasks", {"name": f"t{number}"})
    gone = place.rows(labels, labels.c.project_id == place.id, labels.c.name == "l3")[0]["id"]
    place.execute(delete(labels).where(labels.c.id == gone))
    with recorded_statements() as statements:
        few = await place.read(limit=2)
    with recorded_statements() as more_statements:
        entries = await place.read(limit=100)
    assert (len(few), len(entries)) == (2, 10)
    assert len(statements) == len(more_statements)
    assert [entry["name"] for entry in entries if not entry["exists"]] == ["l3"]


async def test_somebody_who_was_deleted_and_the_system(place):
    await place.save("annotator", created=place.boxes(1))
    await place.call("POST", "/labels", {"name": "x"}, "maintainer")
    export = {"entity": "export", "action": "completed", "entity_id": uuid.uuid4()}
    place.happened(
        datetime.now(timezone.utc),
        **export,
        actor_name="System",
        new_data={"image_count": 9, "size_bytes": 1},
    )
    for who in ("annotator", "maintainer"):
        place.execute(delete(users).where(users.c.id == place.people[who]["id"]))
    done, label, work = await place.read()
    assert done["actor"] == {"id": None, "name": "System"}
    assert (done["detail"]["count"], done["exists"]) == (9, False)
    assert (label["actor"], work["actor"]) == (None, None)
    assert work["work"]["created"] == 1
    assert len(await all_pages(place)) == 3


async def test_what_was_written_before_is_read_without_harm(place):
    """Once an annotator could store anything."""
    now = datetime.now(timezone.utc)
    place.happened(now, "task", "status_changed", entity_id=uuid.uuid4())
    place.happened(now, "label", "updated", new_data={"count": "many", "to": {"a": 1}})
    (entry,) = await place.read()
    assert entry["detail"] == dict.fromkeys(("from", "to", "reason", "count", "jobs"))
    assert len(await place.call("GET", "/activity")) == 2


@pytest.mark.parametrize(
    "params",
    [
        {"time_zone": "Mars/Olympus"},
        {"limit": 0},
        {"limit": 101},
        {"kind": "secret"},
        {"before": "nonsense"},
        {"before": "e30"},
        {"before": "é"},
    ],
)
async def test_what_cannot_be_is_refused(place, params):
    answer = await place.client.get(
        f"/api/v1/projects/{place.id}/history",
        params=params,
        headers=place.people["owner"]["headers"],
    )
    assert answer.status_code == 422


async def test_nobody_can_write_history_by_hand(place):
    answer = await place.client.post(
        f"/api/v1/projects/{place.id}/activity",
        json={"entity_type": "task", "entity_id": str(uuid.uuid4()), "action": "created"},
        headers=place.people["owner"]["headers"],
    )
    assert answer.status_code == 405


def test_a_period_fits_into_the_days_of_every_zone():
    for zone in ("Asia/Kathmandu", "Australia/Eucla", "America/St_Johns", "UTC"):
        midnight = datetime(2026, 5, 5, tzinfo=ZoneInfo(zone)).astimezone(timezone.utc)
        assert history.period_of(midnight) == midnight
        assert history.period_of(midnight - timedelta(seconds=1)) < midnight
