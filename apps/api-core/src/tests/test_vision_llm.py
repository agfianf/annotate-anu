"""Vision LLMs behind the OpenAI chat completions format: what they are sent, how their answers are read, and what users are told when there is none.

Requests go through the real application; only the provider is a stand-in.
"""

import asyncio
import base64
import json
import uuid
from io import BytesIO

import httpx
import pytest
from PIL import Image

from app.models.byom import registered_models
from app.services import vision_llm
from app.services.health_checker import HealthChecker
from app.services.inference_proxy import InferenceProxyService
from app.services.models import ModelService
from tests.router_support import World, error, http_client

KEY = "sk-very-secret-0123456789"
BASE = "http://llm.test/v1"


class NoCache:
    def __getattr__(self, _name):
        return lambda *_args, **_kwargs: None


class Provider:
    """Gives the prepared answers in turn, the last one for ever, and remembers what it was asked."""

    def __init__(self):
        self.requests: list[httpx.Request] = []
        self.answers = [says('{"objects": []}')]

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        answer = self.answers.pop(0) if len(self.answers) > 1 else self.answers[0]
        if isinstance(answer, Exception):
            raise answer
        # A response can be sent once
        return httpx.Response(answer.status_code, headers=answer.headers, content=answer.content)

    def body(self, index=-1) -> dict:
        return json.loads(self.requests[index].content)

    def prompt(self) -> str:
        return self.body()["messages"][0]["content"][1]["text"]

    def picture(self) -> Image.Image:
        url = self.body()["messages"][0]["content"][0]["image_url"]["url"]
        assert url.startswith("data:image/jpeg;base64,")
        return Image.open(BytesIO(base64.b64decode(url.split(",")[1])))


def says(content, finish_reason="stop", **message) -> httpx.Response:
    message = {"role": "assistant", "content": content} | message
    return httpx.Response(
        200, json={"choices": [{"index": 0, "message": message, "finish_reason": finish_reason}]}
    )


def finds(key, *corners, label="cat") -> httpx.Response:
    return says(json.dumps({"objects": [{"label": label, key: list(corners)}]}))


def refuses(status, message="No", headers=None, **details) -> httpx.Response:
    return httpx.Response(status, headers=headers, json={"error": {"message": message} | details})


def fails_late(code, is_in_choice=False) -> httpx.Response:
    """How OpenRouter tells of a failure after the model began: with the status of a success."""
    error = {"code": code, "message": "Provider returned error"}
    if not is_in_choice:
        return httpx.Response(200, json={"error": error})
    answer = {"role": "assistant", "content": '{"objects": []}'}
    choice = {"index": 0, "message": answer, "finish_reason": "error", "error": error}
    return httpx.Response(200, json={"choices": [choice]})


@pytest.fixture
def provider():
    return Provider()


@pytest.fixture
def pauses(monkeypatch):
    taken = []

    async def sleep(seconds):
        taken.append(seconds)

    monkeypatch.setattr(vision_llm.asyncio, "sleep", sleep)
    return taken


@pytest.fixture
async def client(db_engine, provider):
    async for client in http_client(db_engine):
        proxy = InferenceProxyService(sam3_url="http://sam3.test")
        checker = HealthChecker()
        proxy._client = checker._client = httpx.AsyncClient(transport=httpx.MockTransport(provider))
        service, inner = ModelService(NoCache(), checker), client._transport.app

        async def with_services(scope, receive, send):
            scope.setdefault("state", {}).update(model_service=service, inference_proxy=proxy)
            await inner(scope, receive, send)

        client._transport.app = with_services
        client.headers.update(World(db_engine).user()["headers"])
        yield client
        await proxy.aclose()


@pytest.fixture
def register(db_engine):
    def insert(coordinate_format="xyxy_1000", capabilities=None, **config) -> dict:
        return World(db_engine).insert(
            registered_models,
            name=f"Seer {uuid.uuid4().hex[:8]}",
            endpoint_url=BASE,
            auth_token=KEY,
            capabilities=capabilities or {"supports_text_prompt": True, "supports_query": True},
            endpoint_config={
                "api_format": "openai_chat",
                "model_name": "seer-1",
                "coordinate_format": coordinate_format,
            }
            | config,
        )

    return insert


def picture(width=400, height=200, orientation=None, mode="RGB", format="JPEG") -> bytes:
    out, exif = BytesIO(), Image.Exif()
    if orientation:
        exif[0x0112] = orientation
    Image.new(mode, (width, height)).save(out, format, exif=exif)
    return out.getvalue()


