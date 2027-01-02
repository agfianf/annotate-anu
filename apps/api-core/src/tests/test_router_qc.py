"""Behaviour of the QC review endpoints: sessions, queues, verdicts, manifest, publish and sync."""

import re
import uuid

import pytest

from app.dependencies.rbac import APPROVED_IS_CLOSED
from app.models.annotation import segmentations
from app.models.image import images
from app.models.job import jobs
from app.models.qc import qc_consolidated, qc_sessions, qc_verdicts
from app.models.storage import storage_connections
from app.services.storage_s3 import S3Service, encrypt_secret
from tests.router_support import SQUARE, World, error, http_client, recorded_statements

DEFAULT_CONFIG = {"replicas": 1, "agreement_threshold": 0.66, "max_votes": 3}
MISSING_SESSION = error(404, "QC session not found")


@pytest.fixture(scope="module")
def world(db_engine):
    return World(db_engine)


@pytest.fixture
async def api(db_engine):
    async for client in http_client(db_engine):
        yield client


@pytest.fixture
def bucket(monkeypatch):
    written = {}
    monkeypatch.setattr(
        S3Service,
        "put_json",
        lambda self, key, payload: written.__setitem__(key, payload) or f"stored/{key}",
    )
    return written


def session_for(world, data, **extra) -> dict:
    values = {
        "project_id": data["project"]["id"],
        "name": "Review",
        "job_id": data["job"]["id"],
        "created_by": data["owner"]["id"],
    } | extra
    return world.insert(qc_sessions, **values)


def bucket_row(world, data) -> dict:
    return world.insert(
        storage_connections,
        name=uuid.uuid4().hex,
        bucket="results",
        access_key="ak",
        secret_key=encrypt_secret("sk"),
        created_by=data["owner"]["id"],
    )


def url(session, suffix="") -> str:
    return f"/api/v1/qc/sessions/{session['id']}{suffix}"


def annotator_of(world, data) -> dict:
    """A further reviewer: an annotator member of the session's project."""
    user = world.user()
    world.member(data["project"], user, "annotator")
    return user


async def vote(api, session, user, item_key, verdict="good", **extra):
    response = await api.post(
        url(session, "/verdict"),
        json={"item_key": item_key, "verdict": verdict} | extra,
        headers=user["headers"],
    )
    assert response.status_code == 200, response.text
    return response.json()


# ---------------------------------------------------------------------------
# Sessions
# ---------------------------------------------------------------------------
async def test_create_session(api, world):
    data = world.reviewable()
    response = await api.post(
        "/api/v1/qc/sessions",
        json={"project_id": data["project"]["id"], "name": "First", "job_id": data["job"]["id"]},
        headers=data["owner"]["headers"],
    )

    assert response.status_code == 201
    body = response.json()
    assert (body["message"], body["status_code"]) == ("QC session created", 201)
    created = body["data"]
    assert set(created) == {
        "id",
        "project_id",
        "name",
        "mode",
        "job_id",
        "config",
        "source",
        "created_by",
        "created_at",
        "updated_at",
    }
    assert created["mode"] == "instance"
    assert created["config"] == DEFAULT_CONFIG
    assert created["source"] is None
    assert created["created_by"] == str(data["owner"]["id"])


async def test_create_session_validates_the_mode(api, world):
    data = world.reviewable()
    response = await api.post(
        "/api/v1/qc/sessions",
        json={"project_id": data["project"]["id"], "name": "x", "mode": "other"},
        headers=data["owner"]["headers"],
    )
    assert response.status_code == 422


async def test_list_and_get_sessions_carry_stats_and_totals(api, world):
    data = world.reviewable(images_count=3)
    project_id = data["project"]["id"]
    older = session_for(world, data, name="older")
    newer = session_for(world, data, name="newer", config={"replicas": 2})
    world.image(data["job"], sequence_number=9)  # unannotated, so not reviewable
    headers = data["owner"]["headers"]
    first, second = [str(i["id"]) for i in data["images"][:2]]
    await vote(api, older, data["owner"], first, "good", image_id=first)
    await vote(api, older, data["owner"], second, "refine", image_id=second)

    listed = await api.get(
        "/api/v1/qc/sessions", params={"project_id": project_id}, headers=headers
    )
    one = await api.get(url(older), headers=headers)

    body = listed.json()
    assert body["message"] == "Found 2 session(s)"
    assert [s["id"] for s in body["data"]] == [str(newer["id"]), str(older["id"])]
    assert body["data"][0]["stats"] == {
        "by_verdict": {},
        "reviewed": 0,
        "settled": 0,
        "disputed": 0,
        "avg_agreement": 0.0,
    }
    assert body["data"][1]["stats"] == {
        "by_verdict": {"good": 1, "refine": 1},
        "reviewed": 2,
        "settled": 2,
        "disputed": 0,
        "avg_agreement": 1.0,
    }
    assert [s["total_items"] for s in body["data"]] == [3, 3]
    assert one.json()["data"] == body["data"][1]
    assert one.json()["message"] == "QC session"

    everything = await api.get("/api/v1/qc/sessions", headers=headers)
    assert {s["id"] for s in body["data"]} <= {s["id"] for s in everything.json()["data"]}


