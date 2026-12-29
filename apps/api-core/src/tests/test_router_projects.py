"""Behaviour of the project, label, member and activity endpoints."""

import uuid
from datetime import datetime, timedelta, timezone

import pytest

from app.models.activity import project_activity
from app.models.data_management import tag_categories
from app.models.project import labels, project_members, projects
from tests.router_support import World, error, http_client

PROJECT_FIELDS = {
    "id",
    "name",
    "slug",
    "description",
    "readme",
    "annotation_types",
    "owner_id",
    "storage_prefix",
    "is_archived",
    "allowed_model_ids",
    "tags",
    "created_at",
    "updated_at",
}
ROLES = ["outsider", "viewer", "annotator", "maintainer", "owner", "admin"]
NO_ACCESS = "You don't have access to this project"


@pytest.fixture(scope="module")
def world(db_engine):
    return World(db_engine)


@pytest.fixture
async def api(db_engine):
    async for client in http_client(db_engine):
        yield client


def refusal(role: str, required: str) -> str | None:
    """The 403 message a role gets from an endpoint needing `required`, or None when allowed."""
    order = ["viewer", "annotator", "maintainer", "owner"]
    if role == "admin":
        return None
    if role == "outsider":
        return NO_ACCESS
    if order.index(role) < order.index(required):
        return f"This action requires at least '{required}' role"
    return None


# ---------------------------------------------------------------------------
# Permissions
# ---------------------------------------------------------------------------
ENDPOINTS = [
    ("GET", "", None, "viewer"),
    ("PATCH", "", {}, "maintainer"),
    ("GET", "/labels", None, "viewer"),
    ("POST", "/labels", {"name": "new"}, "maintainer"),
    ("PATCH", "/labels/{label}", {"color": "#112233"}, "maintainer"),
    ("DELETE", "/labels/{label}", None, "maintainer"),
    ("GET", "/members", None, "viewer"),
    ("GET", "/available-users", None, "maintainer"),
    ("POST", "/members", {"user_id": "{spare}"}, "owner"),
    ("PATCH", "/members/{member}", {"role": "viewer"}, "owner"),
    ("DELETE", "/members/{member}", None, "owner"),
    ("GET", "/activity", None, "viewer"),
    (
        "POST",
        "/activity",
        {"entity_type": "task", "entity_id": str(uuid.uuid4()), "action": "created"},
        "annotator",
    ),
]


@pytest.mark.parametrize("role", ROLES)
@pytest.mark.parametrize(
    "method,suffix,body,required", ENDPOINTS, ids=[f"{m} {s or '/'}" for m, s, _, _ in ENDPOINTS]
)
async def test_permissions_by_project_role(api, world, method, suffix, body, required, role):
    team = world.team()
    project = team["project"]
    spare = world.user()
    ids = {
        "label": world.label(project)["id"],
        "member": world.member(project, world.user(), "annotator")["id"],
        "spare": spare["id"],
    }
    if body:
        body = {k: v.format(**ids) if k == "user_id" else v for k, v in body.items()}

    response = await api.request(
        method,
        f"/api/v1/projects/{project['id']}{suffix.format(**ids)}",
        json=body,
        headers=team[role]["headers"],
    )

    message = refusal(role, required)
    if message:
        assert response.json() == error(403, message)
    else:
        assert response.status_code == 200, response.text


@pytest.mark.parametrize("method,suffix,body,required", ENDPOINTS)
async def test_unknown_project(api, world, method, suffix, body, required):
    if body:
        body = {k: str(uuid.uuid4()) if k == "user_id" else v for k, v in body.items()}
    url = f"/api/v1/projects/999999{suffix.format(label=uuid.uuid4(), member=uuid.uuid4())}"
    response = await api.request(method, url, json=body, headers=world.user("admin")["headers"])
    assert response.json() == error(404, "Project not found")