async def ask(client, path, model, image=None, **data) -> httpx.Response:
    return await client.post(
        f"/api/v1/inference/{path}",
        data={"model_id": str(model["id"])} | data,
        files={"image": ("a.jpg", image or picture(), "image/jpeg")},
    )


async def find(client, model, image=None, text="cat") -> httpx.Response:
    return await ask(client, "text", model, image, text_prompt=text)


# --- registration -------------------------------------------------------------------------------


async def test_an_admin_registers_one_with_its_address_and_name(client, db_engine, provider):
    world = World(db_engine)
    admin = world.user("admin")["headers"]
    provider.answers = [httpx.Response(200, json={"object": "list", "data": []})]
    payload = {
        "name": f"Seer {uuid.uuid4().hex[:8]}",
        "endpoint_url": BASE,
        "auth_token": KEY,
        "endpoint_config": {"api_format": "openai_chat", "model_name": " seer-1 "},
    }
    assert (await client.post("/api/v1/models", json=payload)).status_code == 403

    added = await client.post("/api/v1/models", json=payload, headers=admin)
    assert added.is_success, added.text
    model = added.json()["data"]
    assert (model["api_format"], model["is_healthy"]) == ("openai_chat", True)
    assert model["capabilities"]["supports_text_prompt"] and model["capabilities"]["supports_query"]
    assert model["capabilities"]["output_types"] == ["bbox"]

    # The only address that was asked is one that these servers have, with the key
    assert [str(request.url) for request in provider.requests] == [f"{BASE}/models"]
    assert provider.requests[0].headers["Authorization"] == f"Bearer {KEY}"
    stored = world.row(registered_models, model["id"])["endpoint_config"]
    assert stored["model_name"] == "seer-1" and stored["inference_path"] == "/chat/completions"

    listed = await client.get("/api/v1/models")
    assert model["id"] in listed.text and KEY not in listed.text + added.text


async def test_an_admin_corrects_how_it_gives_positions(client, db_engine, provider, register):
    """A new configuration takes the place of the whole old one, so what is left out goes back to its default."""
    admin = World(db_engine).user("admin")["headers"]
    model = register("xyxy_1000", max_image_side=300)
    provider.answers = [finds("box_2d", 500, 100, 1000, 200)]

    async def boxes_after(**config):
        config = {"api_format": "openai_chat", "model_name": "seer-1"} | config
        changed = await client.patch(
            f"/api/v1/models/{model['id']}", json={"endpoint_config": config}, headers=admin
        )
        assert changed.is_success, changed.text
        assert changed.json()["data"]["api_format"] == "openai_chat"
        return (await find(client, model)).json()["data"]["boxes"]

    # The image is 400 wide and 200 high
    assert await boxes_after(coordinate_format="yxyx_1000") == [[40, 100, 80, 200]]
    assert provider.picture().size == (400, 200), "the default size is back"
    assert provider.requests[-1].headers["Authorization"] == f"Bearer {KEY}"
    assert await boxes_after() == [[200, 20, 400, 40]]


async def test_what_was_pasted_around_a_key_is_left_out(client, db_engine, provider, register):
    """A header cannot hold it, and the error about that quotes the key in the log."""
    world = World(db_engine)
    admin = world.user("admin")["headers"]
    payload = {
        "name": f"Seer {uuid.uuid4().hex[:8]}",
        "endpoint_url": BASE,
        "auth_token": f" {KEY}\n",
        "endpoint_config": {"api_format": "openai_chat", "model_name": "seer-1"},
    }
    added = await client.post("/api/v1/models", json=payload, headers=admin)
    assert added.is_success, added.text
    assert world.row(registered_models, added.json()["data"]["id"])["auth_token"] == KEY
    assert provider.requests[0].headers["Authorization"] == f"Bearer {KEY}"

    model = register()
    path = f"/api/v1/models/{model['id']}"
    assert (await client.patch(path, json={"auth_token": "sk-new "}, headers=admin)).is_success
    assert world.row(registered_models, model["id"])["auth_token"] == "sk-new"

    for key in ["sk-one\nsk-two", "sk-one sk-two", "sk-s\u00e9cret"]:
        refused = [
            await client.post("/api/v1/models", json=payload | {"auth_token": key}, headers=admin),
            await client.patch(path, json={"auth_token": key}, headers=admin),
        ]
        for answer in refused:
            assert answer.status_code == 422, answer.text
            assert "Copy it again" in answer.json()["message"]
    assert world.row(registered_models, model["id"])["auth_token"] == "sk-new"