async def test_delete_session_cascades_its_verdicts(api, world):
    data = world.reviewable()
    session = session_for(world, data, name="gone")
    await vote(api, session, data["owner"], str(data["images"][0]["id"]))

    response = await api.delete(url(session), headers=data["owner"]["headers"])

    assert response.json() == {
        "data": {"deleted": str(session["id"]), "name": "gone"},
        "message": "Deleted QC session 'gone'",
        "success": True,
        "status_code": 200,
        "meta": None,
    }
    assert world.row(qc_sessions, session["id"]) is None
    assert world.count(qc_verdicts, qc_verdicts.c.session_id == session["id"]) == 0
    assert world.count(qc_consolidated, qc_consolidated.c.session_id == session["id"]) == 0


@pytest.mark.parametrize(
    "method,suffix,body",
    [
        ("GET", "", None),
        ("DELETE", "", None),
        ("GET", "/queue", None),
        ("GET", "/roi-tiles", None),
        ("POST", "/verdicts/bulk", {"items": [{"item_key": "a", "verdict": "good"}]}),
        ("POST", "/verdict", {"item_key": "a", "verdict": "good"}),
        ("POST", "/undo", {"item_key": "a"}),
        ("GET", "/refine-queue", None),
        ("POST", "/publish", {"connection_id": str(uuid.uuid4())}),
        ("POST", "/sync", {}),
        ("GET", "/manifest", None),
    ],
)
async def test_an_unknown_session_is_not_found(api, world, method, suffix, body):
    response = await api.request(
        method, url({"id": uuid.uuid4()}, suffix), json=body, headers=world.user()["headers"]
    )
    assert (response.status_code, response.json()) == (404, MISSING_SESSION)


async def test_sessions_need_an_active_signed_in_user(api, world):
    data = world.reviewable()
    session = session_for(world, data)
    inactive = world.user(is_active=False)

    assert (await api.get(url(session), headers=inactive["headers"])).status_code == 403
    assert (await api.get(url(session))).status_code == 401


# ---------------------------------------------------------------------------
# Queues
# ---------------------------------------------------------------------------
async def test_queue_serves_unreviewed_annotated_images_with_their_shapes(api, world):
    data = world.reviewable(images_count=3)
    session = session_for(world, data)
    first, second, third = data["images"]
    detection = world.box(first, data["label"], confidence=0.9)
    bare = world.image(data["job"], sequence_number=10)
    headers = data["owner"]["headers"]

    page = (await api.get(url(session, "/queue"), params={"limit": 2}, headers=headers)).json()

    assert page["message"] == "2 item(s) to review"
    assert page["data"]["remaining"] == 3
    assert page["data"]["mode"] == "instance"
    item = page["data"]["items"][0]
    label = data["label"]
    assert item == {
        "item_key": str(first["id"]),
        "image_id": str(first["id"]),
        "job_id": data["job"]["id"],
        "filename": first["filename"],
        "s3_key": first["s3_key"],
        "width": 100,
        "height": 80,
        # These images are not in the shared pool, and nobody has the job
        "thumbnail_url": None,
        "annotated_by": None,
        "shapes": [
            {
                "id": str(data["polygons"][0]["id"]),
                "type": "polygon",
                "polygon": SQUARE,
                "label_id": str(label["id"]),
                "label_name": label["name"],
                "label_color": label["color"],
                "confidence": 0.5,
            },
            {
                "id": str(detection["id"]),
                "type": "bbox",
                "bbox": [0.2, 0.2, 0.6, 0.6],
                "label_id": str(label["id"]),
                "label_name": label["name"],
                "label_color": label["color"],
                "confidence": 0.9,
            },
        ],
    }
    assert page["data"]["items"][1]["item_key"] == str(second["id"])

    await vote(api, session, data["owner"], str(first["id"]))
    mine = (await api.get(url(session, "/queue"), headers=headers)).json()["data"]
    assert [i["item_key"] for i in mine["items"]] == [str(second["id"]), str(third["id"])]
    assert mine["remaining"] == 2
    # Another reviewer's queue is untouched by my verdict
    other = (
        await api.get(url(session, "/queue"), headers=annotator_of(world, data)["headers"])
    ).json()
    assert other["data"]["remaining"] == 3
    again = await api.get(
        url(session, "/queue"), params={"include_reviewed": True}, headers=headers
    )
    assert again.json()["data"]["remaining"] == 3
    everything = await api.get(
        url(session, "/queue"), params={"annotated_only": False}, headers=headers
    )
    assert str(bare["id"]) in [i["item_key"] for i in everything.json()["data"]["items"]]


