"""What the Quality page shows besides the verdicts: pictures of the sessions, pictures and reasons of the judged items, and who did the work."""

import uuid

import pytest

from app.models.data_management import shared_images
from app.models.image import images
from app.models.qc import qc_consolidated, qc_sessions, qc_verdicts
from tests.router_support import World, error, http_client, recorded_statements

MISSING_SESSION = error(404, "QC session not found")


@pytest.fixture(scope="module")
def world(db_engine):
    return World(db_engine)


@pytest.fixture
async def api(db_engine):
    async for client in http_client(db_engine):
        yield client


def picture(world, name: str | None = None) -> dict:
    key = uuid.uuid4().hex
    return world.insert(
        shared_images,
        file_path=f"{key}/{name or key}.jpg",
        filename=f"{name or key}.jpg",
        width=1000,
        height=500,
    )


def frame(world, job: dict, sequence: int, shared: dict | None = None, **extra) -> dict:
    """A job image of a picture in the shared pool."""
    shared = shared or picture(world)
    return world.image(job, sequence_number=sequence, shared_image_id=shared["id"], **extra)


def session_for(world, project: dict, job: dict | None = None, **extra) -> dict:
    values = {"project_id": project["id"], "name": "Review", "job_id": job and job["id"]}
    return world.insert(qc_sessions, **(values | extra))


def review(world, images_count=3, **session) -> dict:
    """A project with one job of annotated pictures, and a session on it."""
    owner = world.user("member")
    project = world.project(owner)
    job = world.job(world.task(project))
    label = world.label(project)
    frames = [frame(world, job, number) for number in range(images_count)]
    outlines = [world.polygon(image, label) for image in frames]
    return {
        "owner": owner,
        "project": project,
        "job": job,
        "label": label,
        "images": frames,
        "outlines": outlines,
        "session": session_for(world, project, job, **session),
    }


async def vote(api, session, user, item: dict | str, verdict="good", **extra) -> dict:
    key = item if isinstance(item, str) else str(item["id"])
    response = await api.post(
        f"/api/v1/qc/sessions/{session['id']}/verdict",
        json={"item_key": key, "verdict": verdict} | extra,
        headers=user["headers"],
    )
    assert response.status_code == 200, response.text
    return response.json()["data"]


async def undo(api, session, user, item: dict) -> dict:
    response = await api.post(
        f"/api/v1/qc/sessions/{session['id']}/undo",
        json={"item_key": str(item["id"])},
        headers=user["headers"],
    )
    assert response.status_code == 200, response.text
    return response.json()["data"]


async def previews(api, user, *sessions, **params) -> dict[str, list[dict]]:
    response = await api.get(
        "/api/v1/qc/sessions/previews",
        params={"ids": ",".join(str(session["id"]) for session in sessions), **params},
        headers=user["headers"],
    )
    assert response.status_code == 200, response.text
    return response.json()["data"]


async def shown(api, user, session, **params) -> list[str]:
    found = await previews(api, user, session, **params)
    return [picture["id"] for picture in found.get(str(session["id"]), [])]


def shared_ids(*images: dict) -> list[str]:
    return [str(image["shared_image_id"]) for image in images]


async def items(api, session, user, *verdicts: str, **params) -> dict:
    response = await api.get(
        f"/api/v1/qc/sessions/{session['id']}/items",
        params={"verdict": list(verdicts), **params},
        headers=user["headers"],
    )
    assert response.status_code == 200, response.text
    return response.json()["data"]


