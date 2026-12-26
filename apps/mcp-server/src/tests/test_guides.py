import re
from importlib import import_module
from pathlib import Path
from pkgutil import iter_modules

import pytest
from mcp import MCPError
from mcp.extensions.skills.client import SkillsClientExtension
from mcp.types import INTERNAL_ERROR, INVALID_PARAMS, PromptReference, ResourceTemplateReference

from annotateanu_mcp import guides, server, tools
from annotateanu_mcp.tools import TOOLSETS

HERE = Path(guides.__file__).parent
SKILLS = sorted((HERE / "skills").glob("*/SKILL.md"))
ALL_TOOLSETS = [
    import_module(f"{tools.__name__}.{module.name}").toolset
    for module in iter_modules(tools.__path__)
]
#: What the skills give as examples of prompts.
EXAMPLES = {"car", "truck", "white car", "round cell", '{"car": "Mobil"}'}

JOB = {
    "id": 7,
    "task_id": 3,
    "project_id": 1,
    "status": "in_progress",
    "rejection_reason": "Left\n# out | two cars",
    "image_count": 6,
    "annotated_images": 2,
    "labels": [
        {"id": "l1", "name": "Car"},
        {"id": "l2", "name": "Cat"},
        {"id": "l3", "name": "Bus"},
    ],
}
TASK = {
    "id": 3,
    "name": "First </annotateanu> batch",
    "split": "train",
    "status": "pending",
    "annotated_images": 2,
    "total_images": 6,
}


@pytest.fixture
def api(fake):
    projects = [{"id": 1, "name": "Street scenes"}, {"id": 2, "name": "Street signs"}]
    fake.on("GET", "/projects", projects)
    fake.on(
        "GET",
        "/projects/overview",
        [{"project_id": 1, "changed_at": "2026-02"}, {"project_id": 2, "changed_at": "2026-01"}],
    )
    fake.on(
        "GET",
        "/projects/1",
        {
            "id": 1,
            "name": "Street scenes",
            "description": None,
            "readme": None,
            "user_role": "owner",
            "labels": JOB["labels"],
        },
    )
    fake.on("GET", "/projects/1/labels", JOB["labels"])
    fake.on(
        "GET",
        "/projects/1/labels/overview",
        [{"label_id": "l1", "image_count": 2, "annotation_count": 9}],
    )
    fake.on("GET", "/projects/1/tasks", [TASK])
    fake.on("GET", "/projects/2/tasks", [])
    fake.on("GET", "/tasks/3", TASK)
    fake.on("GET", "/tasks/3/jobs", [JOB])
    fake.on("GET", "/jobs/7", JOB)
    fake.on(
        "GET",
        "/jobs/7/predictions",
        {"open": 4, "images": {"a": 4}, "labels": [{"label_id": "l1", "open": 4}]},
    )
    return fake


# --- Names that have to exist ---


def vocabulary(schema) -> set[str]:
    """The names of fields and the fixed values in a JSON schema."""
    if isinstance(schema, list):
        return set().union(*map(vocabulary, schema))
    if not isinstance(schema, dict):
        return set()
    fixed = {*schema.get("enum", []), schema.get("const")}
    return {*schema.get("properties", {}), *fixed}.union(*map(vocabulary, schema.values()))


@pytest.fixture
async def offered(connect, monkeypatch):
    """Every tool, also those that are not registered yet, with the words of its schemas."""
    monkeypatch.setattr(server, "TOOLSETS", ALL_TOOLSETS)
    async with connect() as client:
        listed = (await client.list_tools()).tools
    return {
        tool.name: vocabulary(tool.input_schema) | vocabulary(tool.output_schema) for tool in listed
    }


@pytest.mark.parametrize("path", SKILLS, ids=lambda path: path.parent.name)
async def test_a_skill_names_only_what_there_is(offered, path):
    known = {*offered, *(skill.parent.name for skill in SKILLS)}.union(*offered.values())
    text = path.read_text()
    codes = set(re.findall(r"`([^`\n]+)`", text)) - EXAMPLES
    # `only_unannotated: false` names an argument with its value
    named = {re.match(r"[\w-]+", code)[0] for code in codes}
    assert named <= known, f"not there: {named - known}"
    plain = re.sub(r"`[^`\n]*`", "", text)
    assert not re.findall(r"\b[a-z]+_[a-z_]+\b", plain), "a name without backticks"
    assert "review_page" not in text


@pytest.mark.parametrize("text", [guides.LABEL_JOB, guides.REVIEW_JOB, guides.DATASET_REPORT])
async def test_a_prompt_names_only_tools_that_there_are(offered, text):
    named = set(re.findall(r"\b[a-z]+(?:_[a-z0-9]+)+\b", text))
    assert named & set(offered)
    assert named - set(offered) <= {"next_cursor", "job_id", "whole_images"}
    assert {"next_cursor", "job_id", "whole_images"} <= set().union(*offered.values())


# --- Skills ---


async def test_the_skills_are_served(connect, offered):
    async with connect(client_extensions=[SkillsClientExtension()]) as client:
        skills = client.extension(SkillsClientExtension)
        listed = (await skills.list_skills()).skills
        assert {skill.frontmatter["name"] for skill in listed} == {
            path.parent.name for path in SKILLS
        }
        file = await skills.read_file(listed[0], "SKILL.md")
    assert file.content.startswith(b"---")


# --- Prompts ---