# ---------------------------------------------------------------------------
# Projects
# ---------------------------------------------------------------------------
async def test_list_projects_shows_own_and_joined_ones(api, world):
    user = world.user("member")
    old = datetime(2020, 1, 1, tzinfo=timezone.utc)
    owned = world.project(user, created_at=old)
    joined = world.project(world.user("member"), created_at=old + timedelta(days=1))
    archived = world.project(user, is_archived=True, created_at=old + timedelta(days=2))
    world.member(joined, user, "viewer")
    world.member(owned, user, "maintainer")  # owned and joined is still listed once
    world.project(world.user("member"))  # somebody else's

    body = (await api.get("/api/v1/projects", headers=user["headers"])).json()
    everything = await api.get(
        "/api/v1/projects", params={"include_archived": True}, headers=user["headers"]
    )

    assert body["message"] == "Found 2 project(s)"
    assert [p["id"] for p in body["data"]] == [joined["id"], owned["id"]]
    assert set(body["data"][0]) == PROJECT_FIELDS
    assert [p["id"] for p in everything.json()["data"]] == [
        archived["id"],
        joined["id"],
        owned["id"],
    ]
    # Being an admin does not put other people's projects in the list
    admin = await api.get("/api/v1/projects", headers=world.user("admin")["headers"])
    assert admin.json()["data"] == []


@pytest.mark.parametrize("role", ["member", "admin"])
async def test_create_project(api, world, role):
    user = world.user(role)
    slug = f"new-{uuid.uuid4().hex}"

    response = await api.post(
        "/api/v1/projects", json={"name": "New", "slug": slug}, headers=user["headers"]
    )

    assert response.status_code == 200
    body = response.json()
    assert (body["message"], body["status_code"]) == ("Project created successfully", 201)
    created = body["data"]
    assert set(created) == PROJECT_FIELDS
    assert (created["slug"], created["owner_id"]) == (slug, str(user["id"]))
    assert created["annotation_types"] == ["classification"]
    members = world.rows(project_members, project_members.c.project_id == created["id"])
    assert [(m["user_id"], m["role"]) for m in members] == [(user["id"], "maintainer")]
    categories = world.rows(tag_categories, tag_categories.c.project_id == created["id"])
    assert [(c["name"], c["display_name"], c["color"], c["sidebar_order"]) for c in categories] == [
        ("uncategorized", "Uncategorized", "#9CA3AF", -1)
    ]
    assert world.count(project_activity, project_activity.c.project_id == created["id"]) == 0


async def test_annotators_may_not_create_projects(api, world):
    response = await api.post(
        "/api/v1/projects",
        json={"name": "No", "slug": "no-way"},
        headers=world.user("annotator")["headers"],
    )
    assert response.json() == error(403, "Only admins and members can create projects")
    assert world.count(projects, projects.c.slug == "no-way") == 0


async def test_duplicate_slug(api, world):
    user = world.user("member")
    taken = world.project(user)
    response = await api.post(
        "/api/v1/projects", json={"name": "x", "slug": taken["slug"]}, headers=user["headers"]
    )
    assert response.json() == error(400, f"Project with slug '{taken['slug']}' already exists")


async def test_project_detail(api, world):
    team = world.team()
    project = team["project"]
    b = world.label(project, "b")
    a = world.label(project, "a")
    world.task(project)
    world.task(project, is_archived=True)

    body = (
        await api.get(f"/api/v1/projects/{project['id']}", headers=team["viewer"]["headers"])
    ).json()

    assert body["message"] == "Project retrieved successfully"
    data = body["data"]
    assert set(data) == PROJECT_FIELDS | {"labels", "member_count", "task_count", "user_role"}
    assert [lb["id"] for lb in data["labels"]] == [str(a["id"]), str(b["id"])]
    assert (data["member_count"], data["task_count"], data["user_role"]) == (3, 2, "viewer")
    for name, role in [("owner", "owner"), ("admin", "owner"), ("maintainer", "maintainer")]:
        seen = await api.get(f"/api/v1/projects/{project['id']}", headers=team[name]["headers"])
        assert seen.json()["data"]["user_role"] == role


async def test_update_project(api, world):
    team = world.team()
    url = f"/api/v1/projects/{team['project']['id']}"
    headers = team["maintainer"]["headers"]

    unchanged = (await api.patch(url, json={}, headers=headers)).json()
    changed = (await api.patch(url, json={"name": "Renamed"}, headers=headers)).json()

    assert unchanged["message"] == "No changes"
    assert set(unchanged["data"]) == PROJECT_FIELDS
    assert changed["message"] == "Project updated successfully"
    assert changed["data"]["name"] == "Renamed"
    assert changed["data"]["updated_at"] > unchanged["data"]["updated_at"]