async def test_queue_of_an_empty_session(api, world):
    owner = world.user("member")
    project = world.project(owner)
    job = world.job(world.task(project))
    session = world.insert(qc_sessions, project_id=project["id"], name="empty", job_id=job["id"])

    response = await api.get(url(session, "/queue"), headers=owner["headers"])

    assert response.json()["data"] == {"items": [], "remaining": 0, "mode": "instance"}


async def test_queue_limit_is_bounded(api, world):
    session = {"id": uuid.uuid4()}
    response = await api.get(
        url(session, "/queue"), params={"limit": 201}, headers=world.user()["headers"]
    )
    assert response.status_code == 422


async def test_roi_tiles(api, world):
    data = world.reviewable(images_count=1)
    frame = data["images"][0]
    label, other = data["label"], world.label(data["project"], color="#00FF00")
    sure = world.polygon(frame, other, confidence=0.95)
    unknown = world.polygon(frame, other, confidence=None)
    session = session_for(world, data, mode="roi")
    headers = data["owner"]["headers"]

    body = (await api.get(url(session, "/roi-tiles"), headers=headers)).json()

    assert body["message"] == "3 crop(s)"
    tiles = body["data"]["tiles"]
    ids = [str(sure["id"]), str(data["polygons"][0]["id"]), str(unknown["id"])]
    assert [t["item_key"] for t in tiles] == ids
    assert body["data"]["remaining"] == 3
    assert tiles[0] == {
        "item_key": ids[0],
        "image_id": str(frame["id"]),
        "filename": frame["filename"],
        "label_id": str(other["id"]),
        "label_name": other["name"],
        "label_color": "#00FF00",
        "confidence": 0.95,
        "crop_url": tiles[0]["crop_url"],
    }
    assert re.fullmatch(
        rf"/api/v1/qc/crop/{ids[0]}\?token=[\w-]+\.[\w-]+\.[\w-]+", tiles[0]["crop_url"]
    )
    assert body["data"]["classes"] == [
        {
            "label_id": str(other["id"]),
            "label_name": other["name"],
            "label_color": "#00FF00",
            "count": 2,
        },
        {
            "label_id": str(label["id"]),
            "label_name": label["name"],
            "label_color": label["color"],
            "count": 1,
        },
    ]

    await vote(api, session, data["owner"], ids[0])
    filtered = await api.get(
        url(session, "/roi-tiles"), params={"label_id": str(other["id"])}, headers=headers
    )
    assert [t["item_key"] for t in filtered.json()["data"]["tiles"]] == [ids[2]]
    assert filtered.json()["data"]["remaining"] == 1
    # Class counts describe the session, not this reviewer's filtered page
    assert filtered.json()["data"]["classes"] == body["data"]["classes"]
    reviewed = await api.get(
        url(session, "/roi-tiles"), params={"include_reviewed": True, "limit": 1}, headers=headers
    )
    assert reviewed.json()["data"]["remaining"] == 3
    assert [t["item_key"] for t in reviewed.json()["data"]["tiles"]] == [ids[0]]


@pytest.mark.parametrize(
    "geometry,status_code,message",
    [
        ({"polygon": None}, 422, "Annotation has no usable geometry"),
        ({"polygon": []}, 422, "Annotation has no usable geometry"),
        ({"polygon": SQUARE}, 404, "Source image not found: {key}"),
    ],
)
async def test_crop_of_unusable_annotations(api, world, geometry, status_code, message):
    from app.core.security import create_qc_crop_token

    data = world.reviewable(images_count=1)
    frame = data["images"][0]
    boxless = {
        "bbox_x_min": None,
        "bbox_y_min": None,
        "bbox_x_max": None,
        "bbox_y_max": None,
    }
    annotation = str(world.polygon(frame, data["label"], **(boxless | geometry))["id"])

    response = await api.get(
        f"/api/v1/qc/crop/{annotation}", params={"token": create_qc_crop_token(annotation)}
    )

    assert response.json() == error(status_code, message.format(key=frame["s3_key"]))


async def test_crop_of_a_vanished_annotation(api):
    from app.core.security import create_qc_crop_token

    annotation = str(uuid.uuid4())
    response = await api.get(
        f"/api/v1/qc/crop/{annotation}", params={"token": create_qc_crop_token(annotation)}
    )
    assert response.json() == error(404, "Annotation not found")


