"""Sets that the people of a project share: who may do what, what two people at once do, and how long one is kept."""

import asyncio
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import delete, func, select, update

from app.models.annotation import detections
from app.models.image import images
from app.models.image_set import (
    image_set_additions,
    image_set_images,
    image_set_opened,
    image_sets,
)
from app.models.project import project_members
from app.models.task import tasks
from app.models.user import users
from app.schemas import image_set as limits
from app.services import stored_image_set
from tests.router_support import http_client, recorded_statements
from tests.test_sets import ALL, Places, by_filters, ids


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        yield client


class Sets(Places):
    async def call(self, client, method, path="", who="annotator", **body):
        return await client.request(
            method,
            f"/api/v1/projects/{self.project_row['id']}/sets{path}",
            headers=self.people[who]["headers"],
            **({"json": body} if body else {}),
        )

    async def done(self, client, method, path="", who="annotator", **body):
        answer = await self.call(client, method, path, who, **body)
        assert answer.status_code < 300, answer.text
        return answer.json()["data"]

    async def made(self, client, *rows, who="annotator", why="", **more) -> dict:
        request = {"job_image_ids": ids(rows)} if rows else ALL
        return await self.done(
            client, "POST", who=who, request=request, name="2 images", why=why, **more
        )

    async def add(self, client, made, *rows, who="annotator", why="") -> dict:
        request = {"job_image_ids": ids(rows)}
        return await self.done(
            client, "POST", f"/{made['id']}/additions", who, request=request, why=why
        )

    async def inside(self, client, made, who="viewer") -> list[str]:
        return ids((await self.done(client, "GET", f"/{made['id']}", who))["images"])

    def age(self, made, **ago) -> None:
        moment = datetime.now(timezone.utc) - timedelta(**ago)
        self.execute(update(image_sets).where(image_sets.c.id == made["id"]).values(used_at=moment))


@pytest.fixture
def world(db_engine):
    return Sets(db_engine)


async def test_everybody_in_the_project_sees_it_with_its_matches(client, world):
    box = world.box(world.a_1, world.car)
    request = by_filters(labels=[str(world.car["id"])])
    made = await world.done(
        client, "POST", request=request, name="car", why="car", explore={"view": "abc"}
    )
    assert (made["image_count"], made["added_count"], made["opened_count"]) == (1, 0, 0)
    assert (made["is_mine"], made["can_manage"], made["archived_at"]) == (True, True, None)
    for who in ("viewer", "maintainer", "owner", "admin"):
        listed = (await world.done(client, "GET", who=who))["sets"]
        assert [one["id"] for one in listed] == [made["id"]]
        assert listed[0]["made_by"] == world.people["annotator"]["full_name"]
        assert (listed[0]["is_mine"], listed[0]["can_manage"]) == (False, who != "viewer")
        found = await world.done(client, "GET", f"/{made['id']}", who)
        assert found["explore"] == {"view": "abc"}
        assert [(i["matches"], i["why"]) for i in found["images"]] == [([str(box["id"])], "car")]
        assert found["jobs"][0]["can_edit"] is (who != "viewer")


async def test_an_image_stays_when_it_no_longer_meets_the_filter(client, world):
    box = world.box(world.a_1, world.car)
    request = by_filters(labels=[str(world.car["id"])])
    made = await world.done(client, "POST", request=request, name="car")
    world.execute(delete(detections).where(detections.c.id == box["id"]))
    assert await world.inside(client, made) == ids([world.a_1])


async def test_who_may_do_what(client, world):
    made = await world.made(client, world.a_1, world.b_1)
    path, body = f"/{made['id']}", {"request": {"job_image_ids": ids([world.c_2])}}
    colleague = world.user()
    world.member(world.project_row, colleague, "annotator")
    world.people["colleague"] = colleague

    for who, refused in (("viewer", True), ("colleague", False)):
        for method, where, more in (("POST", "", {"name": "x"}), ("POST", f"{path}/additions", {})):
            answer = await world.call(client, method, where, who, **body, **more)
            assert answer.status_code == (403 if refused else 201), (who, where)
    for who in ("viewer", "colleague"):
        assert (await world.call(client, "PATCH", path, who, is_archived=True)).status_code == 403
        assert (await world.call(client, "DELETE", path, who)).status_code == 403
    assert (await world.done(client, "PATCH", path, "maintainer", is_archived=True))["archived_at"]
    await world.done(client, "DELETE", path)
    assert (await world.call(client, "GET", path)).status_code == 404


