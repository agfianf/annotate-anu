import json

import httpx
import pytest
from mcp.server.mcpserver.exceptions import ToolError
from pydantic import ValidationError

from annotateanu_mcp.auth import BearerToken
from annotateanu_mcp.client import Api
from annotateanu_mcp.config import Settings
from annotateanu_mcp.filters import ImageFilter

CAR, BUS = "11111111-1111-1111-1111-111111111111", "22222222-2222-2222-2222-222222222222"
NIGHT, SNOW = "33333333-3333-3333-3333-333333333333", "44444444-4444-4444-4444-444444444444"


@pytest.fixture
async def api(fake):
    fake.on("GET", "/projects/1/labels", [{"id": CAR, "name": "Car"}, {"id": BUS, "name": "Bus"}])
    fake.on(
        "GET", "/projects/1/tags", [{"id": NIGHT, "name": "night"}, {"id": SNOW, "name": "Snow"}]
    )
    async with httpx.AsyncClient(transport=httpx.MockTransport(fake)) as http:
        yield Api(http, Settings(), BearerToken("token"))


async def test_an_empty_filter_asks_for_nothing(api, fake):
    assert await ImageFilter().params(api, 1) == {}
    assert not fake.requests


async def test_labels_and_tags_go_out_as_ids(api):
    wanted = ImageFilter(labels=["car", BUS], tags=["NIGHT"], without_tags=["Snow"], all_tags=True)
    assert await wanted.params(api, 1) == {
        "labels": [CAR, BUS],
        "tag_ids": [NIGHT],
        "excluded_tag_ids": [SNOW],
        "include_match_mode": "AND",
    }


async def test_a_confidence_range_belongs_to_every_label(api):
    wanted = ImageFilter(labels=["Car", "Bus"], label_confidence=(0, 0.5))
    assert (await wanted.params(api, 1))["labels"] == [
        f"{CAR}:0.0000:0.5000",
        f"{BUS}:0.0000:0.5000",
    ]
    with pytest.raises(ToolError, match="needs labels"):
        await ImageFilter(label_confidence=(0, 0.5)).params(api, 1)


async def test_a_range_is_written_as_the_api_reads_it(api):
    """api-core takes 0 to 1 in plain decimals and refuses 1e-05."""
    wanted = ImageFilter(labels=["Car"], label_confidence=(0.00001, 0.5))
    assert "e" not in (await wanted.params(api, 1))["labels"][0].removeprefix(CAR)
    with pytest.raises(ValidationError):
        ImageFilter(labels=["Car"], label_confidence=(50, 100))


async def test_no_and_zero_are_answers_too(api):
    wanted = ImageFilter(is_annotated=False, has_suggestions=False, max_objects=0, min_quality=0)
    assert await wanted.params(api, 1) == {
        "is_annotated": False,
        "has_suggestions": False,
        "object_count_max": 0,
        "quality_min": 0,
    }


async def test_it_can_be_sent_as_json(api):
    """The bulk routes and exports take the same filter in the body of a request."""
    wanted = ImageFilter(
        labels=["Car"],
        tags=["night"],
        task_ids=[3],
        issues=["blur"],
        review=["needs_fix"],
        path="a/*",
    )
    assert json.loads(json.dumps(await wanted.params(api, 1))) == {
        "labels": [CAR],
        "tag_ids": [NIGHT],
        "task_ids": [3],
        "issues": ["blur"],
        "review": ["needs_fix"],
        "filepath_pattern": "a/*",
    }


async def test_an_unknown_tag_names_those_there_are(api):
    with pytest.raises(ToolError, match="Snow, night"):
        await ImageFilter(tags=["rain"]).params(api, 1)


def test_a_misspelled_filter_is_refused_instead_of_matching_everything():
    with pytest.raises(ValidationError):
        ImageFilter.model_validate({"label": ["Car"]})