# ---------------------------------------------------------------------------
# Pictures of the sessions
# ---------------------------------------------------------------------------
async def test_a_preview_is_a_picture_with_what_is_drawn_on_it(api, world):
    data = review(world, images_count=1)
    world.box(data["images"][0], data["label"])
    [[shown_]] = (await previews(api, data["owner"], data["session"])).values()
    row = world.row(shared_images, data["images"][0]["shared_image_id"])
    summary = shown_.pop("annotation_summary")
    assert shown_ == {
        "id": str(row["id"]),
        "filename": row["filename"],
        "width": 1000,
        "height": 500,
        "thumbnail_url": f"/api/v1/share/thumbnail/{row['file_path']}",
    }
    assert (summary["detection_count"], summary["segmentation_count"]) == (1, 1)
    assert (len(summary["bboxes"]), len(summary["polygons"])) == (1, 1)


async def test_what_is_still_to_judge_comes_first_and_is_different_for_everybody(api, world):
    data = review(world, images_count=5)
    a, b, c, d, e = data["images"]
    session, owner, other = data["session"], data["owner"], world.user()
    world.member(data["project"], other)
    assert await shown(api, owner, session) == shared_ids(a, b, c, d, e)
    await vote(api, session, owner, a)
    await vote(api, session, owner, c, "bad")
    assert await shown(api, owner, session) == shared_ids(b, d, e, a, c)
    assert await shown(api, owner, session, limit=2) == shared_ids(b, d)
    assert await shown(api, owner, session, limit=4) == shared_ids(b, d, e, a)
    assert await shown(api, other, session, limit=2) == shared_ids(a, b)
    for image in (b, d, e):
        await vote(api, session, owner, image)
    # A finished session still has something to show
    assert await shown(api, owner, session, limit=3) == shared_ids(a, b, c)


async def test_the_order_is_that_of_the_queue(api, world):
    data = review(world, images_count=3)
    second = world.job(world.task(data["project"]))
    for number in range(3):
        world.box(frame(world, second, number), data["label"])
    session = session_for(world, data["project"])
    await vote(api, session, data["owner"], data["images"][1])
    queue = await api.get(
        f"/api/v1/qc/sessions/{session['id']}/queue", headers=data["owner"]["headers"]
    )
    waiting = [item["filename"] for item in queue.json()["data"]["items"]]
    by_name = {
        image["filename"]: str(image["shared_image_id"])
        for image in world.rows(images)
        if image["shared_image_id"]
    }
    assert len(waiting) == 5
    assert (await shown(api, data["owner"], session))[:5] == [by_name[name] for name in waiting]


async def test_crops_count_one_by_one(api, world):
    """In a review of crops an image waits for as long as one of its crops does. A box is no crop."""
    data = review(world, images_count=3, mode="roi")
    first, second, third = data["images"]
    only_box = frame(world, data["job"], 9)
    world.box(only_box, data["label"])
    extra = world.polygon(first, data["label"])
    owner, session = data["owner"], data["session"]
    await vote(api, session, owner, data["outlines"][0])
    assert await shown(api, owner, session) == shared_ids(first, second, third)
    await vote(api, session, owner, extra)
    assert await shown(api, owner, session) == shared_ids(second, third, first)


@pytest.mark.parametrize("mode", ["instance", "roi"])
async def test_a_vote_in_another_session_or_of_somebody_else_changes_nothing(api, world, mode):
    data = review(world, images_count=3, mode=mode)
    owner, session, other = data["owner"], data["session"], world.user()
    world.member(data["project"], other)
    first, second, third = data["images"]
    second_session = session_for(world, data["project"], data["job"], mode=mode)
    item = (data["outlines"] if mode == "roi" else data["images"])[0]
    await vote(api, second_session, owner, item)
    await vote(api, session, other, item)
    assert await shown(api, owner, session) == shared_ids(first, second, third)
    assert await shown(api, owner, second_session) == shared_ids(second, third, first)
    both = await previews(api, owner, session, second_session, limit=1)
    assert [
        found[0]["id"] for found in (both[str(session["id"])], both[str(second_session["id"])])
    ] == (shared_ids(first, second))


async def test_images_without_anything_to_judge_or_outside_the_pool_are_left_out(api, world):
    data = review(world, images_count=1)
    frame(world, data["job"], 5)
    unknown = world.image(data["job"], sequence_number=6)
    world.box(unknown, data["label"])
    assert await shown(api, data["owner"], data["session"]) == shared_ids(*data["images"])