async def test_who_made_it_and_is_a_viewer_now_cannot_manage_it(client, world):
    made = await world.made(client, world.a_1)
    assert made["can_manage"]
    world.execute(
        update(project_members)
        .where(project_members.c.user_id == world.people["annotator"]["id"])
        .values(role="viewer")
    )
    path = f"/{made['id']}"
    seen = await world.done(client, "GET", f"{path}/info")
    assert seen["is_mine"] and not seen["can_manage"]
    assert (await world.call(client, "PATCH", path, is_archived=True)).status_code == 403


async def test_strangers_restricted_members_and_other_projects(client, world):
    made = await world.made(client, world.a_1)
    restricted = world.user()
    world.member(world.project_row, restricted, "maintainer", allowed_job_ids=[world.job_1["id"]])
    world.people["restricted"] = restricted
    for who in ("outsider", "restricted"):
        for method, path, body in (
            ("GET", "", {}),
            ("GET", f"/{made['id']}", {}),
            ("GET", f"/{made['id']}/info", {}),
            ("POST", f"/{made['id']}/opened", {"image_ids": ids([world.a_1])}),
            ("DELETE", f"/{made['id']}", {}),
        ):
            assert (await world.call(client, method, path, who, **body)).status_code == 403
    # The ID of a set of this project under a project that somebody else owns
    other = Sets(world.engine)
    for method, path, body in (
        ("GET", "", {}),
        ("GET", "/info", {}),
        ("PATCH", "", {"is_archived": True}),
        ("POST", "/opened", {"image_ids": ids([world.a_1])}),
        ("POST", "/additions", {"request": {"job_image_ids": ids([other.a_1])}}),
        ("DELETE", "/additions/1", {}),
        ("DELETE", "", {}),
    ):
        answer = await other.call(client, method, f"/{made['id']}{path}", "owner", **body)
        assert answer.status_code == 404, path
    assert await world.inside(client, made) == ids([world.a_1])


async def test_more_images_come_at_the_end_with_their_matches(client, world):
    first, second = world.box(world.a_1, world.car), world.box(world.a_1, world.dog)
    marks = {str(world.a_1["id"]): [str(first["id"])]}
    made = await world.made(client, world.a_1, world.b_1, why="small", matches=marks)
    added = await world.done(
        client,
        "POST",
        f"/{made['id']}/additions",
        request={"object_ids": [{"kind": "box", "id": str(box["id"])} for box in (first, second)]},
        why="selected",
    )
    assert (added["images"], added["objects"], added["known"]) == (0, 1, 1)
    assert added["first_image_id"] == str(world.a_1["id"])
    more = await world.add(client, made, world.d_3, world.a_3, world.b_1)
    assert (more["images"], more["objects"], more["known"]) == (2, 0, 1)
    assert more["first_image_id"] == str(world.a_3["id"])
    assert (more["set"]["image_count"], more["set"]["added_count"]) == (4, 2)
    found = await world.done(client, "GET", f"/{made['id']}")
    assert ids(found["images"]) == ids([world.a_1, world.b_1, world.a_3, world.d_3])
    assert found["images"][0]["matches"] == ids([first, second])
    assert [image["why"] for image in found["images"]] == ["small or selected", "", "", ""]


async def test_undo_takes_out_only_what_that_addition_brought(client, world):
    box = world.box(world.a_1, world.car)
    made = await world.made(client, world.a_1)
    mine = await world.add(client, made, world.b_1, world.c_2)
    theirs = await world.done(
        client,
        "POST",
        f"/{made['id']}/additions",
        "maintainer",
        request={"object_ids": [{"kind": "box", "id": str(box["id"])}]},
    )
    await world.add(client, made, world.c_2, world.d_3, who="maintainer")
    path = f"/{made['id']}/additions"
    await world.done(client, "POST", f"/{made['id']}/opened", image_ids=ids([world.b_1]))
    left = await world.done(client, "DELETE", f"{path}/{mine['addition_id']}")
    # c was asked for twice, and b by nobody else
    assert await world.inside(client, made) == ids([world.a_1, world.c_2, world.d_3])
    assert (left["image_count"], left["opened_count"]) == (3, 0)
    assert (await world.call(client, "DELETE", f"{path}/{mine['addition_id']}")).status_code == 404
    answer = await world.call(client, "DELETE", f"{path}/{theirs['addition_id']}")
    assert answer.status_code == 403
    await world.done(client, "DELETE", f"{path}/{theirs['addition_id']}", "maintainer")
    found = await world.done(client, "GET", f"/{made['id']}")
    assert found["images"][0]["matches"] == []


async def test_what_a_set_was_made_with_is_not_taken_back(client, world):
    made = await world.made(client, world.a_1)
    first = world.rows(image_set_additions, image_set_additions.c.set_id == made["id"])[0]["id"]
    path = f"/{made['id']}/additions/{first}"
    assert (await world.call(client, "DELETE", path)).status_code == 404