# ---------------------------------------------------------------------------
# Verdicts
# ---------------------------------------------------------------------------
async def test_verdicts_are_consolidated_per_item(api, world):
    data = world.reviewable()
    session = session_for(world, data, config={"replicas": 2, "agreement_threshold": 0.66})
    item = str(data["images"][0]["id"])
    second = annotator_of(world, data)

    first = await vote(api, session, data["owner"], item, "good", image_id=item, tag="blurry")
    split = await vote(api, session, second, item, "bad", image_id=item)

    assert first["message"] == "Recorded good"
    assert first["data"]["consolidated"] == {
        "item_key": item,
        "verdict": "good",
        "tag": "blurry",
        "n_votes": 1,
        "agreement": 1.0,
        "consensus": True,
        "settled": False,
        "votes": {str(data["owner"]["id"]): "good"},
    }
    assert split["data"]["consolidated"]["n_votes"] == 2
    assert split["data"]["consolidated"]["agreement"] == 0.5
    assert split["data"]["consolidated"]["consensus"] is False
    assert split["data"]["stats"]["reviewed"] == 1
    assert split["data"]["stats"]["avg_agreement"] == 0.5

    # Voting again replaces the vote instead of adding one
    changed = await vote(api, session, second, item, "good", image_id=item)
    assert changed["data"]["consolidated"]["n_votes"] == 2
    assert changed["data"]["consolidated"]["settled"] is True
    assert changed["data"]["consolidated"]["verdict"] == "good"
    stored = world.rows(qc_consolidated, qc_consolidated.c.session_id == session["id"])
    assert [(r["item_key"], r["verdict"], r["n_votes"]) for r in stored] == [(item, "good", 2)]


async def test_bulk_verdicts(api, world):
    data = world.reviewable(images_count=1)
    session = session_for(world, data, mode="roi")
    frame = str(data["images"][0]["id"])
    keys = [str(data["polygons"][0]["id"]), "crop-b"]

    response = await api.post(
        url(session, "/verdicts/bulk"),
        json={
            "items": [
                {"item_key": keys[0], "verdict": "bad", "image_id": frame, "tag": "a"},
                {"item_key": keys[1], "verdict": "good"},
                {"item_key": keys[0], "verdict": "refine", "note": "second thoughts"},
            ]
        },
        headers=data["owner"]["headers"],
    )

    body = response.json()
    assert body["message"] == "Recorded 3 verdict(s)"
    assert body["data"]["recorded"] == 3
    assert body["data"]["stats"]["by_verdict"] == {"refine": 1, "good": 1}
    rows = {
        r["item_key"]: r for r in world.rows(qc_verdicts, qc_verdicts.c.session_id == session["id"])
    }
    # The later vote wins, and the image the first one named is kept
    assert rows[keys[0]]["verdict"] == "refine"
    assert rows[keys[0]]["tag"] is None
    assert rows[keys[0]]["note"] == "second thoughts"
    assert str(rows[keys[0]]["image_id"]) == frame
    consolidated = {
        r["item_key"]: r
        for r in world.rows(qc_consolidated, qc_consolidated.c.session_id == session["id"])
    }
    assert str(consolidated[keys[0]]["image_id"]) == frame
    assert consolidated[keys[0]]["n_votes"] == 1
    assert consolidated[keys[1]]["image_id"] is None


@pytest.mark.parametrize("items", [[], [{"item_key": "a", "verdict": "great"}]])
async def test_bulk_verdicts_are_validated(api, world, items):
    response = await api.post(
        url({"id": uuid.uuid4()}, "/verdicts/bulk"),
        json={"items": items},
        headers=world.user()["headers"],
    )
    assert response.status_code == 422


async def test_undo(api, world):
    data = world.reviewable()
    session = session_for(world, data)
    item = str(data["images"][0]["id"])
    second = annotator_of(world, data)
    await vote(api, session, data["owner"], item, "good", image_id=item)
    await vote(api, session, second, item, "bad", image_id=item)

    async def undo(user):
        response = await api.post(
            url(session, "/undo"), json={"item_key": item}, headers=user["headers"]
        )
        assert response.json()["message"] == "Verdict withdrawn"
        return response.json()["data"]

    one_left = await undo(second)
    assert one_left["consolidated"]["votes"] == {str(data["owner"]["id"]): "good"}
    assert one_left["stats"]["reviewed"] == 1
    none_left = await undo(data["owner"])
    assert none_left["consolidated"] == {"item_key": item, "n_votes": 0, "verdict": None}
    assert none_left["stats"]["reviewed"] == 0
    assert world.count(qc_consolidated, qc_consolidated.c.session_id == session["id"]) == 0