async def test_the_same_picture_in_several_jobs_is_shown_once(api, world):
    data = review(world, images_count=2)
    first, second = data["images"]
    shared = world.row(shared_images, first["shared_image_id"])
    for _ in range(7):
        job = world.job(world.task(data["project"]))
        world.box(frame(world, job, 0, shared), data["label"])
    session = session_for(world, data["project"])
    assert await shown(api, data["owner"], session) == shared_ids(first, second)


async def test_shapes_of_another_job_on_the_same_picture_are_not_shown(api, world):
    data = review(world, images_count=1)
    shared = world.row(shared_images, data["images"][0]["shared_image_id"])
    other = frame(world, world.job(world.task(data["project"])), 0, shared)
    for _ in range(3):
        world.box(other, data["label"])
    await vote(api, data["session"], data["owner"], data["images"][0], "bad")
    [[preview]] = (await previews(api, data["owner"], data["session"])).values()
    page = await items(api, data["session"], data["owner"], "bad")
    for picture_ in (preview, page["items"][0]["picture"]):
        summary = picture_["annotation_summary"]
        assert (summary["detection_count"], summary["segmentation_count"]) == (0, 1)
        assert summary["bboxes"] is None and len(summary["polygons"]) == 1


async def test_only_sessions_the_caller_may_read_are_answered(api, world):
    data = review(world)
    project, near = data["project"], data["job"]
    far = world.job(world.task(project))
    world.polygon(frame(world, far, 0), data["label"])
    empty = world.job(world.task(project))
    sessions = {
        "near": data["session"],
        "far": session_for(world, project, far),
        "whole": session_for(world, project),
        "empty": session_for(world, project, empty),
        "elsewhere": review(world)["session"],
        "unknown": {"id": uuid.uuid4()},
    }
    names = {str(session["id"]): name for name, session in sessions.items()}
    people = {
        name: world.user() for name in ("by_job", "by_task", "free", "outsider", "unknown_role")
    }
    world.member(project, people["by_job"], "viewer", allowed_job_ids=[near["id"]])
    world.member(project, people["by_task"], "viewer", allowed_task_ids=[far["task_id"]])
    world.member(project, people["free"], "viewer", allowed_job_ids=[])
    world.member(project, people["unknown_role"], "boss")
    everything = {"near", "far", "whole"}
    for user, expected in [
        (data["owner"], everything),
        (people["free"], everything),
        (world.user("admin"), everything | {"elsewhere"}),
        (people["by_job"], {"near"}),
        (people["by_task"], {"far"}),
        (people["outsider"], set()),
        (people["unknown_role"], set()),
    ]:
        found = await previews(api, user, *sessions.values())
        assert {names[session_id] for session_id in found} == expected
    assert (await api.get("/api/v1/qc/sessions/previews?ids=" + str(near))).status_code == 401


async def test_closed_unknown_and_empty_sessions_answer_alike(api, world):
    data = review(world)
    outsider = world.user()
    empty = session_for(world, data["project"], world.job(world.task(data["project"])))
    answers = []
    for user, session in [
        (outsider, data["session"]),
        (outsider, {"id": uuid.uuid4()}),
        (data["owner"], empty),
    ]:
        response = await api.get(
            "/api/v1/qc/sessions/previews",
            params={"ids": str(session["id"])},
            headers=user["headers"],
        )
        answers.append((response.status_code, response.json()))
    assert answers[0] == answers[1] == answers[2]


@pytest.mark.parametrize(
    "params",
    [
        {},
        {"ids": ""},
        {"ids": "1"},
        {"ids": f"{uuid.uuid4()},"},
        {"ids": ",".join(str(uuid.uuid4()) for _ in range(25))},
        {"ids": str(uuid.uuid4()), "limit": 0},
        {"ids": str(uuid.uuid4()), "limit": 7},
    ],
)
async def test_unusable_parameters_are_refused(api, world, params):
    response = await api.get(
        "/api/v1/qc/sessions/previews", params=params, headers=world.user()["headers"]
    )
    assert response.status_code == 422, response.text


