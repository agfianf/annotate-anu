import pytest
from mcp.types import ElicitResult

from annotateanu_mcp import server
from annotateanu_mcp.tools import work

from .conftest import agreed, body, text

ANA, BEN = "00000000-0000-0000-0000-00000000000a", "00000000-0000-0000-0000-00000000000b"
CAR = "11111111-1111-1111-1111-111111111111"
IMAGE = "22222222-2222-2222-2222-222222222222"


@pytest.fixture(autouse=True)
def only_work(monkeypatch):
    monkeypatch.setattr(server, "TOOLSETS", [work.toolset])


def task(task_id=7, **changes):
    return {
        "id": task_id,
        "project_id": 1,
        "name": f"Task {task_id}",
        "status": "in_progress",
        "split": None,
        "total_images": 4,
        "annotated_images": 1,
        "assignee": None,
        "job_assignees": [],
        "is_archived": False,
        **changes,
    }


def job(job_id=3, person=None, **changes):
    return {
        "id": job_id,
        "task_id": 7,
        "status": "in_progress",
        "total_images": 4,
        "annotated_images": 1,
        "assignee_id": person and person["id"],
        "assignee": person,
        "rejection_reason": None,
        "is_archived": False,
        **changes,
    }


ana, ben = {"id": ANA, "username": "ana"}, {"id": BEN, "username": "Ben"}


@pytest.fixture
def project(fake):
    fake.on("GET", "/auth/me", {**ana, "role": "member"})
    fake.on(
        "GET",
        "/projects/1/members",
        [{"user_id": person["id"], "role": "annotator", "user": person} for person in (ana, ben)],
    )
    return fake


@pytest.fixture
def one_job(project):
    """A job with settings a test can change: its status, the caller's role, and what is left to do."""

    class State:
        status, role, left, suggested, reason = "in_progress", "maintainer", 0, 0, None

    state = State()

    def detail(_=None):
        own = job(status=state.status, person=ben, rejection_reason=state.reason)
        labels = [{"id": CAR, "name": "Car", "color": "#2563EB"}]
        # A job by itself comes without the person, as api-core answers it
        return {**own, "assignee": None, "project_id": 1, "image_count": 4, "labels": labels}

    def moved(status):
        def answer(_):
            state.status = status
            return {**detail(), "status": status}

        return answer

    project.on("GET", "/jobs/3", detail)
    project.on("GET", "/tasks/7", task())
    project.on("GET", "/tasks/7/jobs", lambda _: [job(2), job(3, ben)])
    project.on("GET", "/projects/1", lambda _: {"id": 1, "user_role": state.role})
    project.on(
        "GET",
        "/jobs/3/predictions",
        lambda _: {
            "images": {IMAGE: state.suggested} if state.suggested else {},
            "labels": [{"label_id": CAR, "open": state.suggested}] if state.suggested else [],
        },
    )
    row = {"id": IMAGE, "filename": "a.jpg", "is_annotated": False}
    project.on(
        "GET",
        "/jobs/3/images",
        lambda _: {"images": [row] if state.left else [], "total": state.left},
    )
    project.on("POST", "/jobs/3/start", moved("in_progress"))
    project.on("POST", "/jobs/3/complete", moved("completed"))
    project.on("POST", "/jobs/3/assign", lambda _: detail())
    project.on("POST", "/jobs/3/unassign", moved("pending"))
    project.on(
        "POST",
        "/jobs/3/approve",
        lambda request: moved("approved" if body(request)["is_approved"] else "rejected")(request),
    )
    project.on("PATCH", "/jobs/3", lambda request: moved(body(request)["status"])(request))
    project.state = state
    return project


def changes(fake):
    return [
        (request.method, request.url.path.removeprefix("/api/v1"))
        for request in fake.requests
        if request.method != "GET"
    ]


# Tasks


async def test_tasks_come_with_their_jobs_counted(connect, project):
    rows = [task(9, assignee=ana, job_assignees=[ben, ana]), task(8)]
    project.on("GET", "/projects/1/tasks", rows)
    project.on("GET", "/tasks/9/jobs", [job(1), job(2), job(3, status="approved")])
    async with connect() as client:
        result = await client.call_tool(
            "list_tasks", {"project_id": 1, "status": "in_progress", "limit": 1}
        )
    listed = result.structured_content
    assert listed["total"] == 2 and len(listed["tasks"]) == 1
    assert listed["tasks"][0]["jobs"] == {"in_progress": 2, "approved": 1}
    assert listed["tasks"][0]["assignees"] == ["Ben", "ana"]
    # api-core passes over a parameter it does not know, and would answer with every task
    query = project.sent("GET", "/projects/1/tasks")[0].url.params
    assert query["task_status"] == "in_progress" and query["include_archived"] == "false"
    assert not project.sent("GET", "/tasks/8/jobs")


