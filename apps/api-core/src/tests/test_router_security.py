"""The three security boundaries that run through these routers: QC crop tokens, storage connection access and admin-only actions."""

import re
import uuid
from datetime import timedelta
from pathlib import Path

import pytest
from PIL import Image

from app.config import settings
from app.core.security import create_access_token, create_qc_crop_token, create_refresh_token
from app.models.annotation import segmentations
from app.models.image import images
from app.models.job import jobs
from app.models.project import project_members, projects
from app.models.qc import qc_consolidated, qc_sessions, qc_verdicts
from app.models.storage import storage_connections
from app.models.user import users
from app.services.roi_crop import roi_crop_service
from app.services.storage_s3 import S3Service, encrypt_secret
from tests.router_support import World, error, http_client

BAD_TOKEN = error(403, "Invalid or expired crop token")
NOT_FOUND = error(404, "Storage connection not found")


@pytest.fixture(scope="module")
def world(db_engine):
    return World(db_engine)


@pytest.fixture
async def api(db_engine):
    async for client in http_client(db_engine):
        yield client


@pytest.fixture
def share(tmp_path, monkeypatch):
    """A file share and crop cache private to the test."""
    root = tmp_path / "share"
    root.mkdir()
    monkeypatch.setattr(settings, "SHARE_ROOT", root)
    monkeypatch.setattr(roi_crop_service, "cache_dir", tmp_path / "crops")
    monkeypatch.setattr(roi_crop_service, "_cache_dir_ready", False)
    return root


def crop_fixture(world, share) -> dict:
    data = world.reviewable(images_count=1)
    path = share / data["images"][0]["s3_key"]
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", (100, 80), (200, 30, 30)).save(path)
    return data


# ---------------------------------------------------------------------------
# QC crops
# ---------------------------------------------------------------------------
@pytest.mark.parametrize("exists", [True, False], ids=["existing", "unknown"])
async def test_crop_refuses_every_bad_token_the_same_way(api, world, share, exists):
    data = crop_fixture(world, share)
    annotation = str(data["polygons"][0]["id"]) if exists else str(uuid.uuid4())
    bad_tokens = {
        "missing": None,
        "empty": "",
        "malformed": "not-a-token",
        "expired": create_qc_crop_token(annotation, expires_delta=timedelta(seconds=-1)),
        "other annotation": create_qc_crop_token(str(uuid.uuid4())),
        # `sub` matches, so only the type claim tells these apart from a crop token
        "access token": create_access_token({"sub": annotation}),
        "refresh token": create_refresh_token({"sub": annotation}),
    }
    for name, token in bad_tokens.items():
        params = {} if token is None else {"token": token}
        # A signed-in admin gets no further without the token than anyone else
        response = await api.get(
            f"/api/v1/qc/crop/{annotation}", params=params, headers=world.user("admin")["headers"]
        )
        assert (response.status_code, response.json()) == (403, BAD_TOKEN), name


async def test_crop_serves_the_image_to_a_valid_token_without_a_session(api, world, share):
    data = crop_fixture(world, share)
    annotation = str(data["polygons"][0]["id"])

    response = await api.get(
        f"/api/v1/qc/crop/{annotation}", params={"token": create_qc_crop_token(annotation)}
    )

    assert response.status_code == 200
    assert response.headers["content-type"] == "image/jpeg"
    assert response.headers["cache-control"] == "private, max-age=900"
    assert response.content[:3] == b"\xff\xd8\xff"


async def test_crop_url_from_roi_tiles_opens_only_its_own_crop(api, world, share):
    data = crop_fixture(world, share)
    session = world.insert(
        qc_sessions, project_id=data["project"]["id"], name="s", job_id=data["job"]["id"]
    )
    tiles = await api.get(
        f"/api/v1/qc/sessions/{session['id']}/roi-tiles", headers=data["owner"]["headers"]
    )
    url = tiles.json()["data"]["tiles"][0]["crop_url"]

    assert (await api.get(url)).status_code == 200
    other = url.replace(str(data["polygons"][0]["id"]), str(uuid.uuid4()))
    assert (await api.get(other)).json() == BAD_TOKEN