@pytest.mark.parametrize(
    "address, asked",
    [
        ("https://openrouter.ai/api/v1", "https://openrouter.ai/api/v1/key"),
        ("https://eu.openrouter.ai/api/v1/", "https://eu.openrouter.ai/api/v1/key"),
        ("https://notopenrouter.ai/v1", "https://notopenrouter.ai/v1/models"),
        ("http://proxy.test/openrouter.ai/v1", "http://proxy.test/openrouter.ai/v1/models"),
    ],
)
async def test_a_wrong_key_for_openrouter_is_noticed(client, db_engine, provider, address, asked):
    """It lists its models to anybody, so there the check asks about the key."""
    admin = World(db_engine).user("admin")["headers"]
    provider.answers = [refuses(401, "Missing Authentication header")]
    payload = {
        "name": f"Seer {uuid.uuid4().hex[:8]}",
        "endpoint_url": address,
        "auth_token": KEY,
        "endpoint_config": {"api_format": "openai_chat", "model_name": "google/seer-1"},
    }
    added = await client.post("/api/v1/models", json=payload, headers=admin)
    assert added.is_success and added.json()["data"]["is_healthy"] is False, added.text
    provider.answers = [httpx.Response(200, json={"data": {"label": "sk-or-v1-au7...890"}})]
    checked = await client.post(f"/api/v1/models/{added.json()['data']['id']}/health")
    assert checked.json()["data"]["is_healthy"] is True and "sk-or" not in checked.text
    assert [str(request.url) for request in provider.requests] == [asked, asked]


@pytest.mark.parametrize("name", [None, " "])
async def test_it_needs_the_name_of_the_model(client, db_engine, name):
    payload = {
        "name": "Nameless",
        "endpoint_url": BASE,
        "endpoint_config": {"api_format": "openai_chat", "model_name": name},
    }
    headers = World(db_engine).user("admin")["headers"]
    answer = await client.post("/api/v1/models", json=payload, headers=headers)
    assert answer.status_code == 422 and "needs the name of its model" in answer.json()["message"]


async def test_other_models_are_still_sent_a_form(client, db_engine):
    model = World(db_engine).insert(
        registered_models, name=f"Old {uuid.uuid4().hex[:8]}", endpoint_url="http://old.test"
    )
    shown = await client.get(f"/api/v1/models/{model['id']}")
    assert shown.json()["data"]["api_format"] == "multipart"


# --- finding objects ----------------------------------------------------------------------------


@pytest.mark.parametrize(
    "convention, key, corners",
    [
        ("xyxy_1000", "bbox_2d", (250, 100, 500, 800)),
        ("yxyx_1000", "box_2d", (100, 250, 800, 500)),
        ("xyxy_1", "bbox", (0.25, 0.1, 0.5, 0.8)),
        # The image is made half as large before it is sent
        ("xyxy_pixels", "bbox_2d", (128, 25.6, 256, 204.8)),
    ],
)
async def test_every_way_to_give_a_box_ends_in_pixels_of_the_image(
    client, provider, register, convention, key, corners
):
    provider.answers = [finds(key, *corners)]
    model = register(convention, max_image_side=512)
    answer = await find(client, model, picture(1024, 512))
    assert answer.is_success, answer.text
    found = answer.json()["data"]
    assert found["boxes"] == [[256.0, 51.2, 512.0, 409.6]]
    assert (found["num_objects"], found["labels"], found["scores"], found["masks"]) == (
        1,
        ["cat"],
        [1.0],
        [],
    )
    assert key in provider.prompt() and "cat" in provider.prompt()
    assert ("512 pixels wide and 256 pixels high" in provider.prompt()) == (
        convention == "xyxy_pixels"
    )
    assert provider.picture().size == (512, 256)


async def test_what_is_sent(client, provider, register):
    await find(client, register(), text="red car, person")
    request, body = provider.requests[0], provider.body()
    assert str(request.url) == f"{BASE}/chat/completions"
    assert request.headers["Authorization"] == f"Bearer {KEY}"
    # Newer models refuse a temperature and do not agree on the name of a token limit
    assert set(body) == {"model", "messages", "response_format"}
    assert body["model"] == "seer-1" and "red car, person" in provider.prompt()
    form = body["response_format"]["json_schema"]
    assert form["strict"] and form["schema"]["required"] == ["objects"]