async def test_tags_are_tidied_and_leave_the_last_change_alone(api, world):
    team = world.team()
    url = f"/api/v1/projects/{team['project']['id']}"
    headers = team["maintainer"]["headers"]
    before = (await api.get(url, headers=headers)).json()["data"]
    assert before["tags"] == []

    tags = ["  Night ", "night", "", "client   A"]
    changed = (await api.patch(url, json={"tags": tags}, headers=headers)).json()["data"]
    assert changed["tags"] == ["Night", "client A"]
    assert changed["updated_at"] == before["updated_at"]

    # Everybody in the project sees the same ones
    listed = (await api.get("/api/v1/projects", headers=team["viewer"]["headers"])).json()["data"]
    assert [project["tags"] for project in listed] == [["Night", "client A"]]
    assert (await api.patch(url, json={"tags": []}, headers=headers)).json()["data"]["tags"] == []


@pytest.mark.parametrize(
    "tags",
    [None, ["x" * 41], [f"tag {number}" for number in range(11)]],
    ids=["null", "long", "many"],
)
async def test_tags_that_do_not_fit_are_refused(api, world, tags):
    team = world.team()
    response = await api.patch(
        f"/api/v1/projects/{team['project']['id']}",
        json={"tags": tags},
        headers=team["owner"]["headers"],
    )
    assert response.status_code == 422, response.text


async def test_archive_unarchive_delete(api, world):
    team = world.team()
    project_id = team["project"]["id"]
    url = f"/api/v1/projects/{project_id}"
    headers = team["admin"]["headers"]

    early = await api.delete(url, headers=headers)
    assert early.json() == error(400, "Project must be archived before deletion")
    archived = (await api.post(f"{url}/archive", headers=headers)).json()
    assert (archived["message"], archived["data"]["is_archived"]) == (
        "Project archived successfully",
        True,
    )
    back = (await api.post(f"{url}/unarchive", headers=headers)).json()
    assert (back["message"], back["data"]["is_archived"]) == (
        "Project unarchived successfully",
        False,
    )
    await api.post(f"{url}/archive", headers=headers)
    gone = (await api.delete(url, headers=headers)).json()
    assert (gone["data"], gone["message"]) == ({"deleted": True}, "Project deleted successfully")
    assert world.row(projects, project_id) is None
    for method, path in [("POST", "/archive"), ("POST", "/unarchive"), ("DELETE", "")]:
        response = await api.request(method, url + path, headers=headers)
        assert response.json() == error(404, "Project not found")


# ---------------------------------------------------------------------------
# Labels
# ---------------------------------------------------------------------------
async def test_labels(api, world):
    team = world.team()
    url = f"/api/v1/projects/{team['project']['id']}/labels"
    headers = team["maintainer"]["headers"]

    created = (await api.post(url, json={"name": "cat"}, headers=headers)).json()
    assert (created["message"], created["status_code"]) == ("Label created successfully", 201)
    label = created["data"]
    assert set(label) == {
        "id",
        "project_id",
        "name",
        "color",
        "parent_id",
        "hotkey",
        "applicable_types",
        "attributes_schema",
        "created_at",
    }
    duplicate = await api.post(url, json={"name": "cat"}, headers=headers)
    assert duplicate.json() == error(400, "Label 'cat' already exists in this project")

    listed = (await api.get(url, headers=headers)).json()
    assert (listed["message"], listed["data"]) == ("Found 1 label(s)", [label])

    same = (await api.patch(f"{url}/{label['id']}", json={}, headers=headers)).json()
    assert (same["message"], same["data"]) == ("No changes", label)
    changed = await api.patch(f"{url}/{label['id']}", json={"name": "dog"}, headers=headers)
    assert changed.json()["message"] == "Label updated successfully"
    assert changed.json()["data"]["name"] == "dog"

    deleted = (await api.delete(f"{url}/{label['id']}", headers=headers)).json()
    assert (deleted["data"], deleted["message"]) == ({"deleted": True}, "Label deleted")
    assert world.count(labels, labels.c.id == label["id"]) == 0