async def test_refine_queue_and_manifest(api, world):
    data = world.reviewable()
    session = session_for(world, data, config={"replicas": 2})
    first, second = [str(i["id"]) for i in data["images"]]
    headers = data["owner"]["headers"]
    await vote(api, session, data["owner"], first, "refine", image_id=first)
    await vote(api, session, annotator_of(world, data), first, "refine", image_id=first)
    await vote(api, session, data["owner"], second, "good", image_id=second)

    refine = (await api.get(url(session, "/refine-queue"), headers=headers)).json()
    manifest = (await api.get(url(session, "/manifest"), headers=headers)).json()
    settled = await api.get(
        url(session, "/manifest"), params={"settled_only": True}, headers=headers
    )

    frame = data["images"][0]
    assert refine["message"] == "1 item(s) need refinement"
    assert refine["data"] == {
        "session": {"id": str(session["id"]), "name": "Review"},
        "items": [
            {
                "item_key": first,
                "image_id": first,
                "filename": frame["filename"],
                "s3_key": frame["s3_key"],
                "job_id": data["job"]["id"],
                "n_votes": 2,
                "agreement": 1.0,
            }
        ],
    }
    assert manifest["message"] == "2 entries"
    assert manifest["data"]["session"] == {
        "id": str(session["id"]),
        "name": "Review",
        "mode": "instance",
    }
    assert manifest["data"]["config"] == {"replicas": 2}
    entries = {e["item"]: e for e in manifest["data"]["entries"]}
    assert set(entries[first]) == {
        "item",
        "verdict",
        "tag",
        "n_votes",
        "agreement",
        "consensus",
        "settled",
        "votes",
    }
    assert entries[second]["settled"] is False
    assert manifest["data"]["refine"] == [first]
    assert [e["item"] for e in settled.json()["data"]["entries"]] == [first]


# ---------------------------------------------------------------------------
# Publish
# ---------------------------------------------------------------------------
async def test_publish_writes_the_manifest(api, world, bucket):
    data = world.reviewable()
    session = session_for(world, data, name="Night/shift", config={"replicas": 2})
    first, second = [str(i["id"]) for i in data["images"]]
    await vote(api, session, data["owner"], first, "refine", image_id=first)
    await vote(api, session, annotator_of(world, data), first, "refine", image_id=first)
    await vote(api, session, data["owner"], second, "good", image_id=second)
    connection = bucket_row(world, data)

    response = await api.post(
        url(session, "/publish"),
        json={"connection_id": str(connection["id"])},
        headers=data["owner"]["headers"],
    )

    key = f"qc/Night_shift-{session['id']}.json"
    body = response.json()
    assert body["message"] == "Published 2 verdict(s)"
    assert body["data"] == {
        "bucket": "results",
        "key": f"stored/{key}",
        "entries": 2,
        "counts": {"good": 1, "refine": 1, "bad": 0, "disputed": 0},
    }
    manifest = bucket[key]
    assert list(manifest) == ["session", "config", "generated_at", "counts", "entries", "refine"]
    assert manifest["session"] == {
        "id": str(session["id"]),
        "name": "Night/shift",
        "mode": "instance",
    }
    assert manifest["refine"] == [first]

    settled = await api.post(
        url(session, "/publish"),
        json={
            "connection_id": str(connection["id"]),
            "key": " /qc/a/b.json ",
            "settled_only": True,
        },
        headers=data["owner"]["headers"],
    )
    assert settled.json()["data"]["entries"] == 1
    assert settled.json()["data"]["key"] == "stored/qc/a/b.json"


async def test_the_manifest_file_is_what_publishing_writes(api, world, bucket):
    data = world.reviewable()
    session = session_for(world, data, name="Nacht/schicht é")
    first, second = [str(i["id"]) for i in data["images"]]
    await vote(api, session, data["owner"], first, "bad", image_id=first)
    await vote(api, session, data["owner"], second, "good", image_id=second)
    headers = data["owner"]["headers"]
    await api.post(
        url(session, "/publish"),
        json={"connection_id": str(bucket_row(world, data)["id"])},
        headers=headers,
    )

    response = await api.get(url(session, "/manifest/file"), headers=headers)

    [published] = bucket.values()
    downloaded = response.json()
    assert list(downloaded) == list(published)
    assert downloaded | {"generated_at": None} == published | {"generated_at": None}
    assert response.headers["content-disposition"] == (
        f"attachment; filename*=UTF-8''Nacht_schicht%20%C3%A9-{session['id']}.json"
    )


# ---------------------------------------------------------------------------
# Items by verdict
# ---------------------------------------------------------------------------
async def items_of(api, session, user, verdict, **params) -> dict:
    response = await api.get(
        url(session, "/items"), params={"verdict": verdict} | params, headers=user["headers"]
    )
    assert response.status_code == 200, response.text
    return response.json()["data"]