@pytest.fixture
def share(project):
    """Resolves paths as api-core does: what is missing or no image is passed over in silence."""
    there = ["a/1.jpg", "a/2.jpg", "a/.trash/3.jpg", "a/deep/4.jpg", "b.png"]

    def resolve(request):
        asked = body(request)["paths"]
        files = [f for f in there if any(f == p or not p or f.startswith(p + "/") for p in asked)]
        return {"files": files, "total_count": len(files)}

    def create(request):
        sent = body(request)
        return {
            "task": task(12),
            "jobs": [job(n) for n in range(30, 32)],
            "total_images": len(sent["file_paths"]) - 1,
            "duplicate_count": 1,
            "duplicate_filenames": sent["file_paths"][-1:],
        }

    project.on("POST", "/share/resolve-selection", resolve)
    project.on("POST", "/projects/1/tasks/create-with-file-paths", create)
    return project


CREATED = "/projects/1/tasks/create-with-file-paths"


async def test_a_task_names_the_files_that_could_not_be_read(connect, share):
    async with connect() as client:
        result = await client.call_tool(
            "create_task",
            {
                "project_id": 1,
                "name": "Night",
                "paths": ["/a/", "b.png", "./b.png"],
                "images_per_job": 2,
                "split": "val",
                "assignee": "ben",
                "random_order": True,
            },
        )
    made = result.structured_content
    assert made["task_id"] == 12 and made["job_ids"] == [30, 31] and made["images"] == 3
    assert made["unreadable"] == ["b.png"] and made["unreadable_total"] == 1
    assert body(share.sent("POST", CREATED)[0]) == {
        "name": "Night",
        "split": "val",
        "assignee_id": BEN,
        "chunk_size": 2,
        "distribution_order": "random",
        # One spelling for each file, and nothing that browse_files would not have shown
        "file_paths": ["a/1.jpg", "a/2.jpg", "a/deep/4.jpg", "b.png"],
    }


@pytest.mark.parametrize(
    ("change", "said"),
    [
        ({"paths": ["a", "a/typo.jpg", "empty"]}, "2 of 3 paths are missing or have no images"),
        ({"paths": ["a/../../etc"]}, "Leave out '..'"),
        ({"assignee": "carl"}, "Members: Ben, ana"),
    ],
)
async def test_nothing_is_created_from_a_wrong_request(connect, share, change, said):
    arguments = {"project_id": 1, "name": "x", "paths": ["a"], **change}
    async with connect() as client:
        result = await client.call_tool("create_task", arguments)
    assert result.is_error and said in text(result)
    assert not share.sent("POST", CREATED)


async def test_more_images_than_a_task_takes_are_refused(connect, share):
    files = [f"a/{n}.jpg" for n in range(10_001)]
    share.on("POST", "/share/resolve-selection", {"files": files, "total_count": len(files)})
    async with connect() as client:
        result = await client.call_tool(
            "create_task", {"project_id": 1, "name": "x", "paths": ["a"]}
        )
    assert result.is_error and "10001 images" in text(result)
    assert not share.sent("POST", CREATED)


async def test_a_dry_run_only_counts(connect, share):
    share.on("GET", "/projects/1/explore", {"total": 3})
    arguments = {"project_id": 1, "name": "x", "paths": [""], "images_per_job": 3, "dry_run": True}
    async with connect() as client:
        result = await client.call_tool("create_task", arguments)
    assert result.structured_content["images"] == 4 and result.structured_content["jobs"] == 2
    assert result.structured_content["task_id"] is None
    assert result.structured_content["already_in_project"] == 3
    assert share.sent("GET", "/projects/1/explore")[0].url.params["filepath_pattern"] == "*"
    assert not share.sent("POST", CREATED)


# Lists of jobs