async def test_renaming_a_label_onto_another_is_refused_like_creating_it(api, world):
    team = world.team()
    project = team["project"]
    world.label(project, "cat")
    dog = world.label(project, "dog")

    response = await api.patch(
        f"/api/v1/projects/{project['id']}/labels/{dog['id']}",
        json={"name": "cat"},
        headers=team["owner"]["headers"],
    )

    assert response.json() == error(400, "Label 'cat' already exists in this project")
    assert world.row(labels, dog["id"])["name"] == "dog"


@pytest.mark.parametrize("method", ["PATCH", "DELETE"])
async def test_label_of_another_project_is_not_found(api, world, method):
    team = world.team()
    foreign = world.label(world.project(world.user("member")))
    for label_id in (foreign["id"], uuid.uuid4()):
        response = await api.request(
            method,
            f"/api/v1/projects/{team['project']['id']}/labels/{label_id}",
            json={"name": "x"},
            headers=team["owner"]["headers"],
        )
        assert response.json() == error(404, "Label not found")
    assert world.row(labels, foreign["id"])["name"] == foreign["name"]


# ---------------------------------------------------------------------------
# Members
# ---------------------------------------------------------------------------
async def test_list_members_with_user_info_in_joining_order(api, world):
    owner = world.user("member")
    project = world.project(owner)
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    late, early = world.user(), world.user(deleted_at=start, is_active=False)
    world.member(project, late, "viewer", created_at=start + timedelta(days=1))
    world.member(project, early, "annotator", created_at=start, allowed_task_ids=[3])

    body = (
        await api.get(f"/api/v1/projects/{project['id']}/members", headers=owner["headers"])
    ).json()

    assert body["message"] == "Found 2 member(s)"
    assert [m["user_id"] for m in body["data"]] == [str(early["id"]), str(late["id"])]
    first = body["data"][0]
    assert set(first) == {
        "id",
        "project_id",
        "user_id",
        "role",
        "allowed_task_ids",
        "allowed_job_ids",
        "created_at",
        "updated_at",
        "user",
    }
    assert first["allowed_task_ids"] == [3]
    assert first["user"] == {
        "email": early["email"],
        "username": early["username"],
        "full_name": early["full_name"],
    }


async def test_available_users_are_active_non_members(api, world):
    team = world.team()
    free = world.user(full_name="Aaa Free", username=f"zz{uuid.uuid4().hex[:8]}")
    first = world.user(full_name="Aaa Free", username=f"aa{uuid.uuid4().hex[:8]}")
    gone = world.user(is_active=False)
    deleted = world.user(deleted_at=datetime.now(timezone.utc))

    body = (
        await api.get(
            f"/api/v1/projects/{team['project']['id']}/available-users",
            headers=team["maintainer"]["headers"],
        )
    ).json()

    ids = [u["id"] for u in body["data"]]
    assert body["message"] == f"Found {len(ids)} available user(s)"
    assert ids[:2] == [str(first["id"]), str(free["id"])]
    assert str(team["owner"]["id"]) in ids  # the owner has no membership row
    excluded = [gone["id"], deleted["id"], team["viewer"]["id"]]
    assert not {str(i) for i in excluded} & set(ids)
    assert set(body["data"][0]) == {"id", "email", "username", "full_name"}


async def test_add_update_and_remove_a_member(api, world):
    team = world.team()
    url = f"/api/v1/projects/{team['project']['id']}/members"
    headers = team["owner"]["headers"]
    user = world.user()

    added = (await api.post(url, json={"user_id": str(user["id"])}, headers=headers)).json()
    assert (added["message"], added["status_code"]) == ("Member added successfully", 201)
    member = added["data"]
    assert (member["role"], member["user"]) == ("annotator", None)
    again = await api.post(url, json={"user_id": str(user["id"])}, headers=headers)
    assert again.json() == error(400, "User is already a member of this project")

    member_url = f"{url}/{member['id']}"
    same = (await api.patch(member_url, json={}, headers=headers)).json()
    assert (same["message"], same["data"]) == ("No changes", member)
    changed = (
        await api.patch(
            member_url, json={"role": "viewer", "allowed_job_ids": [1]}, headers=headers
        )
    ).json()
    assert changed["message"] == "Member updated successfully"
    assert (changed["data"]["role"], changed["data"]["allowed_job_ids"]) == ("viewer", [1])
    assert changed["data"]["updated_at"] > member["updated_at"]

    removed = (await api.delete(member_url, headers=headers)).json()
    assert (removed["data"], removed["message"]) == ({"deleted": True}, "Member removed")
    assert world.count(project_members, project_members.c.id == member["id"]) == 0