async def test_crop_never_reads_outside_the_share(api, world, share):
    data = world.reviewable(images_count=1)
    Image.new("RGB", (100, 80)).save(share.parent / "private.png")
    frame = data["images"][0]
    world.execute(images.update().where(images.c.id == frame["id"]).values(s3_key="../private.png"))
    annotation = str(data["polygons"][0]["id"])

    response = await api.get(
        f"/api/v1/qc/crop/{annotation}", params={"token": create_qc_crop_token(annotation)}
    )

    assert response.status_code == 404


async def test_crop_follows_an_edit_of_the_annotation(api, world, share):
    data = crop_fixture(world, share)
    polygon = data["polygons"][0]
    annotation = str(polygon["id"])
    url = f"/api/v1/qc/crop/{annotation}?token={create_qc_crop_token(annotation)}"
    before = (await api.get(url)).content

    world.execute(
        segmentations.update()
        .where(segmentations.c.id == polygon["id"])
        .values(bbox_x_max=0.9, bbox_y_max=0.9)
    )
    after = (await api.get(url)).content

    assert after != before
    assert (await api.get(url)).content == after


# ---------------------------------------------------------------------------
# Storage connections
# ---------------------------------------------------------------------------
@pytest.fixture
def bucket(monkeypatch):
    """Stands in for S3: records manifest writes and never touches the network."""
    written = []
    monkeypatch.setattr(S3Service, "check", lambda self: (True, "Bucket reachable"))
    monkeypatch.setattr(
        S3Service, "put_json", lambda self, key, payload: written.append((key, payload)) or key
    )
    monkeypatch.setattr(S3Service, "list_prefixes", lambda self, under="": [])
    monkeypatch.setattr(S3Service, "list_objects", lambda self, *args: [])
    return written


def storage_world(world) -> dict:
    data = world.reviewable(images_count=1)
    data["viewer"] = world.user()
    data["maintainer"] = world.user()
    # Owns a project of their own, with a QC session in it, and has nothing to do with this one
    elsewhere = world.reviewable(images_count=1)
    data["outsider"] = elsewhere["owner"]
    data["outsider_session"] = world.insert(
        qc_sessions,
        project_id=elsewhere["project"]["id"],
        name="s",
        job_id=elsewhere["job"]["id"],
    )
    world.member(data["project"], data["viewer"], "viewer")
    world.member(data["project"], data["maintainer"], "maintainer")
    values = {"bucket": "b", "access_key": "ak", "secret_key": encrypt_secret("sk")}
    data["private"] = world.insert(
        storage_connections, name=uuid.uuid4().hex, created_by=data["owner"]["id"], **values
    )
    data["shared"] = world.insert(
        storage_connections,
        name=uuid.uuid4().hex,
        created_by=data["owner"]["id"],
        project_id=data["project"]["id"],
        **values,
    )
    data["session"] = world.insert(
        qc_sessions, project_id=data["project"]["id"], name="s", job_id=data["job"]["id"]
    )
    return data


def connection_requests(data: dict, connection_id: str, session_key: str = "session") -> dict:
    """Every endpoint that takes a connection id."""
    session = f"/api/v1/qc/sessions/{data[session_key]['id']}"
    base = f"/api/v1/storage/connections/{connection_id}"
    return {
        "delete": ("DELETE", base, None),
        "check": ("POST", f"{base}/check", None),
        "browse": ("GET", f"{base}/browse", None),
        "publish": ("POST", f"{session}/publish", {"connection_id": connection_id}),
        "sync": ("POST", f"{session}/sync", {"connection_id": connection_id}),
    }