async def test_a_photo_taken_sideways_is_sent_and_measured_upright(client, provider, register):
    provider.answers = [finds("bbox_2d", 0, 0, 500, 1000)]
    answer = await find(client, register(), picture(400, 200, orientation=6))
    assert provider.picture().size == (200, 400)
    assert answer.json()["data"]["boxes"] == [[0, 0, 100, 400]]


async def test_pixel_positions_need_an_image_no_provider_shrinks(client, provider, register):
    await find(client, register("xyxy_pixels"), picture(3000, 3000))
    width, height = provider.picture().size
    assert width == height and (width / 28 + 1) ** 2 <= 1568
    await find(client, register("xyxy_1000"), picture(3000, 3000))
    assert provider.picture().size == (1536, 1536)


async def test_see_through_parts_are_sent_white(client, provider, register):
    await find(client, register(), picture(mode="RGBA", format="PNG"))
    assert min(provider.picture().getpixel((5, 5))) > 250


CAT = '{"label": "cat", "bbox_2d": [0, 0, 500, 500]}'


@pytest.mark.parametrize(
    "content",
    [
        f'```json\n{{"objects": [{CAT}]}}\n```',
        f"```json\n[{CAT}]\n```",
        f'<think>Maybe {{"objects": []}}?</think>\n{{"objects": [{CAT}]}}',
        f'Here you are: {{"objects": [{CAT}]}} Anything else?',
        f'{{"detections": [{CAT}]}}',
        '[{"label": "cat", "box": ["0", "0", "500", "500"]}]',
        [{"type": "text", "text": f'{{"objects": [{CAT}]}}'}],
    ],
)
async def test_answers_that_are_not_quite_what_was_asked_for(client, provider, register, content):
    provider.answers = [says(content)]
    answer = await find(client, register())
    assert answer.json()["data"]["boxes"] == [[0, 0, 200, 100]], answer.text


async def test_odd_boxes_are_put_right_or_left_out(client, provider, register):
    entries = [
        {"label": "swapped", "bbox_2d": [500, 500, 0, 0]},
        {"label": "over the edge", "bbox_2d": [900, 900, 1010, 1004]},
        {"label": "flat", "bbox_2d": [100, 100, 100, 200]},
        {"label": "short", "bbox_2d": [100, 100]},
        {"label": "words", "bbox_2d": ["a", "b", "c", "d"]},
        {"label": "missing"},
        {"bbox_2d": [0, 0, 1000, 1000]},
    ]
    provider.answers = [says(json.dumps({"objects": entries}))]
    found = (await find(client, register())).json()["data"]
    assert found["boxes"] == [[0, 0, 200, 100], [360, 180, 400, 200], [0, 0, 400, 200]]
    assert found["labels"] == ["swapped", "over the edge", "cat"]


@pytest.mark.parametrize(
    "content",
    [
        '{"objects": []}',
        "[]",
        "```json\n[]\n```",
        '{"detections": []}',
        '{"result": {"detections": []}}',
        '{"result": {"objects": []}, "count": 0}',
        'There is none [as far as I see]: {"objects": []}',
    ],
)
async def test_nothing_found_is_not_an_error(client, provider, register, content):
    provider.answers = [says(content)]
    answer = await find(client, register())
    assert answer.is_success and answer.json()["data"]["num_objects"] == 0, answer.text


async def test_an_empty_list_in_front_does_not_hide_what_was_found(client, provider, register):
    provider.answers = [says(f'I looked at [] first. {{"objects": [{CAT}]}}')]
    answer = await find(client, register())
    assert answer.json()["data"]["boxes"] == [[0, 0, 200, 100]], answer.text


@pytest.mark.parametrize(
    "convention, corners",
    [
        ("xyxy_1000", (300, 200, 1500, 900)),
        ("xyxy_1000", (0.2, 0.2, 0.5, 0.9)),
        ("xyxy_1", (20, 20, 500, 900)),
        ("xyxy_pixels", (0.2, 0.2, 0.5, 0.9)),
    ],
)
async def test_a_wrong_setting_for_positions_is_noticed(
    client, provider, register, convention, corners
):
    provider.answers = [finds("bbox_2d", *corners)]
    model = register(convention)
    answer = await find(client, model)
    assert answer.json() == error(
        502,
        f"Model {model['name']} gave positions that do not fit its setting for box coordinates. An admin has to correct the setting",
    )