async def test_the_number_of_statements_does_not_depend_on_the_number_of_sessions(api, world):
    async def statements(count: int) -> int:
        admin = world.user("admin")
        # Each in a project of its own
        sessions = [review(world, images_count=2)["session"] for _ in range(count)]
        with recorded_statements() as sent:
            assert len(await previews(api, admin, *sessions)) == count
        return len(sent)

    assert await statements(1) == await statements(24) <= 7


# ---------------------------------------------------------------------------
# Items: several verdicts, reasons, pictures
# ---------------------------------------------------------------------------
@pytest.fixture
async def judged(api, world):
    """Seven images: refine for two reasons and once without, bad twice for the first of these reasons, good and one not judged."""
    data = review(world, images_count=7)
    votes = [
        ("refine", "Loose outline"),
        ("refine", "Wrong label"),
        ("refine", None),
        ("bad", "Loose outline"),
        ("bad", "Loose outline"),
        ("good", None),
    ]
    for image, (verdict, tag) in zip(data["images"], votes):
        await vote(api, data["session"], data["owner"], image, verdict, tag=tag)
    return data


async def test_several_verdicts_at_once(api, judged):
    keys = [str(image["id"]) for image in judged["images"]]
    ask = (api, judged["session"], judged["owner"])
    page = await items(*ask, "refine", "bad", "disputed")
    assert [item["item_key"] for item in page["items"]] == keys[:5]
    assert [item["tag"] for item in page["items"]] == [
        "Loose outline",
        "Wrong label",
        None,
        "Loose outline",
        "Loose outline",
    ]
    assert page["total"] == 5
    assert page["reasons"] == [
        {"tag": "Loose outline", "count": 3},
        {"tag": "Wrong label", "count": 1},
    ]
    rest = await items(*ask, "refine", "bad", limit=2, offset=3)
    assert [item["item_key"] for item in rest["items"]] == keys[3:5]
    assert rest["total"] == 5
    # The same verdict twice is no more than once
    assert (await items(*ask, "bad", "bad"))["total"] == 2


async def test_one_reason_narrows_the_items_but_not_the_reasons(api, judged):
    keys = [str(image["id"]) for image in judged["images"]]
    ask = (api, judged["session"], judged["owner"])
    page = await items(*ask, "refine", "bad", tag="Loose outline", limit=2)
    assert [item["item_key"] for item in page["items"]] == [keys[0], keys[3]]
    assert page["total"] == 3
    assert [reason["count"] for reason in page["reasons"]] == [3, 1]
    refine = await items(*ask, "refine", tag="Loose outline")
    assert (refine["total"], [r["count"] for r in refine["reasons"]]) == (1, [1, 1])
    assert (await items(*ask, "bad", tag="Something else"))["total"] == 0


async def test_a_single_verdict_is_asked_as_before(api, judged):
    response = await api.get(
        f"/api/v1/qc/sessions/{judged['session']['id']}/items?verdict=bad",
        headers=judged["owner"]["headers"],
    )
    page = response.json()["data"]
    assert (page["total"], response.json()["message"]) == (2, "2 item(s)")
    assert {"item_key", "verdict", "image_id", "job_id", "filename", "s3_key", "crop_url"} <= set(
        page["items"][0]
    )


@pytest.mark.parametrize(
    "params", [{}, {"verdict": "great"}, {"verdict": ["bad", "great"]}, {"tag": "x" * 256}]
)
async def test_unusable_item_parameters_are_refused(api, judged, params):
    if "tag" in params:
        params = {"verdict": "bad"} | params
    response = await api.get(
        f"/api/v1/qc/sessions/{judged['session']['id']}/items",
        params=params,
        headers=judged["owner"]["headers"],
    )
    assert response.status_code == 422, response.text