async def test_a_member_with_the_owner_role_manages_members(api, world):
    team = world.team()
    second = world.user()
    world.member(team["project"], second, "owner")
    response = await api.post(
        f"/api/v1/projects/{team['project']['id']}/members",
        json={"user_id": str(world.user()["id"])},
        headers=second["headers"],
    )
    assert response.status_code == 200


@pytest.mark.parametrize("method", ["PATCH", "DELETE"])
async def test_member_of_another_project_is_not_found(api, world, method):
    team = world.team()
    other = world.project(world.user("member"))
    foreign = world.member(other, world.user(), "viewer")
    for member_id in (foreign["id"], uuid.uuid4()):
        response = await api.request(
            method,
            f"/api/v1/projects/{team['project']['id']}/members/{member_id}",
            json={"role": "owner"},
            headers=team["owner"]["headers"],
        )
        assert response.json() == error(404, "Member not found")
    assert world.row(project_members, foreign["id"])["role"] == "viewer"


# ---------------------------------------------------------------------------
# Activity
# ---------------------------------------------------------------------------
async def test_log_and_list_activity(api, world):
    team = world.team()
    url = f"/api/v1/projects/{team['project']['id']}/activity"
    entity = str(uuid.uuid4())
    annotator = team["annotator"]

    logged = (
        await api.post(
            url,
            json={
                "entity_type": "job",
                "entity_id": entity,
                "entity_name": "Job #1",
                "action": "status_changed",
                "previous_data": {"status": "a"},
                "new_data": {"status": "b"},
            },
            headers=annotator["headers"],
        )
    ).json()

    assert (logged["message"], logged["status_code"]) == ("Activity logged successfully", 201)
    entry = logged["data"]
    assert entry == {
        "id": entry["id"],
        "project_id": team["project"]["id"],
        "entity_type": "job",
        "entity_id": entity,
        "entity_name": "Job #1",
        "action": "status_changed",
        "actor_id": str(annotator["id"]),
        "actor_name": annotator["full_name"],
        "previous_data": {"status": "a"},
        "new_data": {"status": "b"},
        "created_at": entry["created_at"],
    }
    listed = (await api.get(url, headers=team["viewer"]["headers"])).json()
    assert listed["message"] == "Found 1 of 1 activity entries"
    assert listed["data"] == [entry]
    assert listed["meta"] == {"total": 1, "limit": 100, "offset": 0}


async def test_actor_without_a_full_name_is_logged_by_username(api, world):
    admin = world.user("admin", full_name="")
    project = world.project(admin)
    response = await api.post(
        f"/api/v1/projects/{project['id']}/activity",
        json={"entity_type": "task", "entity_id": str(uuid.uuid4()), "action": "created"},
        headers=admin["headers"],
    )
    assert response.json()["data"]["actor_name"] == admin["username"]


async def test_activity_paging_and_the_cap_of_365(api, world):
    team = world.team()
    project = team["project"]
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    for i in range(366):
        world.insert(
            project_activity,
            project_id=project["id"],
            entity_type="task",
            entity_id=uuid.uuid4(),
            entity_name=str(i),
            action="created",
            created_at=start + timedelta(minutes=i),
        )
    other = world.project(team["owner"])
    world.insert(
        project_activity,
        project_id=other["id"],
        entity_type="task",
        entity_id=uuid.uuid4(),
        action="created",
        created_at=start,
    )
    url = f"/api/v1/projects/{project['id']}/activity"
    headers = team["owner"]["headers"]

    page = (await api.get(url, params={"limit": 2, "offset": 1}, headers=headers)).json()
    assert [a["entity_name"] for a in page["data"]] == ["364", "363"]
    assert page["message"] == "Found 2 of 366 activity entries"
    assert page["meta"] == {"total": 366, "limit": 2, "offset": 1}
    assert (await api.get(url, params={"limit": 366}, headers=headers)).status_code == 422

    await api.post(
        url,
        json={"entity_type": "task", "entity_id": str(uuid.uuid4()), "action": "deleted"},
        headers=headers,
    )
    kept = world.rows(project_activity, project_activity.c.project_id == project["id"])
    assert len(kept) == 365
    assert {"0", "1"}.isdisjoint(row["entity_name"] for row in kept)
    assert world.count(project_activity, project_activity.c.project_id == other["id"]) == 1