# --- questions ----------------------------------------------------------------------------------


async def test_a_question_is_answered_with_tags(client, provider, register):
    provider.answers = [says('{"tags": ["cat", " tabby ", ""]}')]
    model = register()
    answer = await ask(client, "query", model, question="Which animals?")
    assert answer.is_success, answer.text
    found = answer.json()["data"]
    assert (found["answers"], found["model_id"]) == (["cat", "tabby"], str(model["id"]))
    assert provider.prompt().startswith("Which animals?")

    await ask(client, "query", model)
    assert provider.prompt().startswith(vision_llm.EVERYTHING)


async def test_only_what_it_can_do_is_asked_of_it(client, db_engine, provider, register):
    everything = {
        "supports_bbox_prompt": True,
        "supports_auto_detect": True,
        "supports_classification": True,
        "supports_query": False,
    }
    model = register(capabilities=everything)
    refused = error(
        400,
        f"Model {model['name']} is a vision LLM, which finds objects by name and answers questions only",
    )
    assert (await ask(client, "bbox", model, bounding_boxes="[]")).json() == refused
    assert (await ask(client, "auto", model)).json() == refused
    assert (await ask(client, "classify", model)).json() == refused
    cannot = f"Model {model['name']} does not answer questions"
    assert (await ask(client, "query", model)).json() == error(400, cannot)

    form = World(db_engine).insert(
        registered_models, name=f"Form {uuid.uuid4().hex[:8]}", endpoint_url="http://form.test"
    )
    assert (await ask(client, "query", form)).json() == error(
        400, f"Model {form['name']} does not answer questions"
    )
    assert provider.requests == []


# --- when there is no answer --------------------------------------------------------------------


@pytest.mark.parametrize(
    "answer, message",
    [
        (says("I see a cat on a mat."), "gave an answer that could not be read"),
        (says('{"objects": [{"label": "cat", "bbox_2d": [1, 2'), "could not be read"),
        # Empty lists that do not say that nothing was found
        (says('{"label": "cat", "bbox_2d": [1, 2, 3, 4], "attributes": []}'), "could not be read"),
        (says('{"objects": [{"label": "cat", "tags": []}, {"label": "d'), "could not be read"),
        (says('{"objects": [{"label": "cat", "tags": [], "bbox_2d": [1, 2'), "could not be read"),
        (says('I looked at [] first. {"objects": [{"label": "c'), "could not be read"),
        (says('{"objects": [{"label": "cat"}]}'), "gave an answer that could not be read"),
        (says('{"objects": [', finish_reason="length"), "was cut off because it got too long"),
        (says(""), "gave an empty answer"),
        (says(None), "gave an empty answer"),
        (says(None, refusal="I cannot help with that."), "declined to answer about this image"),
        (says("", finish_reason="content_filter"), "declined to answer about this image"),
        (httpx.Response(200, text="<html>Welcome</html>"), "does not answer in the chat"),
        (httpx.Response(200, json={"choices": []}), "does not answer in the chat"),
        (httpx.Response(200, json=["x"]), "does not answer in the chat"),
    ],
)
async def test_an_answer_that_is_none(client, provider, register, answer, message):
    provider.answers = [answer]
    model = register()
    told = await find(client, model)
    assert told.status_code == 502 and told.json()["data"] is None
    assert message in told.json()["message"] and model["name"] in told.json()["message"]