async def test_items_carry_their_picture(api, world):
    data = review(world, images_count=1)
    outside = world.image(data["job"], sequence_number=5)
    world.polygon(outside, data["label"])
    for item in (data["images"][0], outside, "not-an-id"):
        await vote(api, data["session"], data["owner"], item, "bad")
    first, second, third = (await items(api, data["session"], data["owner"], "bad"))["items"]
    [[preview]] = (await previews(api, data["owner"], data["session"])).values()
    assert first["picture"] == preview
    # Outside the pool there is no picture, but still the file name
    assert second["picture"] is None and second["filename"] == outside["filename"]
    assert third["picture"] is third["filename"] is None


async def test_a_crop_carries_the_picture_it_is_from(api, world):
    data = review(world, images_count=1, mode="roi")
    other = world.polygon(data["images"][0], data["label"])
    for outline in (data["outlines"][0], other):
        await vote(api, data["session"], data["owner"], outline, "bad")
    page = await items(api, data["session"], data["owner"], "bad")
    assert [item["picture"]["id"] for item in page["items"]] == 2 * shared_ids(*data["images"])
    assert all(item["crop_url"] for item in page["items"])


async def test_items_of_a_closed_session_answer_like_an_unknown_one(api, world):
    data = review(world)
    limited = world.user()
    other = world.job(world.task(data["project"]))
    world.member(data["project"], limited, "maintainer", allowed_job_ids=[other["id"]])
    await vote(api, data["session"], data["owner"], data["images"][0], "bad", tag="Wrong label")
    for session_id in (data["session"]["id"], uuid.uuid4()):
        response = await api.get(
            f"/api/v1/qc/sessions/{session_id}/items",
            params={"verdict": ["bad", "refine"], "tag": "Wrong label"},
            headers=limited["headers"],
        )
        assert (response.status_code, response.json()) == (404, MISSING_SESSION)


async def test_the_statements_for_items_and_queue_do_not_grow(api, world):
    async def statements(size: int) -> list[int]:
        data = review(world, images_count=size)
        counts = []
        with recorded_statements() as sent:
            queue = await api.get(
                f"/api/v1/qc/sessions/{data['session']['id']}/queue",
                headers=data["owner"]["headers"],
            )
        assert len(queue.json()["data"]["items"]) == size
        counts.append(len(sent))
        for image in data["images"]:
            await vote(api, data["session"], data["owner"], image, "bad")
        with recorded_statements() as sent:
            assert (await items(api, data["session"], data["owner"], "bad"))["total"] == size
        return [*counts, len(sent)]

    assert await statements(1) == await statements(8)


# ---------------------------------------------------------------------------
# The queue: thumbnail and annotator
# ---------------------------------------------------------------------------
async def test_the_queue_names_the_annotator_and_the_thumbnail(api, world):
    data = review(world, images_count=1)
    people = [world.user(full_name="Ann Otator"), world.user(full_name="", username="no-name")]
    expected = [(data["images"][0], None)]
    for number, person in enumerate(people, start=1):
        # The job went to somebody else afterwards, who added one box
        job = world.job(world.task(data["project"]), assignee_id=data["owner"]["id"])
        image = frame(world, job, number)
        for maker in (person, person, data["owner"]):
            world.box(image, data["label"], created_by=maker["id"])
        expected.append((image, person["full_name"] or person["username"]))
    outside = world.image(data["job"], sequence_number=9)
    world.box(outside, data["label"])
    session = session_for(world, data["project"])
    response = await api.get(
        f"/api/v1/qc/sessions/{session['id']}/queue", headers=data["owner"]["headers"]
    )
    found = {
        item["image_id"]: (item["thumbnail_url"], item["annotated_by"])
        for item in response.json()["data"]["items"]
    }
    assert found == {
        str(image["id"]): (
            "/api/v1/share/thumbnail/"
            + world.row(shared_images, image["shared_image_id"])["file_path"],
            name,
        )
        for image, name in expected
    } | {str(outside["id"]): (None, None)}