@pytest.mark.parametrize("endpoint", ["delete", "check", "browse", "publish", "sync"])
async def test_a_connection_out_of_reach_looks_exactly_like_a_missing_one(
    api, world, bucket, endpoint
):
    data = storage_world(world)
    unknown = str(uuid.uuid4())
    cases = [
        (data["outsider"], unknown, "outsider_session"),
        (data["outsider"], str(data["private"]["id"]), "outsider_session"),
        (data["outsider"], str(data["shared"]["id"]), "outsider_session"),
        # A project member does not reach a connection outside the project
        (data["maintainer"], str(data["private"]["id"]), "session"),
    ]
    for user, connection_id, session_key in cases:
        method, url, body = connection_requests(data, connection_id, session_key)[endpoint]
        response = await api.request(method, url, json=body, headers=user["headers"])
        assert (response.status_code, response.json()) == (404, NOT_FOUND)
    assert bucket == []
    assert world.count(storage_connections, storage_connections.c.id == data["private"]["id"]) == 1


async def test_viewer_member_may_look_but_not_delete_a_project_connection(api, world, bucket):
    data = storage_world(world)
    requests = connection_requests(data, str(data["shared"]["id"]))

    for name in ("check", "browse"):
        method, url, body = requests[name]
        response = await api.request(method, url, json=body, headers=data["viewer"]["headers"])
        assert response.status_code == 200, (name, response.text)
    method, url, _ = requests["delete"]
    response = await api.request(method, url, headers=data["viewer"]["headers"])

    assert (response.status_code, response.json()) == (404, NOT_FOUND)
    assert world.count(storage_connections, storage_connections.c.id == data["shared"]["id"]) == 1


async def test_a_maintainer_publishes_to_a_project_connection(api, world, bucket):
    data = storage_world(world)
    requests = connection_requests(data, str(data["shared"]["id"]))

    for name in ("publish", "sync"):
        method, url, body = requests[name]
        response = await api.request(method, url, json=body, headers=data["maintainer"]["headers"])
        assert response.status_code == 200, (name, response.text)
    assert len(bucket) == 2


async def test_refused_sync_leaves_no_trace(api, world, bucket):
    data = storage_world(world)
    session_id = data["session"]["id"]
    item = str(data["images"][0]["id"])
    judged = await api.post(
        f"/api/v1/qc/sessions/{session_id}/verdict",
        json={"item_key": item, "verdict": "good", "image_id": item},
        headers=data["maintainer"]["headers"],
    )
    assert judged.status_code == 200, judged.text

    response = await api.post(
        f"/api/v1/qc/sessions/{session_id}/sync",
        json={"connection_id": str(data["private"]["id"]), "job_status": "approved"},
        headers=data["maintainer"]["headers"],
    )

    assert (response.status_code, response.json()) == (404, NOT_FOUND)
    assert world.row(images, data["images"][0]["id"])["qc_verdict"] is None
    assert world.row(jobs, data["job"]["id"])["status"] == "review"


async def test_a_refused_connection_is_reported_before_a_bad_key(api, world, bucket):
    data = storage_world(world)
    session = f"/api/v1/qc/sessions/{data['session']['id']}"
    for path in ("publish", "sync"):
        response = await api.post(
            f"{session}/{path}",
            json={"connection_id": str(data["private"]["id"]), "key": "../escape"},
            headers=data["maintainer"]["headers"],
        )
        assert (response.status_code, response.json()) == (404, NOT_FOUND)


def test_only_the_storage_repository_queries_the_connections_table():
    app_dir = Path(__file__).parents[1] / "app"
    # Importing the table object, or naming it in raw SQL, is what a query elsewhere would need
    reaches_table = re.compile(
        r"from app\.models(\.storage)? import (\([^)]*|[^\n(]*)\bstorage_connections\b"
        r"|\b(FROM|JOIN|INTO|UPDATE) storage_connections\b"
    )
    found = {
        str(path.relative_to(app_dir))
        for path in app_dir.rglob("*.py")
        if reaches_table.search(path.read_text())
    }
    assert found == {"models/__init__.py", "repositories/storage.py"}