async def test_items_by_verdict_name_the_image_to_open(api, world):
    data = world.reviewable()
    session = session_for(world, data)
    first, second = [str(i["id"]) for i in data["images"]]
    # A client may leave the image out, and may even make up a key
    await vote(api, session, data["owner"], first, "bad")
    await vote(api, session, data["owner"], second, "refine", image_id=second)
    await vote(api, session, data["owner"], "not-an-id", "bad")

    bad = await items_of(api, session, data["owner"], "bad")
    page = await items_of(api, session, data["owner"], "bad", limit=1, offset=1)

    frame = data["images"][0]
    nothing = {"image_id": None, "job_id": None, "filename": None, "s3_key": None}
    unexplained = {"tag": None, "picture": None}
    assert bad == {
        "items": [
            {
                "item_key": first,
                "verdict": "bad",
                "image_id": first,
                "job_id": data["job"]["id"],
                "filename": frame["filename"],
                "s3_key": frame["s3_key"],
                "crop_url": None,
            }
            | unexplained,
            {"item_key": "not-an-id", "verdict": "bad", "crop_url": None} | nothing | unexplained,
        ],
        "total": 2,
        "reasons": [],
    }
    assert [i["item_key"] for i in page["items"]] == ["not-an-id"]
    assert page["total"] == 2
    refine = await items_of(api, session, data["owner"], "refine")
    assert [i["image_id"] for i in refine["items"]] == [second]
    assert await items_of(api, session, data["owner"], "disputed") == {
        "items": [],
        "total": 0,
        "reasons": [],
    }


async def test_items_by_verdict_of_a_crop_review_carry_the_crop_and_its_image(api, world):
    data = world.reviewable()
    session = session_for(world, data, mode="roi")
    frame = data["images"][0]
    polygon = world.polygon(frame, world.label(data["project"]))
    other = world.reviewable(images_count=1)
    elsewhere = other["polygons"][0]
    for item in (polygon, elsewhere):
        await vote(api, session, data["owner"], str(item["id"]), "bad")

    items = (await items_of(api, session, data["owner"], "bad"))["items"]

    assert items[0]["image_id"] == str(frame["id"])
    assert re.fullmatch(rf"/api/v1/qc/crop/{polygon['id']}\?token=\S+", items[0]["crop_url"])
    # A crop of another project is counted but not described
    assert items[1]["image_id"] is items[1]["filename"] is items[1]["crop_url"] is None


@pytest.mark.parametrize("path", ["publish", "sync"])
@pytest.mark.parametrize(
    "key", ["images/a.json", "qc/a.txt", "qc/../a.json", "qc//a.json", "qc/./a.json"]
)
async def test_manifest_key_must_stay_under_qc(api, world, bucket, path, key):
    data = world.reviewable()
    session = session_for(world, data)
    connection = bucket_row(world, data)

    response = await api.post(
        url(session, f"/{path}"),
        json={"connection_id": str(connection["id"]), "key": key},
        headers=data["owner"]["headers"],
    )

    assert response.json() == error(422, "Manifest key must be a .json object under 'qc/'")
    assert bucket == {}


@pytest.mark.parametrize("path", ["publish", "sync"])
async def test_failed_write_is_a_bare_502(api, world, monkeypatch, path):
    def fail(self, key, payload):
        raise RuntimeError("secret endpoint detail")

    monkeypatch.setattr(S3Service, "put_json", fail)
    data = world.reviewable()
    session = session_for(world, data)
    item = str(data["images"][0]["id"])
    await vote(api, session, data["owner"], item, image_id=item)
    connection = bucket_row(world, data)

    response = await api.post(
        url(session, f"/{path}"),
        json={"connection_id": str(connection["id"])},
        headers=data["owner"]["headers"],
    )

    assert response.json() == error(502, "Manifest write failed")
    # sync rolls back the tags it had applied
    assert world.row(images, data["images"][0]["id"])["qc_verdict"] is None


# ---------------------------------------------------------------------------
# Sync
# ---------------------------------------------------------------------------
async def test_sync_tags_images_moves_the_job_and_publishes(api, world, bucket):
    data = world.reviewable()
    session = session_for(world, data)
    first, second = data["images"]
    await vote(api, session, data["owner"], str(first["id"]), "good", image_id=str(first["id"]))
    await vote(api, session, data["owner"], str(second["id"]), "bad", image_id=str(second["id"]))
    await vote(api, session, data["owner"], "no-image", "bad")
    connection = bucket_row(world, data)

    response = await api.post(
        url(session, "/sync"),
        json={"job_status": "approved", "connection_id": str(connection["id"])},
        headers=data["owner"]["headers"],
    )

    key = f"qc/Review-{session['id']}.json"
    body = response.json()
    assert body["message"] == "Applied 2 verdict(s)"
    applied = {"mode": "instance", "tagged": 2, "relabelled": 0}
    job = {"id": data["job"]["id"], "status": "approved"}
    assert body["data"] == {
        "applied": applied,
        "job": job,
        "published": {"bucket": "results", "key": f"stored/{key}", "entries": 3},
    }
    assert world.row(images, first["id"])["qc_verdict"] == "good"
    assert world.row(images, second["id"])["qc_verdict"] == "bad"
    assert world.row(jobs, data["job"]["id"])["is_approved"] is True
    manifest = bucket[key]
    assert list(manifest) == [
        "session",
        "config",
        "generated_at",
        "applied",
        "job",
        "counts",
        "entries",
        "refine",
    ]
    assert (manifest["applied"], manifest["job"]) == (applied, job)