async def test_nothing_new_is_nothing_to_take_back(client, world):
    made = await world.made(client, world.a_1)
    again = await world.add(client, made, world.a_1)
    assert (again["addition_id"], again["images"], again["known"]) == (None, 0, 1)
    assert again["set"]["changed_at"] == made["changed_at"]


async def test_two_people_who_add_at_once_lose_nothing(client, world):
    made = await world.made(client, world.a_1)
    answers = await asyncio.gather(
        world.add(client, made, world.b_1, world.c_2),
        world.add(client, made, world.c_2, world.d_3, who="maintainer"),
    )
    assert sum(answer["images"] for answer in answers) == 3
    inside = await world.inside(client, made)
    assert inside[0] == str(world.a_1["id"])
    assert sorted(inside) == sorted(ids([world.a_1, world.b_1, world.c_2, world.d_3]))
    assert (await world.done(client, "GET", f"/{made['id']}/info"))["image_count"] == 4


async def test_a_full_set_says_what_did_not_fit(client, world, monkeypatch):
    made = await world.made(client, world.a_1, world.b_1)
    monkeypatch.setattr(stored_image_set, "MAX_SET_IMAGES", 3)
    added = await world.add(client, made, world.c_2, world.d_3)
    assert (added["images"], added["left_out"]["over_limit"]) == (1, 1)
    full = await world.add(client, made, world.d_3)
    assert (full["images"], full["addition_id"], full["left_out"]["over_limit"]) == (0, None, 1)
    assert len(await world.inside(client, made)) == 3


async def test_images_in_no_job_are_counted_or_refused(client, world):
    made = await world.made(client)
    found = await world.done(client, "GET", f"/{made['id']}")
    assert found["left_out"] == {"without_job": 1, "over_limit": 0}
    for request, words in (
        (by_filters(search="e.jpg"), "in a job yet"),
        ({"job_image_ids": [made["id"]]}, "in the project any more"),
    ):
        answer = await world.call(client, "POST", request=request, name="x")
        assert answer.status_code == 409
        assert words in answer.json()["message"]


async def test_deleting_elsewhere_leaves_a_set_that_works(client, world):
    made = await world.made(client, world.a_1, world.c_2, world.d_3)
    await world.done(client, "POST", f"/{made['id']}/opened", image_ids=ids([world.a_1, world.d_3]))
    world.execute(delete(images).where(images.c.id == world.a_1["id"]))
    world.execute(delete(tasks).where(tasks.c.id == world.second["id"]))
    found = await world.done(client, "GET", f"/{made['id']}")
    assert ids(found["images"]) == ids([world.c_2])
    assert (found["skipped"]["gone"], found["opened"]) == (2, [])
    assert (await world.add(client, made, world.b_1))["images"] == 1
    # And who made it can leave
    user = world.people["annotator"]
    world.execute(delete(users).where(users.c.id == user["id"]))
    left = (await world.done(client, "GET", who="maintainer"))["sets"][0]
    assert (left["made_by"], left["can_manage"]) == (None, True)


async def test_opened_is_counted_for_each_person(client, world):
    made = await world.made(client, world.a_1, world.b_1)
    path = f"/{made['id']}/opened"
    outside = ids([world.a_1, world.c_2])
    for _ in range(2):
        mine = await world.done(client, "POST", path, image_ids=outside)
        assert mine["opened_count"] == 1
    theirs = (await world.done(client, "GET", who="viewer"))["sets"][0]
    assert theirs["opened_count"] == 0
    found = await world.done(client, "GET", f"/{made['id']}")
    assert found["opened"] == ids([world.a_1])
    assert world.count(image_set_opened, image_set_opened.c.set_id == made["id"]) == 1


async def test_what_nobody_opens_for_14_days_goes_to_the_archive(client, world):
    made = await world.made(client, world.a_1)
    world.age(made, days=13)
    still = await world.done(client, "GET", f"/{made['id']}/info", "viewer")
    assert still["archived_at"] is None
    # A look by anybody counts
    await world.done(client, "POST", f"/{made['id']}/opened", "viewer", image_ids=ids([world.a_1]))
    left = await world.done(client, "GET", f"/{made['id']}/info")
    days = datetime.fromisoformat(left["kept_until"]) - datetime.now(timezone.utc)
    assert timedelta(days=13, hours=23) < days <= timedelta(days=14)

    world.age(made, days=15)
    away = (await world.done(client, "GET"))["sets"][0]
    assert away["archived_at"] is not None
    assert away["kept_until"] is None
    # There it can be looked at, which does not bring it back, and nothing can be added
    await world.done(client, "POST", f"/{made['id']}/opened", image_ids=ids([world.a_1]))
    assert await world.inside(client, made) == ids([world.a_1])
    body = {"request": {"job_image_ids": ids([world.b_1])}}
    assert (await world.call(client, "POST", f"/{made['id']}/additions", **body)).status_code == 409
    assert (await world.done(client, "GET", f"/{made['id']}/info"))["archived_at"]
    back = await world.done(client, "PATCH", f"/{made['id']}", is_archived=False)
    assert back["archived_at"] is None
    assert (await world.add(client, made, world.b_1))["images"] == 1


