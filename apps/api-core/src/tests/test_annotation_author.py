"""Every way to make an annotation stores who is signed in as its author."""

import uuid

import pytest

from app.models.annotation import detections, image_tags, keypoints, segmentations
from app.models.job import jobs
from app.models.prediction import prediction_runs, predictions
from tests.router_support import SQUARE, World, http_client

BOX = {"x_min": 0.1, "y_min": 0.1, "x_max": 0.4, "y_max": 0.4}
KINDS = {
    "tags": (image_tags, {}, {"confidence": 0.5}),
    "detections": (detections, BOX, {"x_max": 0.5}),
    "segmentations": (segmentations, {"polygon": SQUARE}, {"confidence": 0.5}),
    "keypoints": (
        keypoints,
        {"points": [{"name": "nose", "x": 0.1, "y": 0.1, "visibility": 2}]},
        {"confidence": 0.5},
    ),
}


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        yield client


class Place:
    """An image in a project of two people, and a label. Its job is assigned to neither."""

    def __init__(self, world: World):
        self.world = world
        self.first, self.second = world.user("member"), world.user()
        self.project = world.project(self.first)
        world.member(self.project, self.second, "annotator")
        self.job = world.job(world.task(self.project))
        self.image = world.image(self.job, sequence_number=0)
        self.label = world.label(self.project)

    def body(self, kind: str) -> dict:
        """What `first` sends, naming `second` as the author."""
        return {
            "label_id": str(self.label["id"]),
            **KINDS[kind][1],
            "created_by": str(self.second["id"]),
        }

    def authors(self, table) -> list:
        return [
            row["created_by"]
            for row in self.world.rows(table, table.c.image_id == self.image["id"])
        ]


@pytest.fixture
def place(db_engine):
    return Place(World(db_engine))


async def send(client, user: dict, path: str, body: dict, method="POST") -> dict:
    response = await client.request(method, f"/api/v1/{path}", json=body, headers=user["headers"])
    assert response.json().get("success"), response.text
    return response.json()["data"]


async def sync(client, user: dict, place: Place, **kinds) -> dict:
    body = {"images": {str(place.image["id"]): kinds}}
    return await send(client, user, f"jobs/{place.job['id']}/annotations/sync", body)


async def today(client, user: dict) -> tuple[int, int]:
    response = await client.get(
        "/api/v1/projects/activity", params={"days": 2}, headers=user["headers"]
    )
    days = response.json()["data"]
    # Two days, for a test that runs at midnight
    return sum(day["mine"] for day in days), sum(day["others"] for day in days)


@pytest.mark.parametrize(
    "kind, path",
    [
        (kind, path)
        for kind in KINDS
        for path in ("single", "bulk", "sync")
        # There is no such route
        if (kind, path) != ("keypoints", "bulk")
    ],
)
async def test_the_author_is_who_is_signed_in(client, place, kind, path):
    url = f"images/{place.image['id']}/annotations/{kind}"
    if path == "single":
        await send(client, place.first, url, place.body(kind))
    elif path == "bulk":
        await send(client, place.first, f"{url}/bulk", {kind: [place.body(kind)]})
    else:
        await sync(client, place.first, place, **{kind: {"created": [place.body(kind)]}})
    assert place.authors(KINDS[kind][0]) == [place.first["id"]]
    assert await today(client, place.first) == (1, 0)
    assert await today(client, place.second) == (0, 1)


@pytest.mark.parametrize("kind", KINDS)
async def test_a_change_by_somebody_else_keeps_the_author(client, place, kind):
    table, _, change = KINDS[kind]
    values = {"image_id": place.image["id"], "label_id": place.label["id"], **KINDS[kind][1]}
    made = place.world.insert(table, **values, created_by=place.first["id"])
    whole = place.body(kind) | change | {"id": str(made["id"])}
    await sync(client, place.second, place, **{kind: {"updated": [whole]}})
    if kind != "tags":
        url = f"images/{place.image['id']}/annotations/{kind}/{made['id']}"
        await send(client, place.second, url, whole, "PATCH")
    row = place.world.row(table, made["id"])
    assert row["created_by"] == place.first["id"]
    assert all(row[name] == value for name, value in change.items())


async def test_a_create_sent_again_by_somebody_else_keeps_the_author(client, place):
    body = place.body("detections") | {"attributes": {"createKey": "one"}}
    for user in (place.first, place.second):
        await sync(client, user, place, detections={"created": [body]})
    assert place.authors(detections) == [place.first["id"]]


@pytest.mark.parametrize("way", ["one by one", "all at once"])
async def test_an_accepted_suggestion_is_by_who_accepted_it(client, place, way):
    run = place.world.insert(
        prediction_runs,
        id=uuid.uuid4(),
        project_id=place.project["id"],
        created_by=place.second["id"],
        model_id="m",
        model_name="M",
    )
    suggested = place.world.insert(
        predictions,
        run_id=run["id"],
        image_id=place.image["id"],
        label_id=place.label["id"],
        confidence=0.9,
        **BOX,
    )
    if way == "one by one":
        body = place.body("detections") | {"prediction_id": str(suggested["id"])}
        await sync(client, place.first, place, detections={"created": [body]})
    else:
        url = f"jobs/{place.job['id']}/predictions/decide"
        await send(client, place.first, url, {"action": "accept", "min_percent": 0})
    assert place.authors(detections) == [place.first["id"]]


async def test_the_author_goes_before_the_assignee_of_the_job(client, place):
    place.world.execute(
        jobs.update().where(jobs.c.id == place.job["id"]).values(assignee_id=place.second["id"])
    )
    await sync(client, place.first, place, detections={"created": [place.body("detections")]})
    assert await today(client, place.first) == (1, 0)
    assert await today(client, place.second) == (0, 1)