async def test_sync_without_options(api, world):
    data = world.reviewable()
    session = session_for(world, data, job_id=None)

    response = await api.post(
        url(session, "/sync"), json={"job_status": "approved"}, headers=data["owner"]["headers"]
    )

    assert response.json()["data"] == {
        "applied": {"mode": "instance", "tagged": 0, "relabelled": 0},
        "job": None,
        "published": None,
    }
    assert world.row(jobs, data["job"]["id"])["status"] == "review"


async def test_illegal_job_move_rolls_the_sync_back(api, world):
    data = world.reviewable()
    session = session_for(world, data)
    item = str(data["images"][0]["id"])
    await vote(api, session, data["owner"], item, image_id=item)

    response = await api.post(
        url(session, "/sync"), json={"job_status": "pending"}, headers=data["owner"]["headers"]
    )

    assert response.status_code == 400
    assert response.json()["message"].startswith("Cannot move job from 'review' to 'pending'")
    assert world.row(images, data["images"][0]["id"])["qc_verdict"] is None


@pytest.mark.parametrize("spelling", [str, lambda key: str(key).upper(), lambda key: key.hex])
async def test_a_review_does_not_let_an_annotator_relabel_an_approved_job(api, world, spelling):
    data = world.reviewable(images_count=1)
    annotator, right = annotator_of(world, data), world.label(data["project"])
    session = session_for(world, data, mode="roi", created_by=annotator["id"])
    outline = data["polygons"][0]
    item_key = spelling(outline["id"])
    await vote(api, session, annotator, item_key, "bad", corrected_label_id=str(right["id"]))
    world.execute(jobs.update().where(jobs.c.id == data["job"]["id"]).values(status="approved"))

    refused = await api.post(url(session, "/sync"), json={}, headers=annotator["headers"])
    assert refused.json() == error(409, APPROVED_IS_CLOSED)
    assert world.row(segmentations, outline["id"])["label_id"] == data["label"]["id"]

    allowed = await api.post(url(session, "/sync"), json={}, headers=data["owner"]["headers"])
    assert allowed.json()["data"]["applied"] == {"mode": "roi", "tagged": 1, "relabelled": 1}


async def test_roi_sync_relabels_and_keeps_the_original_label(api, world):
    data = world.reviewable(images_count=1)
    session = session_for(world, data, mode="roi")
    label, right = data["label"], world.label(data["project"])
    frame = data["images"][0]
    wrong = data["polygons"][0]
    confirmed = world.polygon(frame, label)
    corrected_before = world.polygon(frame, label, qc_original_label_id=right["id"])
    headers = data["owner"]["headers"]
    await vote(
        api, session, data["owner"], str(wrong["id"]), "bad", corrected_label_id=str(right["id"])
    )
    await vote(
        api, session, data["owner"], str(confirmed["id"]), corrected_label_id=str(label["id"])
    )
    await vote(
        api,
        session,
        data["owner"],
        str(corrected_before["id"]),
        corrected_label_id=str(right["id"]),
    )
    await vote(api, session, data["owner"], "not-a-uuid")
    await vote(api, session, data["owner"], str(uuid.uuid4()))

    response = await api.post(url(session, "/sync"), json={}, headers=headers)

    assert response.json()["data"]["applied"] == {"mode": "roi", "tagged": 3, "relabelled": 2}
    moved = world.row(segmentations, wrong["id"])
    assert (moved["label_id"], moved["qc_original_label_id"], moved["qc_verdict"]) == (
        right["id"],
        label["id"],
        "bad",
    )
    kept = world.row(segmentations, confirmed["id"])
    assert (kept["label_id"], kept["qc_original_label_id"], kept["qc_verdict"]) == (
        label["id"],
        None,
        "good",
    )
    earlier = world.row(segmentations, corrected_before["id"])
    assert (earlier["label_id"], earlier["qc_original_label_id"]) == (right["id"], right["id"])

    # Applying twice changes nothing further
    again = await api.post(url(session, "/sync"), json={}, headers=headers)
    assert again.json()["data"]["applied"] == {"mode": "roi", "tagged": 3, "relabelled": 0}
    assert world.work_of(data["owner"], data["job"]) == (0, 2, 0)
    assert world.row(segmentations, wrong["id"])["qc_original_label_id"] == label["id"]


