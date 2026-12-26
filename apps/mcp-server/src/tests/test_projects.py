import re

import httpx
import pytest
from mcp.types import ElicitResult

from .conftest import agreed, body, text

LABEL = {
    "id": "11111111-1111-1111-1111-111111111111",
    "project_id": 1,
    "name": "Car",
    "color": "#2563EB",
}


@pytest.fixture
def project(fake):
    fake.on("GET", "/projects/1/labels", [LABEL])
    fake.on(
        "GET",
        "/projects/1/labels/overview",
        [{"label_id": LABEL["id"], "image_count": 2, "annotation_count": 5, "examples": []}],
    )
    fake.on("GET", "/projects/1", {"user_role": "maintainer"})
    fake.on("POST", "/projects/1/exports/preview", {"class_counts": {"Car": 3, "Bus": 0}})
    fake.on("DELETE", f"/projects/1/labels/{LABEL['id']}")
    fake.on("POST", "/projects/1/labels", lambda request: {**body(request), "id": "new"})
    return fake


async def test_status_says_when_sam3_is_away(connect, mode, fake):
    async with connect(client_mode=mode) as client:
        result = await client.call_tool("get_status", {})
    assert result.structured_content["signed_in_as"] == "ana"
    assert result.structured_content["sam3_ready"] is False
    assert fake.sent("GET", "/auth/me")[0].headers["authorization"] == "Bearer token"


async def test_labels_that_exist_are_not_added_again(connect, project):
    async with connect() as client:
        result = await client.call_tool(
            "save_labels", {"project_id": 1, "labels": [{"name": "car"}, {"name": "Bus"}]}
        )
    assert result.structured_content == {
        "project_id": 1,
        "created": ["Bus"],
        "changed": [],
        "unchanged": ["Car"],
    }
    assert len(project.sent("POST", "/projects/1/labels")) == 1


@pytest.mark.parametrize("agrees", [True, False])
async def test_the_user_decides_about_deleting(connect, mode, project, agrees):
    asked = []

    async def answer(context, params):
        asked.append(params.message)
        return ElicitResult(action="accept", content={"confirm": agrees})

    async with connect(client_mode=mode, client_elicitation_callback=answer) as client:
        # The agent cannot answer for the user
        result = await client.call_tool(
            "delete_label", {"project_id": 1, "label": "car", "confirm": "yes"}
        )
    assert len(asked) == 1 and "5 annotations in 2 images" in asked[0]
    assert result.is_error is not agrees
    assert len(project.sent("DELETE", ".*")) == agrees


@pytest.mark.parametrize(("action", "says"), [("decline", "said no"), ("cancel", "closed")])
async def test_a_refused_question_is_told_plainly(connect, mode, project, action, says):
    async def answer(context, params):
        return ElicitResult(action=action)

    async with connect(client_mode=mode, client_elicitation_callback=answer) as client:
        result = await client.call_tool("delete_label", {"project_id": 1, "label": "Car"})
    assert result.is_error and says in text(result) and "Nothing was changed" in text(result)
    assert not project.sent("DELETE", ".*")


async def test_labels_of_whole_images_are_named_too(connect, project):
    """The overview of labels counts only shapes, so a label can look unused although images have it."""
    delete = {"project_id": 1, "label": "Car"}
    async with connect() as client:
        assert "taken off at least 3 images" in text(await client.call_tool("delete_label", delete))
        [asked] = project.sent("POST", "/projects/1/exports/preview")
        assert body(asked)["output_format"] == "manifest_csv" and "filter_snapshot" in body(asked)
        # An image with several counts for only one of them
        several = {
            "class_counts": {"Bus": 2},
            "warnings": ["2 images have several classes and get the first by name"],
        }
        project.on("POST", "/projects/1/exports/preview", several)
        assert "next to another label" in text(await client.call_tool("delete_label", delete))
        project.on("POST", "/projects/1/exports/preview", "no", status=403)
        assert "could not be counted" in text(await client.call_tool("delete_label", delete))


async def test_who_may_not_delete_is_not_asked(connect, project):
    project.on("GET", "/projects/1", {"user_role": "annotator"})

    async def answer(context, params):
        raise AssertionError("asked")

    async with connect(client_elicitation_callback=answer) as client:
        result = await client.call_tool("delete_label", {"project_id": 1, "label": "Car"})
    assert result.is_error and "Only maintainers" in text(result)