# ---------------------------------------------------------------------------
# Sending a verdict again with its reason
# ---------------------------------------------------------------------------
def rows_of(world, table, session, item) -> list[dict]:
    return world.rows(
        table, table.c.session_id == session["id"], table.c.item_key == str(item["id"])
    )


@pytest.mark.parametrize("length, status", [(255, 200), (256, 422)])
@pytest.mark.parametrize("path", ["verdict", "verdicts/bulk"])
async def test_a_reason_has_at_most_255_characters(api, world, path, length, status):
    data = review(world, images_count=1)
    entry = {"item_key": str(data["images"][0]["id"]), "verdict": "bad", "tag": "ä" * length}
    response = await api.post(
        f"/api/v1/qc/sessions/{data['session']['id']}/{path}",
        json=entry if path == "verdict" else {"items": [entry]},
        headers=data["owner"]["headers"],
    )
    assert response.status_code == status, response.text
    assert len(rows_of(world, qc_verdicts, data["session"], data["images"][0])) == (status == 200)


@pytest.mark.parametrize(
    "config, others, before",
    [
        # One reviewer settles it
        ({"replicas": 1}, [], ("refine", True, 1)),
        # Two are needed and this is the first
        ({"replicas": 2}, [], ("refine", False, 1)),
        # Settled by two of the same opinion
        ({"replicas": 2}, ["refine"], ("refine", True, 2)),
        # Two of different opinions wait for a third
        ({"replicas": 2, "max_votes": 3}, ["bad"], ("refine", False, 2)),
        # Two of different opinions are all there will be
        ({"replicas": 2, "max_votes": 2}, ["bad"], ("disputed", True, 2)),
        ({"replicas": 3, "max_votes": 3}, ["bad", "good"], ("disputed", True, 3)),
        ({"replicas": 3}, ["refine", "bad"], ("refine", True, 3)),
    ],
)
async def test_a_verdict_sent_again_with_a_reason_replaces_the_first(
    api, world, config, others, before
):
    data = review(world, images_count=1, config={"agreement_threshold": 0.66} | config)
    session, me, item = data["session"], data["owner"], data["images"][0]
    expected = dict(zip(("verdict", "settled", "n_votes"), before))

    def state(answer: dict) -> dict:
        assert answer["consolidated"]["n_votes"] == len(others) + 1
        return {key: answer["consolidated"][key] for key in expected}

    answer = await vote(api, session, me, item, "refine")
    for verdict in others:
        other = world.user()
        world.member(data["project"], other)
        answer = await vote(api, session, other, item, verdict)
    assert state(answer) == expected

    # Twice, as a reviewer can also change the reason
    for tag in ("Loose outline", "Wrong label"):
        answer = await vote(api, session, me, item, "refine", tag=tag)
        assert state(answer) == expected
        assert answer["consolidated"]["tag"] == tag
        assert answer["stats"]["by_verdict"] == {expected["verdict"]: 1}
        assert answer["stats"]["reviewed"] == 1
    mine = [
        row for row in rows_of(world, qc_verdicts, session, item) if row["reviewer_id"] == me["id"]
    ]
    assert [(row["verdict"], row["tag"]) for row in mine] == [("refine", "Wrong label")]
    page = await items(api, session, me, expected["verdict"])
    assert (page["total"], page["reasons"]) == (1, [{"tag": "Wrong label", "count": 1}])

    answer = await undo(api, session, me, item)
    left = rows_of(world, qc_verdicts, session, item)
    assert len(left) == len(others) and me["id"] not in {row["reviewer_id"] for row in left}
    stored = rows_of(world, qc_consolidated, session, item)
    if others:
        [row] = stored
        assert (row["n_votes"], row["tag"]) == (len(others), None)
        assert str(me["id"]) not in row["votes"]
    else:
        assert stored == []
        assert answer["consolidated"]["verdict"] is None
        assert answer["stats"]["reviewed"] == 0