# ---------------------------------------------------------------------------
# Query counts
# ---------------------------------------------------------------------------
async def statements_for(api, method, path, user, **kwargs) -> int:
    with recorded_statements() as statements:
        response = await api.request(method, path, headers=user["headers"], **kwargs)
    assert response.status_code == 200, response.text
    return len(statements)


async def test_session_list_queries_do_not_grow_with_the_number_of_sessions(api, world):
    data = world.reviewable()
    session_for(world, data)
    params = {"project_id": data["project"]["id"]}
    one = await statements_for(api, "GET", "/api/v1/qc/sessions", data["owner"], params=params)
    for _ in range(3):
        session_for(world, data)
    four = await statements_for(api, "GET", "/api/v1/qc/sessions", data["owner"], params=params)
    assert four == one


@pytest.mark.parametrize("mode", ["instance", "roi"])
async def test_verdict_and_sync_queries_do_not_grow_with_the_number_of_items(api, world, mode):
    async def measure(size):
        data = world.reviewable(images_count=size)
        session = session_for(world, data, mode=mode)
        rows = data["images"] if mode == "instance" else data["polygons"]
        right = str(world.label(data["project"])["id"])
        items = [
            {
                "item_key": str(row["id"]),
                "image_id": str(frame["id"]),
                "verdict": "good",
                "corrected_label_id": right,
            }
            for row, frame in zip(rows, data["images"])
        ]
        bulk = await statements_for(
            api, "POST", url(session, "/verdicts/bulk"), data["owner"], json={"items": items}
        )
        sync = await statements_for(api, "POST", url(session, "/sync"), data["owner"], json={})
        return bulk, sync

    assert await measure(5) == await measure(1)


# ---------------------------------------------------------------------------
# A session without a job covers its project, and only its project
# ---------------------------------------------------------------------------
async def test_project_wide_session_stays_inside_its_project(api, world):
    mine, theirs = world.reviewable(), world.reviewable()
    second_job = world.job(world.task(mine["project"]))
    extra = world.image(second_job, sequence_number=50)
    world.polygon(extra, mine["label"], confidence=0.1)
    session = session_for(world, mine, job_id=None)
    headers = mine["owner"]["headers"]
    own_images = {str(i["id"]) for i in [*mine["images"], extra]}

    detail = (await api.get(url(session), headers=headers)).json()["data"]
    listed = await api.get(
        "/api/v1/qc/sessions", params={"project_id": mine["project"]["id"]}, headers=headers
    )
    queue = (await api.get(url(session, "/queue"), headers=headers)).json()["data"]
    unannotated_too = await api.get(
        url(session, "/queue"), params={"annotated_only": False, "limit": 200}, headers=headers
    )
    tiles = (await api.get(url(session, "/roi-tiles"), headers=headers)).json()["data"]

    assert detail["total_items"] == 3
    assert [s["total_items"] for s in listed.json()["data"]] == [3]
    assert {i["item_key"] for i in queue["items"]} == own_images
    assert queue["remaining"] == 3
    assert {i["item_key"] for i in unannotated_too.json()["data"]["items"]} == own_images
    assert {t["image_id"] for t in tiles["tiles"]} == own_images
    assert [(c["label_id"], c["count"]) for c in tiles["classes"]] == [
        (str(mine["label"]["id"]), 3)
    ]
    assert theirs["project"]["id"] != mine["project"]["id"]


@pytest.mark.parametrize(
    "votes, expected",
    [
        # Who was outvoted does not choose the label
        ([("good", None), ("good", None), ("bad", "x")], None),
        ([("bad", "x"), ("bad", "x"), ("bad", "y")], "x"),
        ([("bad", "y"), ("bad", "x"), ("bad", "x")], "x"),
        # Nobody has a majority: the label stays
        ([("bad", "x"), ("bad", "y")], None),
        ([("bad", "x"), ("good", None)], None),
        ([("bad", "x"), ("bad", None)], "x"),
    ],
)
async def test_a_label_is_corrected_as_most_reviewers_say(api, world, votes, expected):
    data = world.reviewable(images_count=1)
    session = session_for(world, data, mode="roi", config={"replicas": 3, "max_votes": 3})
    names = {name: world.label(data["project"])["id"] for name in "xy"}
    (polygon,) = data["polygons"]
    for verdict, name in votes:
        extra = {"corrected_label_id": str(names[name])} if name else {}
        reviewer = annotator_of(world, data)
        await vote(api, session, reviewer, str(polygon["id"]), verdict, **extra)

    answer = await api.post(url(session, "/sync"), json={}, headers=data["owner"]["headers"])

    assert answer.json()["data"]["applied"]["relabelled"] == (1 if expected else 0)
    after = world.row(segmentations, polygon["id"])
    assert after["label_id"] == names.get(expected, data["label"]["id"])