@pytest.mark.parametrize(
    "answer, status, message",
    [
        (refuses(401, f"Incorrect API key provided: {KEY[:8]}"), 502, "refused its access token"),
        (refuses(403), 502, "refused its access token"),
        (refuses(404), 502, 'the provider does not know "seer-1", or the address is wrong'),
        (refuses(413), 502, "too large"),
        (refuses(400, "seer-1 takes\n no images"), 502, "refused the request: seer-1 takes no im"),
        (refuses(400, f"Bad key {KEY}"), 502, "answered with HTTP 400"),
        # Gemini wraps it in a list, others do not wrap it at all
        (httpx.Response(400, json=[{"error": {"message": "Odd"}}]), 502, "the request: Odd"),
        (httpx.Response(400, json={"message": "Odd"}), 502, "the request: Odd"),
        (httpx.Response(400, json={"error": "Odd"}), 502, "the request: Odd"),
        (httpx.Response(500, text="Traceback /srv/llm"), 502, "answered with HTTP 500"),
        (refuses(503), 503, "is overloaded"),
        (refuses(429, code="insufficient_quota"), 402, "no credit or quota left"),
        (refuses(429, headers={"Retry-After": "7"}), 429, "Try again in 7 seconds"),
        (refuses(429, headers={"Retry-After": "soon"}), 429, "Try again in a minute"),
        # As OpenRouter says it
        (refuses(402, "Insufficient credits"), 402, "no credit or quota left"),
        (
            refuses(403, metadata={"limit_source": "openrouter_key_limit"}),
            402,
            "no credit or quota left",
        ),
        (refuses(402, headers={"Retry-After": "7"}), 429, "Try again in 7 seconds"),
        (refuses(403, metadata={"reasons": ["violence"]}), 502, "declined to answer"),
        (
            refuses(403, metadata={"error_type": "content_policy_violation"}),
            502,
            "declined to answer",
        ),
        (refuses(403, metadata={"error_type": "permission_denied"}), 502, "refused its access"),
        (refuses(404, "No endpoints found that support image input"), 502, "cannot take images"),
        (fails_late(429), 429, "Try again in a minute"),
        (fails_late(402), 402, "no credit or quota left"),
        (fails_late(502), 502, "answered with HTTP 502"),
        (fails_late("odd"), 502, "answered with HTTP 502"),
        (fails_late(429, is_in_choice=True), 429, "Try again in a minute"),
        (fails_late(502, is_in_choice=True), 502, "answered with HTTP 502"),
        (httpx.Response(200, json={"error": "Odd"}), 502, "answered with HTTP 502"),
        (httpx.ReadTimeout("slow"), 504, "took too long to answer"),
        (httpx.ConnectTimeout("away"), 502, "could not be reached"),
        (httpx.ConnectError(f"{BASE} is away"), 502, "could not be reached"),
    ],
)
async def test_a_provider_that_fails(client, provider, register, pauses, answer, status, message):
    provider.answers = [answer]
    model = register()
    told = await find(client, model)
    assert told.status_code == status, told.text
    assert message in told.json()["message"] and model["name"] in told.json()["message"]
    assert KEY[:8] not in told.text and "llm" not in told.text


async def test_the_answer_as_a_whole_has_to_come_in_time(client, provider, register, monkeypatch):
    """A provider that asks for one pause after the other must not outlast the browser."""
    monkeypatch.setattr(vision_llm, "TIMEOUT", 0.05)
    provider.answers = [refuses(429, headers={"Retry-After": "5"})]
    told = await asyncio.wait_for(find(client, register()), 4)
    assert told.status_code == 504 and "took too long" in told.json()["message"]


async def test_a_short_pause_is_waited_for(client, provider, register, pauses):
    provider.answers = [
        refuses(429, headers={"Retry-After": "3"}),
        refuses(503),
        finds("bbox_2d", 0, 0, 500, 500),
    ]
    answer = await find(client, register())
    assert answer.is_success and answer.json()["data"]["num_objects"] == 1
    assert pauses == [3, 4]


@pytest.mark.parametrize(
    "answer, requests",
    [
        (refuses(429, headers={"Retry-After": "3600"}), 1),
        (refuses(429, type="insufficient_quota"), 1),
        (refuses(402), 1),
        (refuses(403, metadata={"limit_source": "openrouter_key_limit"}), 1),
        (fails_late(402), 1),
        (refuses(402, headers={"Retry-After": "2"}), 3),
        (refuses(429), 3),
        (fails_late(429), 3),
    ],
)
async def test_there_is_an_end_to_waiting(client, provider, register, pauses, answer, requests):
    provider.answers = [answer]
    assert not (await find(client, register())).is_success
    assert len(provider.requests) == requests


async def test_a_server_without_schemas_is_asked_again_without_one(client, provider, register):
    provider.answers = [refuses(400, "Unknown field"), finds("bbox_2d", 0, 0, 500, 500)]
    assert (await find(client, register())).json()["data"]["num_objects"] == 1
    assert ["response_format" in provider.body(i) for i in range(2)] == [True, False]


async def test_a_file_that_is_no_image_is_not_sent(client, provider, register):
    answer = await find(client, register(), b"not an image")
    assert answer.json() == error(400, "The image could not be read")
    assert provider.requests == []