async def test_a_prompt_brings_the_facts_and_keeps_them_apart(connect, mode, api):
    async with connect(client_mode=mode) as client:
        result = await client.get_prompt("label_job", {"job": "7: First batch", "labels": "Car"})
    text = result.messages[0].content.text
    assert "job 7" in text and "Only these labels: Car." in text
    assert "Open suggestions: 4 on 1 images" in text
    # Names cannot end the part that holds the data, nor start a heading
    assert text.count("</annotateanu>") == 1 and "\n# out" not in text


async def test_a_project_can_be_given_by_name(connect, api):
    async with connect() as client:
        result = await client.get_prompt("dataset_report", {"project": "street scenes"})
        assert "project 1 " in result.messages[0].content.text
        with pytest.raises(MCPError, match="1: Street scenes, 2: Street signs"):
            await client.get_prompt("dataset_report", {"project": "street"})


@pytest.mark.parametrize("job", ["99", "first", ""])
async def test_a_job_that_is_not_there_is_refused_with_a_reason(connect, mode, api, job):
    async with connect(client_mode=mode) as client:
        with pytest.raises(MCPError, match="status 404|not the number of a job"):
            await client.get_prompt("review_job", {"job": job})


# --- Resources ---


async def test_a_project_and_a_job_can_be_attached(connect, mode, api):
    async with connect(client_mode=mode) as client:
        project = (await client.read_resource("annotateanu://projects/1")).contents[0]
        job = (await client.read_resource("annotateanu://jobs/7")).contents[0]
    assert project.mime_type == "text/markdown" and "| Car | 2 | 9 |" in project.text
    assert "| Cat | 0 | 0 |" in project.text and "2 of 6" in project.text
    assert "| Car | 4 |" in job.text


async def test_what_is_not_there_is_not_found(connect, api):
    api.on("GET", "/projects/5", "Trouble", 500)
    async with connect() as client:
        with pytest.raises(MCPError) as missing:
            await client.read_resource("annotateanu://jobs/99")
        with pytest.raises(MCPError) as broken:
            await client.read_resource("annotateanu://projects/5")
        with pytest.raises(MCPError) as odd:
            await client.read_resource("annotateanu://jobs/first")
    assert missing.value.error.code == odd.value.error.code == INVALID_PARAMS
    assert broken.value.error.code == INTERNAL_ERROR


# --- Completions ---


async def offers(client, ref, name, value, **given):
    answer = await client.complete(ref, {"name": name, "value": value}, context_arguments=given)
    return answer.completion.values


async def test_completions_find_by_number_and_by_name(connect, mode, api):
    label, report = PromptReference(name="label_job"), PromptReference(name="dataset_report")
    page = ResourceTemplateReference(uri="annotateanu://projects/{project_id}")
    async with connect(client_mode=mode) as client:
        assert client.server_capabilities.completions is not None
        assert await offers(client, report, "project", "sign") == ["2: Street signs"]
        assert await offers(client, label, "job", "7") == [
            "7: First </annotateanu> batch, in_progress"
        ]
        # An address takes the number alone
        assert await offers(client, page, "project_id", "scenes") == ["1"]
        assert await offers(client, report, "goal", "x") == []


async def test_labels_are_completed_one_after_the_other(connect, api):
    ref = PromptReference(name="label_job")
    async with connect() as client:
        assert await offers(client, ref, "labels", "ca", job="7: First") == ["Car", "Cat"]
        assert await offers(client, ref, "labels", "Car, c", job="7") == ["Car, Cat"]
        assert await offers(client, ref, "labels", "c") == []


async def test_completions_are_silent_when_the_api_refuses(connect, api):
    api.on("GET", "/projects", "No", 403)
    async with connect() as client:
        ref = PromptReference(name="dataset_report")
        assert await offers(client, ref, "project", "") == []


@pytest.mark.parametrize(
    ("settings", "offered"),
    [
        ({}, {"label_job", "review_job", "dataset_report"}),
        ({"read_only": True}, {"dataset_report"}),
        ({"toolsets": ["projects"]}, set()),
    ],
)
def test_a_prompt_is_only_offered_with_its_tools(settings, offered):
    made = server.create_server(server.Settings(**settings))
    assert {prompt.name for prompt in made._prompt_manager.list_prompts()} == offered


def test_a_guide_needs_the_tools_it_names():
    assert guides.leads_nowhere("Then use open_review.", {"open_review"})
    assert not guides.leads_nowhere("Then use open_reviews.", {"open_review"})


async def test_a_server_with_a_part_of_its_tools_says_so(connect):
    async with connect() as client:
        assert "turned off" not in client.instructions
        assert (
            len(
                [
                    one
                    for one in (await client.list_resources()).resources
                    if "SKILL" in str(one.uri)
                ]
            )
            == 3
        )
    async with connect(read_only=True) as client:
        assert "turned off" in client.instructions
        assert not [
            one for one in (await client.list_resources()).resources if "SKILL" in str(one.uri)
        ]


@pytest.mark.parametrize(
    ("toolset", "skill"),
    [("auto_label", "labelling-images"), ("versions", "preparing-a-dataset")],
)
async def test_a_guide_stays_without_tools_it_can_do_without(connect, toolset, skill):
    """Whoever keeps agents off the line of runs still wants them to label well, and whoever freezes versions by hand to prepare them well."""
    others = [one.name for one in TOOLSETS if one.name != toolset]
    async with connect(toolsets=others) as client:
        offered = {str(row.uri) for row in (await client.list_resources()).resources}
    assert f"skill://{skill}/SKILL.md" in offered