# ---------------------------------------------------------------------------
# How many crops there are, and items asked for by name
# ---------------------------------------------------------------------------
async def ask(api, session, user, path: str, **params) -> dict:
    response = await api.get(
        f"/api/v1/qc/sessions/{session['id']}{path}", params=params, headers=user["headers"]
    )
    assert response.status_code == 200, response.text
    return response.json()["data"]


async def test_reviews_of_crops_say_how_many_there_are(api, world):
    data = review(world, images_count=3, mode="roi")
    project, owner = data["project"], data["owner"]
    world.polygon(data["images"][0], data["label"])
    # A box is no crop, an outline without corners is, and one in another job counts for the whole project
    world.box(data["images"][0], data["label"])
    world.polygon(data["images"][1], data["label"], bbox_x_min=None)
    other = world.job(world.task(project))
    world.polygon(frame(world, other, 0), data["label"])
    empty = world.job(world.task(project))
    elsewhere = review(world, mode="roi")
    sessions = {
        "job": (data["session"], 5),
        "whole": (session_for(world, project, mode="roi"), 6),
        "other": (session_for(world, project, other, mode="roi"), 1),
        "empty": (session_for(world, project, empty, mode="roi"), 0),
        "images": (session_for(world, project, data["job"]), None),
        # Its job is in another project, so it covers nothing
        "stray": (session_for(world, project, elsewhere["job"], mode="roi"), 0),
    }
    listed = await api.get(
        "/api/v1/qc/sessions", params={"project_id": project["id"]}, headers=owner["headers"]
    )
    totals = {row["id"]: row["total_crops"] for row in listed.json()["data"]}
    assert totals == {str(session["id"]): total for session, total in sessions.values()}
    for session, total in sessions.values():
        one = await ask(api, session, owner, "")
        assert one["total_crops"] == total
        if total is not None:
            assert (await ask(api, session, owner, "/roi-tiles"))["remaining"] == total
    before = await ask(api, data["session"], owner, "")
    assert before["total_items"] == 3
    await vote(api, data["session"], owner, data["outlines"][0])
    after = await ask(api, data["session"], owner, "")
    assert (after["total_crops"], after["stats"]["reviewed"]) == (5, 1)


async def test_the_statements_for_the_session_list_do_not_grow(api, world):
    async def statements(count: int) -> int:
        data = review(world, images_count=1, mode="roi")
        for _ in range(count):
            job = world.job(world.task(data["project"]))
            session_for(world, data["project"], job, mode="roi")
            session_for(world, data["project"], mode="roi")
        with recorded_statements() as sent:
            listed = await api.get(
                "/api/v1/qc/sessions",
                params={"project_id": data["project"]["id"]},
                headers=data["owner"]["headers"],
            )
        assert len(listed.json()["data"]) == 2 * count + 1
        return len(sent)

    assert await statements(1) == await statements(6)


async def test_one_item_of_the_queue_can_be_asked_for(api, world):
    data = review(world, images_count=3)
    owner, session = data["owner"], data["session"]
    second = str(data["images"][1]["id"])
    everything = await ask(api, session, owner, "/queue")
    await vote(api, session, owner, second, "bad")
    assert second not in [
        i["item_key"] for i in (await ask(api, session, owner, "/queue"))["items"]
    ]
    found = await ask(api, session, owner, "/queue", item_key=second)
    assert found == {"items": [everything["items"][1]], "remaining": 1, "mode": "instance"}
    # An image can be opened by name when its annotations are gone
    bare = str(frame(world, data["job"], 8)["id"])
    assert [
        i["item_key"] for i in (await ask(api, session, owner, "/queue", item_key=bare))["items"]
    ] == [bare]