async def test_my_jobs_are_found_in_every_project(connect, project):
    project.on("GET", "/projects", [{"id": 1}, {"id": 2}])
    project.on("GET", "/projects/1/tasks", [task(7, job_assignees=[ana, ben]), task(8)])
    project.on("GET", "/projects/2/tasks", [task(9, project_id=2, job_assignees=[ana])])
    project.on("GET", "/tasks/7/jobs", [job(1, ana, status="pending"), job(2, ben)])
    returned = job(5, ana, status="rejected", rejection_reason="Too loose")
    project.on("GET", "/tasks/9/jobs", [job(4, ana, status="approved"), returned])
    async with connect() as client:
        result = await client.call_tool("list_jobs", {"mine": True, "status": "open"})
    listed = result.structured_content
    assert [row["job_id"] for row in listed["jobs"]] == [5, 1]
    assert listed["jobs"][0]["returned_because"] == "Too loose"
    assert listed["by_status"] == {"pending": 1, "approved": 1, "rejected": 1}
    assert not project.sent("GET", "/tasks/8/jobs")


async def test_jobs_need_a_place_to_look(connect, project):
    async with connect() as client:
        result = await client.call_tool("list_jobs", {})
    assert result.is_error and "mine=true" in text(result)


async def test_a_list_of_jobs_says_how_many_there_are(connect, project):
    project.on("GET", "/tasks/7", task())
    # Somebody can set any word as a status through the API
    project.on("GET", "/tasks/7/jobs", [job(n) for n in range(40)] + [job(99, status="odd")])
    async with connect() as client:
        result = await client.call_tool("list_jobs", {"task_id": 7, "limit": 5})
    assert len(result.structured_content["jobs"]) == 5
    assert result.structured_content["total"] == 41


# One job


async def test_a_job_says_who_has_it_what_is_left_and_what_comes_next(connect, one_job):
    one_job.state.left, one_job.state.suggested = 3, 5
    async with connect(web_url="https://label.example/") as client:
        result = await client.call_tool("get_job", {"job_id": 3})
    found = result.structured_content
    assert found["assignee"] == "Ben" and found["images_without_labels"] == 3
    assert found["open_suggestions"] == {"Car": 5}
    assert found["next_without_labels"][0]["suggestions"] == 5
    assert found["next_actions"] == ["complete", "assign"]
    assert found["link"] == "https://label.example/annotation?jobId=3"
    assert one_job.sent("GET", "/jobs/3/images")[0].url.params["annotated_only"] == "false"


async def test_images_of_a_job_come_in_pages(connect, one_job):
    one_job.state.left = 5
    async with connect() as client:
        result = await client.call_tool(
            "list_job_images", {"job_id": 3, "annotated": False, "page": 2, "limit": 2}
        )
        last = await client.call_tool("list_job_images", {"job_id": 3, "page": 3, "limit": 2})
    assert result.structured_content["next_page"] == 3
    assert last.structured_content["next_page"] is None
    first, second = one_job.sent("GET", "/jobs/3/images")
    assert dict(first.url.params) == {"annotated_only": "false", "page": "2", "page_size": "2"}
    assert "annotated_only" not in second.url.params


@pytest.mark.parametrize(
    ("status", "arguments", "sent"),
    [
        ("pending", {"action": "start"}, ("POST", "/jobs/3/start")),
        ("rejected", {"action": "start"}, ("POST", "/jobs/3/start")),
        ("in_progress", {"action": "complete"}, ("POST", "/jobs/3/complete")),
        ("assigned", {"action": "unassign"}, ("POST", "/jobs/3/unassign")),
        ("completed", {"action": "assign", "username": "ANA"}, ("POST", "/jobs/3/assign")),
    ],
)
async def test_these_changes_need_no_question(connect, one_job, status, arguments, sent):
    one_job.state.status = status

    async def answer(context, params):
        raise AssertionError(f"Asked: {params.message}")

    async with connect(client_elicitation_callback=answer) as client:
        result = await client.call_tool("change_job", {"job_id": 3, **arguments})
    assert not result.is_error, text(result)
    assert changes(one_job) == [sent]
    if arguments["action"] == "assign":
        assert body(one_job.sent("POST", ".*")[0]) == {"assignee_id": ANA}
        assert result.structured_content["assignee"] == "ana"