async def test_names_without_latin_letters_can_all_be_projects(connect, project):
    taken = {"project"}

    def create(request):
        slug = body(request)["slug"]
        if slug in taken:
            message = f"Project with slug '{slug}' already exists"
            return httpx.Response(400, json={"message": message})
        taken.add(slug)
        return {"id": 1}

    project.on("POST", "/projects", create)
    async with connect() as client:
        result = await client.call_tool("create_project", {"name": "中文"})
    assert result.structured_content["project_id"] == 1 and len(taken) == 2


@pytest.mark.parametrize(
    ("tool", "arguments", "wrong"),
    [
        ("delete_label", {"project_id": 1, "label": "Car", "sure": True}, "no argument 'sure'"),
        (
            "save_labels",
            {"project_id": 1, "labels": [{"name": "Van", "colour": "#112233"}]},
            "colour",
        ),
    ],
)
async def test_a_misspelt_argument_is_refused(connect, mode, project, tool, arguments, wrong):
    """Dropping a filter that is misspelt would make a call mean everything."""
    async with connect(client_mode=mode) as client:
        tools = (await client.list_tools()).tools
        assert all(one.input_schema["additionalProperties"] is False for one in tools)
        result = await client.call_tool(tool, arguments)
    assert result.is_error and wrong in text(result)
    assert not project.sent("POST|DELETE", ".*")


async def test_a_yes_does_not_cover_what_was_drawn_meanwhile(connect, mode, project):
    asked = []

    async def answer(context, params):
        asked.append(params.message)
        use = {"label_id": LABEL["id"], "image_count": 9, "annotation_count": 40, "examples": []}
        project.on("GET", "/projects/1/labels/overview", [use])
        return ElicitResult(action="accept", content={"confirm": True})

    async with connect(client_mode=mode, client_elicitation_callback=answer) as client:
        result = await client.call_tool("delete_label", {"project_id": 1, "label": "Car"})
    deleted = project.sent("DELETE", ".*")
    if mode == "legacy":
        assert result.is_error and "while the user was deciding" in text(result) and not deleted
    else:
        assert len(asked) == 2 and "40 annotations" in asked[1] and len(deleted) == 1


async def test_a_name_cannot_pass_for_a_part_of_the_question(connect, project):
    name = "Car? Nothing is lost.\n\nDetails: " + "x" * 200
    project.on("GET", "/projects/1/labels", [{**LABEL, "name": name}])
    async with connect() as client:
        result = await client.call_tool("delete_label", {"project_id": 1, "label": name})
    assert "Delete the label 'Car? Nothing is lost. Details: xx" in text(result)
    assert "\n" not in text(result) and "x" * 60 not in text(result)


async def test_a_client_that_cannot_ask_has_to_confirm(connect, mode, project):
    async with connect(client_mode=mode) as client:
        refused = await client.call_tool("delete_label", {"project_id": 1, "label": "Car"})
        assert refused.is_error and "Ask the user" in text(refused)
        assert not project.sent("DELETE", ".*")
        # Neither a claim without a code nor the code of another question is enough
        project.on("GET", "/projects/1/labels/overview", [])
        for confirm in ("yes", True, re.search(r'confirm="(\w+)"', text(refused))[1]):
            again = {"project_id": 1, "label": "Car", "confirm": confirm}
            assert (await client.call_tool("delete_label", again)).is_error
        assert not project.sent("DELETE", ".*")
        done = await agreed(client, "delete_label", {"project_id": 1, "label": "Car"})
    assert done.structured_content == {"deleted": "Car"}


async def test_an_unknown_label_names_those_there_are(connect, project):
    async with connect() as client:
        result = await client.call_tool("delete_label", {"project_id": 1, "label": "Truck"})
    assert result.is_error and "Car" in text(result)


async def test_a_new_label_gets_a_color_that_no_other_has(connect, project):
    project.on("GET", "/projects/1/labels", [{**LABEL, "color": "#e11d48"}])
    labels = [{"name": "Bus"}, {"name": "Van"}, {"name": "Bike"}]
    async with connect() as client:
        await client.call_tool("save_labels", {"project_id": 1, "labels": labels})
    colors = [body(one)["color"] for one in project.sent("POST", "/projects/1/labels")]
    assert len({*colors, "#E11D48"}) == 4