# ---------------------------------------------------------------------------
# Admin-only actions
# ---------------------------------------------------------------------------
def admin_requests(user_id, project_id, task_id) -> list:
    admin = "/api/v1/admin/users"
    return [
        ("GET", admin, None),
        ("PATCH", f"{admin}/{user_id}/role", {"role": "admin"}),
        ("PATCH", f"{admin}/{user_id}/active", {"is_active": False}),
        ("DELETE", f"{admin}/{user_id}", None),
        ("GET", f"{admin}/{user_id}/activity", None),
        ("POST", f"/api/v1/projects/{project_id}/archive", None),
        ("POST", f"/api/v1/projects/{project_id}/unarchive", None),
        ("DELETE", f"/api/v1/projects/{project_id}", None),
        ("POST", f"/api/v1/tasks/{task_id}/archive", None),
        ("POST", f"/api/v1/tasks/{task_id}/unarchive", None),
        ("DELETE", f"/api/v1/tasks/{task_id}", None),
    ]


@pytest.mark.parametrize("role", ["member", "annotator"])
async def test_admin_actions_refuse_everyone_else(api, world, role):
    user = world.user(role)
    project = world.project(user, is_archived=True)
    task = world.task(project, is_archived=True)

    for method, url, body in admin_requests(user["id"], project["id"], task["id"]):
        response = await api.request(method, url, json=body, headers=user["headers"])
        assert (response.status_code, response.json()) == (403, error(403, "Admin access required"))

    assert world.row(users, user["id"])["role"] == role
    assert world.row(projects, project["id"])["is_archived"] is True


async def test_admin_actions_need_a_live_session(api, world):
    inactive = world.user("admin", is_active=False)
    for method, url, body in admin_requests(uuid.uuid4(), 1, 1):
        anonymous = await api.request(method, url, json=body)
        deactivated = await api.request(method, url, json=body, headers=inactive["headers"])
        assert anonymous.status_code == 401
        assert deactivated.json() == error(403, "Account is deactivated")


async def test_admin_cannot_lock_themself_out(api, world):
    admin = world.user("admin")
    base = f"/api/v1/admin/users/{admin['id']}"
    cases = [
        ("PATCH", f"{base}/role", {"role": "member"}, "Cannot remove your own admin role"),
        ("PATCH", f"{base}/active", {"is_active": False}, "Cannot deactivate your own account"),
        ("DELETE", base, None, "Cannot delete your own account"),
    ]
    for method, url, body, message in cases:
        response = await api.request(method, url, json=body, headers=admin["headers"])
        assert (response.status_code, response.json()) == (400, error(400, message))

    row = world.row(users, admin["id"])
    assert (row["role"], row["is_active"]) == ("admin", True)


async def test_verdict_tables_stay_empty_when_nobody_is_signed_in(api, world):
    data = world.reviewable(images_count=1)
    session = world.insert(qc_sessions, project_id=data["project"]["id"], name="s")
    response = await api.post(
        f"/api/v1/qc/sessions/{session['id']}/verdict", json={"item_key": "x", "verdict": "good"}
    )
    assert response.status_code == 401
    assert world.count(qc_verdicts, qc_verdicts.c.session_id == session["id"]) == 0
    assert world.count(qc_consolidated, qc_consolidated.c.session_id == session["id"]) == 0


# ---------------------------------------------------------------------------
# Job images a browser keeps
# ---------------------------------------------------------------------------
@pytest.mark.parametrize("kind", ["file", "thumbnail"])
async def test_a_kept_job_image_is_asked_for_each_time(api, world, share, monkeypatch, kind):
    """The browser may keep the picture, but the server decides on every request who gets it."""
    monkeypatch.setattr(settings, "SHARE_THUMBNAIL_CACHE_DIR", share.parent / "thumbnails")
    data = crop_fixture(world, share)
    member = world.user()
    membership = world.member(data["project"], member)
    url = f"/api/v1/jobs/{data['job']['id']}/images/{data['images'][0]['id']}/{kind}"
    first = await api.get(url, headers=member["headers"])
    assert first.status_code == 200
    assert first.headers["cache-control"] == "private, no-cache"

    known = member["headers"] | {"If-None-Match": first.headers["etag"]}
    again = await api.get(url, headers=known)
    assert (again.status_code, again.content) == (304, b"")
    assert again.headers["cache-control"] == "private, no-cache"

    world.execute(project_members.delete().where(project_members.c.id == membership["id"]))
    assert (await api.get(url, headers=known)).status_code == 403
