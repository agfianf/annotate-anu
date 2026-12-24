"""Behaviour of the admin user-management endpoints."""

import uuid
from datetime import datetime, timedelta, timezone

import pytest

from app.models.project import projects
from app.models.user import users
from tests.router_support import World, error, http_client

USER_FIELDS = {"id", "email", "username", "full_name", "role", "is_active", "created_at"}
NO_USER = error(404, "User not found")


@pytest.fixture(scope="module")
def world(db_engine):
    return World(db_engine)


@pytest.fixture
async def api(db_engine):
    async for client in http_client(db_engine):
        yield client


@pytest.fixture(scope="module")
def admin(world):
    return world.user("admin")


async def test_list_users_newest_first_including_soft_deleted(api, world, admin):
    now = datetime.now(timezone.utc)
    older = world.user(created_at=now + timedelta(days=1))
    newer = world.user(created_at=now + timedelta(days=2), deleted_at=now)

    body = (await api.get("/api/v1/admin/users", headers=admin["headers"])).json()

    assert body["message"] == f"Found {len(body['data'])} user(s)"
    assert [u["id"] for u in body["data"][:2]] == [str(newer["id"]), str(older["id"])]
    assert set(body["data"][0]) == USER_FIELDS
    assert str(admin["id"]) in {u["id"] for u in body["data"]}


async def test_change_role(api, world, admin):
    user = world.user()
    response = await api.patch(
        f"/api/v1/admin/users/{user['id']}/role", json={"role": "member"}, headers=admin["headers"]
    )

    body = response.json()
    assert (body["message"], body["status_code"]) == ("User role updated", 200)
    assert set(body["data"]) == USER_FIELDS
    assert body["data"]["role"] == "member"
    row = world.row(users, user["id"])
    assert row["role"] == "member"
    # Today an admin edit does not touch updated_at
    assert row["updated_at"] == user["updated_at"]


async def test_admin_may_reassert_their_own_role_and_activity(api, admin):
    base = f"/api/v1/admin/users/{admin['id']}"
    role = await api.patch(f"{base}/role", json={"role": "admin"}, headers=admin["headers"])
    active = await api.patch(f"{base}/active", json={"is_active": True}, headers=admin["headers"])
    assert (role.status_code, active.status_code) == (200, 200)


async def test_role_checks_happen_in_order(api, world, admin):
    invalid = error(400, "Invalid role. Must be one of: admin, member, annotator")
    # An invalid role is reported before the self-protection rule and before the lookup
    for user_id in (admin["id"], uuid.uuid4()):
        response = await api.patch(
            f"/api/v1/admin/users/{user_id}/role",
            json={"role": "boss"},
            headers=admin["headers"],
        )
        assert response.json() == invalid


@pytest.mark.parametrize(
    "method,suffix,body",
    [
        ("PATCH", "/role", {"role": "member"}),
        ("PATCH", "/active", {"is_active": False}),
        ("DELETE", "", None),
    ],
)
async def test_unknown_user(api, admin, method, suffix, body):
    response = await api.request(
        method, f"/api/v1/admin/users/{uuid.uuid4()}{suffix}", json=body, headers=admin["headers"]
    )
    assert response.json() == NO_USER


async def test_deactivate_and_reactivate(api, world, admin):
    user = world.user()
    url = f"/api/v1/admin/users/{user['id']}/active"

    off = await api.patch(url, json={"is_active": False}, headers=admin["headers"])
    assert (off.json()["message"], off.json()["data"]["is_active"]) == ("User deactivated", False)
    # The account is locked out from its very next request
    me = await api.get("/api/v1/projects", headers=user["headers"])
    assert me.json() == error(403, "Account is deactivated")

    on = await api.patch(url, json={"is_active": True}, headers=admin["headers"])
    assert (on.json()["message"], on.json()["data"]["is_active"]) == ("User activated", True)


async def test_deleting_a_project_owner_needs_confirmation(api, world, admin):
    user = world.user("member")
    first = world.project(user, name="Alpha")
    second = world.project(user, name="Beta", is_archived=True)
    url = f"/api/v1/admin/users/{user['id']}"

    for params in ({}, {"delete_projects": "false"}):
        refused = await api.delete(url, params=params, headers=admin["headers"])
        assert (refused.status_code, refused.json()) == (
            409,
            error(
                409,
                "This user owns 2 project(s): Alpha, Beta. Deleting the user would delete them and everything in them; repeat the request with delete_projects=true to do that.",
            ),
        )
    assert world.row(users, user["id"]) is not None
    assert world.row(projects, first["id"]) is not None
    assert world.row(projects, second["id"]) is not None

    response = await api.delete(url, params={"delete_projects": "true"}, headers=admin["headers"])

    assert response.json() == {
        "data": {"deleted": True},
        "message": "User deleted",
        "success": True,
        "status_code": 200,
        "meta": None,
    }
    assert world.row(users, user["id"]) is None
    assert world.row(projects, first["id"]) is None
    assert world.row(projects, second["id"]) is None


async def test_a_member_without_projects_of_their_own_is_deleted_as_before(api, world, admin):
    team = world.team()
    user = team["maintainer"]

    response = await api.delete(f"/api/v1/admin/users/{user['id']}", headers=admin["headers"])

    assert response.status_code == 200, response.text
    assert world.row(users, user["id"]) is None
    assert world.row(projects, team["project"]["id"]) is not None


async def test_user_activity(api, world, admin):
    user = world.user()
    project = world.project(admin)
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)

    def at(minutes):
        return start + timedelta(minutes=minutes)

    tasks = [
        world.task(project, name=f"T{i}", assignee_id=user["id"], updated_at=at(2 * i))
        for i in range(6)
    ]
    statuses = ["completed", "approved", "pending"]
    jobs = [
        world.job(
            tasks[0],
            sequence_number=i,
            assignee_id=user["id"],
            status=statuses[i % 3],
            updated_at=at(2 * i + 1),
        )
        for i in range(7)
    ]
    world.job(tasks[0], sequence_number=99)  # nobody's

    body = (
        await api.get(f"/api/v1/admin/users/{user['id']}/activity", headers=admin["headers"])
    ).json()

    assert body["message"] == "User activity retrieved"
    data = body["data"]
    assert (data["assigned_tasks"], data["assigned_jobs"], data["completed_jobs"]) == (6, 7, 5)
    assert data["completion_rate"] == 71  # truncated, not rounded
    # The five newest of each kind, merged newest first
    expected = [("job", jobs[6]["id"]), ("job", jobs[5]["id"]), ("task", tasks[5]["id"])]
    expected += [("job", jobs[4]["id"]), ("task", tasks[4]["id"]), ("job", jobs[3]["id"])]
    expected += [("task", tasks[3]["id"]), ("job", jobs[2]["id"]), ("task", tasks[2]["id"])]
    expected += [("task", tasks[1]["id"])]
    assert [(i["type"], i["id"]) for i in data["recent_items"]] == expected
    assert data["recent_items"][0] == {
        "id": jobs[6]["id"],
        "type": "job",
        "name": f"Job #{jobs[6]['id']}",
        "status": "completed",
        "updated_at": at(13).isoformat(),
    }
    assert data["recent_items"][2]["name"] == "T5"


async def test_activity_of_an_unknown_user_is_empty(api, admin):
    response = await api.get(
        f"/api/v1/admin/users/{uuid.uuid4()}/activity", headers=admin["headers"]
    )
    assert response.json()["data"] == {
        "assigned_tasks": 0,
        "assigned_jobs": 0,
        "completed_jobs": 0,
        "completion_rate": 0,
        "recent_items": [],
    }
