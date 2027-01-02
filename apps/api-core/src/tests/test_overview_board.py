"""`/projects/{id}/board` and `/note`: the panels of each person, where a role starts, and private notes."""

import asyncio
from uuid import uuid4

import pytest
from sqlalchemy import delete

from app.dependencies.rbac import LIMITED_ACCESS
from app.models.export import saved_filters
from app.models.overview import project_boards, project_notes
from tests.router_support import World, http_client

NOTHING = {"panels": None, "is_own": False}
ROLES = ("admin", "owner", "maintainer", "annotator", "viewer")


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        yield client


@pytest.fixture(scope="module")
def world(db_engine):
    return World(db_engine)


@pytest.fixture
def team(world):
    return world.team()


def board(*ids: str, span: int = 6) -> list[dict]:
    return [{"id": panel_id, "span": span} for panel_id in ids]


async def send(client, method: str, team: dict, who: str, path: str = "board", **body):
    return await client.request(
        method,
        f"/api/v1/projects/{team['project']['id']}/{path}",
        json=body or None,
        headers=team[who]["headers"],
    )


async def read(client, team: dict, who: str) -> dict:
    response = await send(client, "GET", team, who)
    assert response.status_code == 200, response.text
    return response.json()["data"]


async def save(client, team: dict, who: str, panels: list[dict], save_for: str = "me") -> dict:
    response = await send(client, "PUT", team, who, panels=panels, save_for=save_for)
    assert response.status_code == 200, response.text
    return response.json()["data"]


async def test_nothing_is_saved_at_first(client, team):
    for who in ROLES:
        assert await read(client, team, who) == NOTHING


@pytest.mark.parametrize("who", ROLES)
async def test_everybody_has_a_board_of_their_own(client, team, who):
    own = {"panels": board("jobs", "labels"), "is_own": True}
    assert await save(client, team, who, own["panels"]) == own
    assert await read(client, team, who) == own
    for other in set(ROLES) - {who}:
        assert await read(client, team, other) == NOTHING
    # An empty board is a choice too
    assert await save(client, team, who, []) == {"panels": [], "is_own": True}
    assert (await send(client, "DELETE", team, who)).json()["data"] == NOTHING
    # Twice, as from two tabs, is no mistake
    assert (await send(client, "DELETE", team, who)).json()["data"] == NOTHING


@pytest.mark.parametrize(
    "save_for, reached",
    [
        ("annotators", {"annotator"}),
        ("viewers", {"viewer"}),
        ("maintainers", {"admin", "owner", "maintainer"}),
        ("everybody", set(ROLES)),
    ],
)
async def test_a_start_reaches_the_people_with_its_role(client, team, save_for, reached):
    start = {"panels": board("pace"), "is_own": False}
    answer = await save(client, team, "maintainer", start["panels"], save_for)
    assert answer == (start if "maintainer" in reached else NOTHING)
    for who in ROLES:
        assert await read(client, team, who) == (start if who in reached else NOTHING)


async def test_a_start_leaves_the_boards_that_people_changed(client, team):
    for who in ("maintainer", "annotator"):
        await save(client, team, who, board(who))
    answer = await save(client, team, "maintainer", board("first"), "everybody")
    assert answer == {"panels": board("maintainer"), "is_own": True}
    assert (await read(client, team, "annotator"))["panels"] == board("annotator")
    # Who has none follows each change
    assert (await read(client, team, "viewer"))["panels"] == board("first")
    await save(client, team, "owner", board("second"), "viewers")
    assert (await read(client, team, "viewer"))["panels"] == board("second")
    # Back to the start of the role
    answer = (await send(client, "DELETE", team, "annotator")).json()["data"]
    assert answer == {"panels": board("first"), "is_own": False}


@pytest.mark.parametrize("who", ["annotator", "viewer"])
@pytest.mark.parametrize("save_for", ["annotators", "maintainers", "viewers", "everybody"])
async def test_only_maintainers_decide_where_others_start(client, world, team, who, save_for):
    response = await send(client, "PUT", team, who, panels=board("jobs"), save_for=save_for)
    assert response.status_code == 403
    assert world.count(project_boards, project_boards.c.project_id == team["project"]["id"]) == 0


async def test_a_limited_member_has_a_board_and_no_say_over_others(client, world, team):
    team["limited"] = world.user()
    task = world.task(team["project"])
    world.member(team["project"], team["limited"], "maintainer", allowed_task_ids=[task["id"]])
    await save(client, team, "maintainer", board("start"), "maintainers")
    assert await read(client, team, "limited") == {"panels": board("start"), "is_own": False}
    assert (await save(client, team, "limited", board("mine")))["is_own"]
    response = await send(client, "PUT", team, "limited", panels=[], save_for="everybody")
    assert (response.status_code, response.json()["message"]) == (403, LIMITED_ACCESS)
    assert (await read(client, team, "maintainer"))["panels"] == board("start")


async def test_a_board_belongs_to_one_project(client, world, team):
    await save(client, team, "owner", board("jobs"))
    await save(client, team, "owner", board("jobs"), "everybody")
    other = team | {"project": world.project(team["owner"])}
    assert await read(client, other, "owner") == NOTHING