async def test_some_crops_can_be_asked_for(api, world):
    data = review(world, images_count=4, mode="roi")
    owner, session = data["owner"], data["session"]
    keys = [str(outline["id"]) for outline in data["outlines"]]
    await vote(api, session, owner, keys[0], "bad")

    async def tiles(*item_key, **params) -> list[str]:
        page = await ask(api, session, owner, "/roi-tiles", item_key=list(item_key), **params)
        assert page["remaining"] == len(page["tiles"])
        assert page["classes"][0]["count"] == 4
        assert all(tile["crop_url"] for tile in page["tiles"])
        return sorted(tile["item_key"] for tile in page["tiles"])

    assert await tiles(keys[0]) == keys[:1]
    assert await tiles(keys[0], keys[2], keys[2]) == sorted([keys[0], keys[2]])
    # The limit is for the next ones, not for those with a name
    assert await tiles(*keys, limit=1) == sorted(keys)
    assert await tiles(*keys, label_id=str(uuid.uuid4())) == []
    assert await tiles(keys[1], *(str(uuid.uuid4()) for _ in range(199))) == [keys[1]]


@pytest.mark.parametrize("mode", ["instance", "roi"])
async def test_an_item_outside_the_review_is_answered_like_an_unknown_one(api, world, mode):
    data = review(world, mode=mode)
    owner = data["owner"]
    other = frame(world, world.job(world.task(data["project"])), 0)
    foreign = review(world, mode=mode)
    outside = {
        "/queue": [other, foreign["images"][0]],
        "/roi-tiles": [world.polygon(other, data["label"]), foreign["outlines"][0]],
    }
    for path, rows in outside.items():
        answers = [
            await ask(api, data["session"], owner, path, item_key=key)
            for key in (*(str(row["id"]) for row in rows), str(uuid.uuid4()), "not-an-id", "")
        ]
        assert answers[0]["remaining"] == 0
        assert answers[0].get("items", answers[0].get("tiles")) == []
        assert all(answer == answers[0] for answer in answers)


async def test_a_closed_session_does_not_answer_for_an_item(api, world):
    data = review(world)
    limited = world.user()
    other = world.job(world.task(data["project"]))
    world.member(data["project"], limited, "maintainer", allowed_job_ids=[other["id"]])
    for path, row in (("queue", data["images"][0]), ("roi-tiles", data["outlines"][0])):
        for session_id in (data["session"]["id"], uuid.uuid4()):
            response = await api.get(
                f"/api/v1/qc/sessions/{session_id}/{path}",
                params={"item_key": str(row["id"])},
                headers=limited["headers"],
            )
            assert (response.status_code, response.json()) == (404, MISSING_SESSION)


async def test_at_most_200_crops_can_be_named(api, world):
    data = review(world, mode="roi")
    response = await api.get(
        f"/api/v1/qc/sessions/{data['session']['id']}/roi-tiles",
        params={"item_key": [str(uuid.uuid4()) for _ in range(201)]},
        headers=data["owner"]["headers"],
    )
    assert response.status_code == 422, response.text


def test_the_reason_of_an_outvoted_reviewer_is_left_out():
    # Not above: importing it settles the folder for crops, which `router_support` changes for the tests
    from app.services.qc import consolidate_votes

    def consolidated(*votes):
        votes = [
            {"reviewer_id": number, "verdict": verdict, "tag": tag}
            for number, (verdict, tag) in enumerate(votes)
        ]
        return consolidate_votes(votes, {"replicas": 3, "agreement_threshold": 0.66})

    outvoted = consolidated(("refine", None), ("refine", None), ("bad", "Wrong label"))
    assert (outvoted["verdict"], outvoted["tag"]) == ("refine", None)
    disputed = consolidated(("good", None), ("refine", None), ("bad", "Wrong label"))
    assert (disputed["verdict"], disputed["tag"]) == ("disputed", "Wrong label")