async def test_archived_twice_keeps_the_first_moment(client, world):
    made = await world.made(client, world.a_1)
    first = await world.done(client, "PATCH", f"/{made['id']}", is_archived=True)
    again = await world.done(client, "PATCH", f"/{made['id']}", "owner", is_archived=True)
    assert again["archived_at"] == first["archived_at"]


async def test_a_project_takes_only_so_many_and_a_maintainer_says_how_many(client, world):
    one_more = {"request": {"job_image_ids": ids([world.b_1])}, "name": "one more"}
    made = await world.made(client, world.a_1)
    listed = await world.done(client, "GET")
    assert (listed["limit"], listed["can_change_limit"]) == (200, False)

    for who in ("viewer", "annotator"):
        assert (await world.call(client, "PUT", "/limit", who, limit=5)).status_code == 403
    for odd in (0, -1, limits.MOST_SETS + 1):
        assert (
            await world.call(client, "PUT", "/limit", "maintainer", limit=odd)
        ).status_code == 422
    for limit in (3, 1):
        await world.done(client, "PUT", "/limit", "maintainer", limit=limit)
    listed = await world.done(client, "GET", who="maintainer")
    assert (listed["limit"], listed["can_change_limit"], len(listed["sets"])) == (1, True, 1)

    # Those in the archive count too
    await world.done(client, "PATCH", f"/{made['id']}", is_archived=True)
    refused = await world.call(client, "POST", **one_more)
    assert refused.status_code == 409
    assert "1 of 1 temporary sets" in refused.json()["message"]
    await world.done(client, "PUT", "/limit", "maintainer", limit=2)
    await world.done(client, "POST", **one_more)


async def test_several_are_deleted_at_once_or_none(client, world):
    own = [await world.made(client, world.a_1) for _ in range(2)]
    other = await world.made(client, world.b_1, who="maintainer")

    async def delete_these(sets, who="annotator"):
        return await world.call(client, "POST", "/delete", who, set_ids=[one["id"] for one in sets])

    async def left() -> set[str]:
        return {one["id"] for one in (await world.done(client, "GET"))["sets"]}

    assert (await delete_these([*own, other])).status_code == 403
    assert (await delete_these(own, "viewer")).status_code == 403
    assert len(await left()) == 3
    assert (await delete_these(own)).json()["data"] == {"deleted": 2}
    assert await left() == {other["id"]}
    # Two of them are gone already
    assert (await delete_these([*own, other], "owner")).json()["data"] == {"deleted": 1}
    assert await left() == set()


async def test_sets_of_another_project_are_not_deleted(client, world):
    made = await world.made(client, world.a_1)
    elsewhere = world.team()
    answer = await client.post(
        f"/api/v1/projects/{elsewhere['project']['id']}/sets/delete",
        headers=elsewhere["owner"]["headers"],
        json={"set_ids": [made["id"]]},
    )
    assert answer.json()["data"] == {"deleted": 0}
    assert (await world.call(client, "GET", f"/{made['id']}/info")).status_code == 200


async def test_deleting_it_leaves_nothing_behind_and_touches_no_image(client, world):
    before = world.count(images)
    made = await world.made(client, world.a_1)
    await world.add(client, made, world.b_1)
    await world.done(client, "POST", f"/{made['id']}/opened", image_ids=ids([world.a_1]))
    await world.done(client, "DELETE", f"/{made['id']}")
    assert world.count(images) == before
    mine = select(image_set_images).where(image_set_images.c.image_id == world.a_1["id"])
    with world.engine.connect() as connection:
        assert connection.scalar(select(func.count()).select_from(mine.subquery())) == 0
    assert world.count(image_set_additions, image_set_additions.c.set_id == made["id"]) == 0
    assert world.count(image_set_opened, image_set_opened.c.set_id == made["id"]) == 0


async def test_more_images_and_sets_do_not_mean_more_statements(client, world):
    one = await world.made(client, world.a_1)
    with recorded_statements() as few:
        await world.done(client, "GET", f"/{one['id']}")
    with recorded_statements() as few_listed:
        await world.done(client, "GET")
    all_of_them = await world.made(client)
    with recorded_statements() as many:
        await world.done(client, "GET", f"/{all_of_them['id']}")
    with recorded_statements() as many_listed:
        assert len((await world.done(client, "GET"))["sets"]) == 2
    assert len(few) == len(many)
    assert len(few_listed) == len(many_listed)