@pytest.mark.parametrize("path", ["board", "note"])
async def test_outsiders_are_refused(client, team, path):
    for method, body in (("GET", {}), ("PUT", {"panels": [], "body": "x"})):
        response = await send(client, method, team, "outsider", path, **body)
        assert response.status_code == 403
    assert (await send(client, "DELETE", team, "outsider")).status_code == 403


@pytest.mark.parametrize(
    "panels",
    [
        board("jobs", "jobs"),
        board(*(f"p{at}" for at in range(41))),
        board("jobs", span=2),
        board("jobs", span=13),
        board(""),
        board("Jobs"),
        board("my jobs"),
        board("x" * 65),
        board("jobs\n"),
        [{"id": "jobs"}],
        [{"id": "jobs", "span": 6, "filter_id": "7"}],
        None,
    ],
)
async def test_a_board_that_cannot_be_is_refused(client, team, panels):
    response = await send(client, "PUT", team, "owner", panels=panels)
    assert response.status_code == 422, response.text
    assert await read(client, team, "owner") == NOTHING


async def test_the_largest_board_and_unknown_panels_are_kept(client, team):
    panels = board(*(f"from-a_newer-app-{at}" for at in range(40)), span=3)
    assert (await save(client, team, "owner", panels))["panels"] == panels


async def test_a_filter_has_to_be_of_the_project_when_it_is_saved(client, world, team):
    def saved_filter(project: dict) -> str:
        made = world.insert(
            saved_filters, project_id=project["id"], name=uuid4().hex, filter_config={}
        )
        return str(made["id"])

    def panels(*filter_ids: str) -> list[dict]:
        return [
            {"id": f"filter-{filter_id}", "span": 4, "filter_id": filter_id}
            for filter_id in filter_ids
        ] + board("jobs")

    mine, second = saved_filter(team["project"]), saved_filter(team["project"])
    foreign = saved_filter(world.project(team["owner"]))
    for filter_id in (foreign, str(uuid4())):
        for save_for in ("me", "everybody"):
            response = await send(
                client, "PUT", team, "owner", panels=panels(mine, filter_id), save_for=save_for
            )
            assert response.status_code == 422, response.text
    # Without a filter the key is not there at all
    wanted = {"panels": panels(mine, second), "is_own": True}
    assert await save(client, team, "owner", wanted["panels"]) == wanted

    world.execute(delete(saved_filters).where(saved_filters.c.id == mine))
    assert await read(client, team, "owner") == wanted
    response = await send(client, "PUT", team, "owner", panels=wanted["panels"])
    assert response.status_code == 422
    assert "filter" in response.json()["message"]


async def test_tabs_that_save_at_once_do_not_fail(client, world, team):
    of_project = project_boards.c.project_id == team["project"]["id"]
    for save_for, who, rows in (
        ("me", ("viewer", "viewer"), 1),
        ("everybody", ("maintainer", "owner"), 4),
        ("everybody", ("maintainer", "owner"), 4),
    ):
        answers = await asyncio.gather(
            *(
                send(client, "PUT", team, one, panels=board(f"tab-{at}"), save_for=save_for)
                for at, one in enumerate(who * 5)
            )
        )
        assert [answer.status_code for answer in answers] == [200] * 10
        assert world.count(project_boards, of_project) == rows


async def write_note(client, team: dict, who: str, body: str) -> str:
    response = await send(client, "PUT", team, who, "note", body=body)
    assert response.status_code == 200, response.text
    return response.json()["data"]["body"]


async def read_note(client, team: dict, who: str) -> str:
    return (await send(client, "GET", team, who, "note")).json()["data"]["body"]


@pytest.mark.parametrize("who", ROLES)
async def test_a_note_is_read_by_nobody_else(client, team, who):
    assert await read_note(client, team, who) == ""
    assert await write_note(client, team, who, " only mine\n") == " only mine\n"
    for other in ROLES:
        assert await read_note(client, team, other) == (" only mine\n" if other == who else "")
        # Writing an own one leaves the others alone
        if other != who:
            await write_note(client, team, other, other)
    assert await read_note(client, team, who) == " only mine\n"


async def test_an_empty_note_is_deleted(client, world, team):
    of_project = project_notes.c.project_id == team["project"]["id"]
    for empty in ("", " \n"):
        await write_note(client, team, "viewer", "x")
        await write_note(client, team, "viewer", "y")
        assert world.count(project_notes, of_project) == 1
        assert await write_note(client, team, "viewer", empty) == ""
        assert world.count(project_notes, of_project) == 0


async def test_how_long_a_note_can_be(client, team):
    assert await write_note(client, team, "owner", "é" * 5000) == "é" * 5000
    for body in ("x" * 5001, "a\x00b", None):
        response = await send(client, "PUT", team, "owner", "note", body=body)
        assert response.status_code == 422
    assert await read_note(client, team, "owner") == "é" * 5000


async def test_two_notes_at_once_do_not_fail(client, team):
    answers = await asyncio.gather(
        *(send(client, "PUT", team, "viewer", "note", body=str(at)) for at in range(10))
    )
    assert [answer.status_code for answer in answers] == [200] * 10