@pytest.mark.parametrize("who,status_code", [("maintainer", 403), ("owner", 403), ("admin", 200)])
async def test_archiving_through_update_needs_the_right_of_the_archive_endpoint(
    api, world, who, status_code
):
    team = world.team()
    url = f"/api/v1/projects/{team['project']['id']}"
    changed = team["project"]["id"]

    for archived in (True, False):
        before = world.row(projects, changed)["is_archived"]
        response = await api.patch(
            url, json={"is_archived": archived, "name": "n"}, headers=team[who]["headers"]
        )
        if archived == before:  # sending the present value is no change
            assert response.status_code == 200, response.text
        else:
            assert response.status_code == status_code, response.text
            if status_code == 403:
                assert response.json() == error(403, "Admin access required")
        assert world.row(projects, changed)["is_archived"] == (
            archived if who == "admin" else False
        )


ROLES_MESSAGE = "role: must be one of owner, maintainer, annotator, viewer"


@pytest.mark.parametrize("role", ["boss", "Owner", ""])
async def test_member_role_must_be_a_known_role(api, world, role):
    team = world.team()
    url = f"/api/v1/projects/{team['project']['id']}/members"
    member = world.member(team["project"], world.user(), "viewer")
    before = world.count(project_members)

    added = await api.post(
        url,
        json={"user_id": str(world.user()["id"]), "role": role},
        headers=team["owner"]["headers"],
    )
    updated = await api.patch(
        f"{url}/{member['id']}", json={"role": role}, headers=team["owner"]["headers"]
    )

    assert (added.status_code, added.json()) == (422, error(422, ROLES_MESSAGE))
    assert (updated.status_code, updated.json()) == (422, error(422, ROLES_MESSAGE))
    assert world.count(project_members) == before
    assert world.row(project_members, member["id"])["role"] == "viewer"


async def test_adding_an_unknown_user_says_so(api, world):
    team = world.team()
    response = await api.post(
        f"/api/v1/projects/{team['project']['id']}/members",
        json={"user_id": str(uuid.uuid4())},
        headers=team["owner"]["headers"],
    )
    assert (response.status_code, response.json()) == (400, error(400, "User not found"))


@pytest.mark.parametrize(
    "path,field",
    [
        ("", "name"),
        ("", "annotation_types"),
        ("", "is_archived"),
        ("/labels/{label}", "name"),
        ("/labels/{label}", "color"),
        ("/members/{member}", "role"),
    ],
)
async def test_clearing_a_required_field_is_a_client_error(api, world, path, field):
    team = world.team()
    label = world.label(team["project"])["id"]
    member = world.member(team["project"], world.user(), "viewer")["id"]
    url = f"/api/v1/projects/{team['project']['id']}{path.format(label=label, member=member)}"

    response = await api.patch(url, json={field: None}, headers=team["owner"]["headers"])

    assert (response.status_code, response.json()) == (422, error(422, f"{field}: cannot be null"))


async def test_optional_fields_can_still_be_cleared(api, world):
    team = world.team()
    url = f"/api/v1/projects/{team['project']['id']}"
    label = world.label(team["project"], hotkey="a")["id"]
    member = world.member(team["project"], world.user(), "viewer", allowed_job_ids=[1])["id"]
    headers = team["owner"]["headers"]

    for target, body in (
        (url, {"description": None, "allowed_model_ids": None}),
        (f"{url}/labels/{label}", {"hotkey": None}),
        (f"{url}/members/{member}", {"allowed_job_ids": None}),
    ):
        response = await api.patch(target, json=body, headers=headers)
        assert response.status_code == 200, response.text