@pytest.mark.parametrize("agrees", [True, False])
@pytest.mark.parametrize(
    ("status", "action", "asks"),
    [
        ("in_progress", "complete", "Images without labels: 3 of 4. Suggestions still open: 5."),
        ("completed", "approve", "Images without labels: 3 of 4. Suggestions still open: 5."),
        ("approved", "return", "'approved', for more work with the reason 'Too loose'"),
    ],
)
async def test_the_user_decides(connect, mode, one_job, status, action, asks, agrees):
    one_job.state.status, one_job.state.left, one_job.state.suggested = status, 3, 5
    asked = []

    async def answer(context, params):
        asked.append(params.message)
        return ElicitResult(action="accept", content={"confirm": agrees})

    arguments = {"job_id": 3, "action": action, "confirm": "yes"}
    if action == "return":
        arguments["reason"] = "Too loose"
    async with connect(client_mode=mode, client_elicitation_callback=answer) as client:
        result = await client.call_tool("change_job", arguments)
    assert len(asked) == 1 and asks in asked[0]
    assert result.is_error is not agrees
    assert len(changes(one_job)) == agrees
    if action == "return" and agrees:
        sent = body(one_job.sent("POST", "/jobs/3/approve")[0])
        assert sent == {"is_approved": False, "rejection_reason": "Too loose"}


async def test_without_questions_the_agent_has_to_confirm(connect, mode, one_job):
    one_job.state.suggested = 1
    async with connect(client_mode=mode) as client:
        refused = await client.call_tool("change_job", {"job_id": 3, "action": "complete"})
        assert refused.is_error and "Ask the user" in text(refused) and not changes(one_job)
        done = await agreed(client, "change_job", {"job_id": 3, "action": "complete"})
    assert done.structured_content["next_actions"] == ["approve", "return", "assign"]


@pytest.mark.parametrize(
    ("status", "role", "action", "said"),
    [
        ("pending", "maintainer", "approve", "start, assign, unassign"),
        ("completed", "annotator", "approve", "you can: nothing"),
        ("approved", "maintainer", "assign", "you can: return"),
        ("in_progress", "viewer", "complete", "you can: nothing"),
        ("in_progress", "maintainer", "assign", "Say with username"),
    ],
)
async def test_what_cannot_be_done_is_said_before_the_user_is_asked(
    connect, one_job, status, role, action, said
):
    one_job.state.status, one_job.state.role = status, role

    async def answer(context, params):
        raise AssertionError(f"Asked: {params.message}")

    async with connect(client_elicitation_callback=answer) as client:
        result = await client.call_tool("change_job", {"job_id": 3, "action": action})
    assert result.is_error and said in text(result)
    assert not changes(one_job)


async def test_a_yes_to_a_job_does_not_cover_later_suggestions(connect, mode, one_job):
    one_job.state.suggested = 1
    asked = []

    async def answer(context, params):
        asked.append(params.message)
        one_job.state.suggested = 30
        return ElicitResult(action="accept", content={"confirm": True})

    async with connect(client_mode=mode, client_elicitation_callback=answer) as client:
        result = await client.call_tool("change_job", {"job_id": 3, "action": "complete"})
    if mode == "legacy":
        assert result.is_error and "while the user was deciding" in text(result)
        assert not changes(one_job)
    else:
        assert len(asked) == 2 and "still open: 30" in asked[1] and changes(one_job)


@pytest.mark.parametrize("role", ["annotator", "maintainer"])
async def test_older_apis_let_only_maintainers_take_up_returned_work(connect, one_job, role):
    one_job.state.status, one_job.state.role = "rejected", role
    async with connect() as client:
        one_job.on("POST", "/jobs/3/start", "Cannot start job with status 'rejected'", status=400)
        result = await client.call_tool("change_job", {"job_id": 3, "action": "start"})
    if role == "annotator":
        assert result.is_error and "only a maintainer" in text(result)
        assert not one_job.sent("PATCH", "/jobs/3")
    else:
        assert result.structured_content["status"] == "in_progress"


async def test_an_annotator_takes_up_returned_work(connect, one_job):
    one_job.state.status, one_job.state.role = "rejected", "annotator"
    async with connect() as client:
        seen = await client.call_tool("get_job", {"job_id": 3})
        result = await client.call_tool("change_job", {"job_id": 3, "action": "start"})
    assert seen.structured_content["next_actions"] == ["start"]
    assert result.structured_content["next_actions"] == ["complete"]
