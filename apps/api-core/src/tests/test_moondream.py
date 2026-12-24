"""Registered Moondream models: what is kept about them, how they are asked with the stored key, and that the key stays on the server.

Requests go through the real application; only Moondream is a stand-in.
"""

import base64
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
from app.services.moondream_proxy import LIST_ALL
from tests.router_support import World, error, http_client
from tests.test_vision_llm import NoCache, Provider, picture

KEY = "md-very-secret-0123456789"
CLOUD = "https://api.moondream.ai"
ABILITIES = ("query", "detect", "segment", "ocr", "caption", "point")
BOX = {"x_min": 0.25, "y_min": 0.1, "x_max": 0.5, "y_max": 0.8}
#: Every route that asks a question, with a valid one
QUESTIONS = {
    "detect": {"object_name": "cat"},
    "segment": {"object_name": "cat"},
    "point": {"object_name": "cat"},
    "query": {"question": "What is this?"},
    "caption": {},
    "ocr": {},
}


def says(**answer) -> httpx.Response:
    return httpx.Response(200, json={"request_id": "1"} | answer)


def can(*names) -> dict:
    return {f"supports_{name}": True for name in names}


@pytest.fixture
def moondream():
    provider = Provider()
    provider.answers = [says(objects=[], points=[], path="", answer="", caption="")]
    return provider


@pytest.fixture
async def client(db_engine, moondream):
    async for client in http_client(db_engine):
        proxy = InferenceProxyService(sam3_url="http://sam3.test")
        checker = HealthChecker()
        proxy._client = checker._client = httpx.AsyncClient(
            transport=httpx.MockTransport(moondream)
        )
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
    def insert(endpoint_url=CLOUD, capabilities=None, **values) -> dict:
        return World(db_engine).insert(
            registered_models,
            name=f"Moon {uuid.uuid4().hex[:8]}",
            endpoint_url=endpoint_url,
            capabilities=can(*ABILITIES) if capabilities is None else capabilities,
            **{"auth_token": KEY, "endpoint_config": {"inference_path": "/v1"}} | values,
        )

    return insert


async def ask(client, path, model, image=None, **data) -> httpx.Response:
    return await client.post(
        f"/api/v1/{path}",
        data={"model_id": str(model["id"])} | data,
        files={"image": ("a.jpg", image or picture(), "image/jpeg")},
    )


def sent_picture(moondream) -> Image.Image:
    url = moondream.body()["image_url"]
    assert url.startswith("data:image/jpeg;base64,")
    return Image.open(BytesIO(base64.b64decode(url.split(",")[1])))


async def test_everything_it_can_do_is_kept(client, db_engine):
    """The canvas shows its tools by these."""
    world = World(db_engine)
    payload = {
        "name": f"Moon {uuid.uuid4().hex[:8]}",
        "endpoint_url": CLOUD,
        "auth_token": KEY,
        "capabilities": can(*ABILITIES),
        "endpoint_config": {"inference_path": "/v1"},
    }
    admin = world.user("admin")["headers"]
    added = await client.post("/api/v1/models", json=payload, headers=admin)
    assert added.is_success, added.text
    model = added.json()["data"]
    shown = await client.get(f"/api/v1/models/{model['id']}")
    listed = await client.get("/api/v1/models")
    stored = world.row(registered_models, model["id"])["capabilities"]
    for kept in (model["capabilities"], shown.json()["data"]["capabilities"], stored):
        assert can(*ABILITIES).items() <= kept.items()
    assert KEY not in added.text + shown.text + listed.text


@pytest.mark.parametrize(
    "path, fields, sent_to, sent, answer",
    [
        ("detect", {"object_name": "cat"}, "detect", {"object": "cat"}, {"objects": [BOX]}),
        (
            "segment",
            {"object_name": "cat"},
            "segment",
            {"object": "cat"},
            {"path": "M 0 0 L 1 1 Z", "bbox": BOX},
        ),
        (
            "point",
            {"object_name": "cat"},
            "point",
            {"object": "cat"},
            {"points": [{"x": 0.5, "y": 0.25}]},
        ),
        (
            "query",
            {"question": "Why?"},
            "query",
            {"question": "Why?"},
            {"answer": "Because, they say, it is."},
        ),
        ("caption", {"length": "long"}, "caption", {"length": "long"}, {"caption": "A cat."}),
        (
            "ocr",
            {"mode": "table"},
            "query",
            {"question": "Transcribe the table content, preserving structure."},
            {"answer": "a, b\nc, d"},
        ),
        (
            "ocr",
            {"question": "Which numbers?"},
            "query",
            {"question": "Which numbers?"},
            {"answer": "42"},
        ),
    ],
)
async def test_it_is_asked_with_the_stored_key(
    client, moondream, register, path, fields, sent_to, sent, answer
):
    moondream.answers = [says(**answer)]
    response = await ask(client, f"moondream/{path}", register(), **fields)
    assert response.is_success, response.text
    assert response.json()["data"] == answer
    [request] = moondream.requests
    assert str(request.url) == f"{CLOUD}/v1/{sent_to}"
    assert request.headers["X-Moondream-Auth"] == KEY and "Authorization" not in request.headers
    body = moondream.body()
    assert body.pop("image_url") and body == sent
    assert KEY not in response.text


@pytest.mark.parametrize(
    "url, config, asked",
    [
        (CLOUD, {"inference_path": "/v1"}, f"{CLOUD}/v1/detect"),
        (f"{CLOUD}/v1", {"inference_path": "/v1"}, f"{CLOUD}/v1/detect"),
        (f"{CLOUD}/v1/", None, f"{CLOUD}/v1/detect"),
        # Registered through the API without a word about the path
        (CLOUD, {"inference_path": "/inference"}, f"{CLOUD}/v1/detect"),
        ("http://gpu:2020", {"inference_path": "/moon/v2"}, "http://gpu:2020/moon/v2/detect"),
        ("http://gpu:2020/moon", {"inference_path": ""}, "http://gpu:2020/moon/detect"),
    ],
)
async def test_the_version_is_in_the_address_once(client, moondream, register, url, config, asked):
    model = register(url, endpoint_config=config)
    assert (await ask(client, "moondream/detect", model, object_name="cat")).is_success
    assert str(moondream.requests[0].url) == asked


async def test_a_server_of_ones_own_needs_no_key_and_can_have_several_models(
    client, moondream, register
):
    config = {"inference_path": "/v1", "model_name": "moondream3-preview"}
    model = register("http://gpu:2020", auth_token=None, endpoint_config=config)
    assert (await ask(client, "moondream/detect", model, object_name="cat")).is_success
    assert "X-Moondream-Auth" not in moondream.requests[0].headers
    assert moondream.body()["model"] == "moondream3-preview"


async def test_photos_are_sent_upright_in_a_format_and_size_it_takes(client, moondream, register):
    model = register()
    await ask(client, "moondream/detect", model, picture(400, 200, 6), object_name="cat")
    assert sent_picture(moondream).size == (200, 400)
    large = picture(4000, 2000, format="WEBP")
    await ask(client, "moondream/detect", model, large, object_name="cat")
    assert sent_picture(moondream).size == (1536, 768)
    unreadable = await ask(client, "moondream/detect", model, b"no picture", object_name="cat")
    assert unreadable.status_code == 400


@pytest.mark.parametrize(
    "answer, tags",
    [
        ('["Red car", " tree "]', ["Red car", "tree"]),
        ('```json\n["car"]\n```', ["car"]),
        ("[]", []),
        ("", []),
        ("car, tree\nstreet sign", ["car", "tree", "street sign"]),
        ('["car", "driver\'s seat"', ["car", "driver's seat"]),
        ("- car\n- tree.", ["car", "tree"]),
    ],
)
async def test_its_answers_become_tags(client, moondream, register, answer, tags):
    moondream.answers = [says(answer=answer)]
    model = register()
    response = await ask(client, "inference/query", model, question=" ")
    assert response.is_success, response.text
    assert response.json()["data"]["answers"] == tags
    assert moondream.body()["question"] == LIST_ALL
    assert str(moondream.requests[0].url) == f"{CLOUD}/v1/query"
    assert moondream.requests[0].headers["X-Moondream-Auth"] == KEY
    await ask(client, "inference/query", model, question="Which vehicles?")
    assert moondream.body()["question"] == "Which vehicles?"


async def test_one_registered_before_its_abilities_were_stored_is_still_asked(
    client, moondream, register
):
    model = register(capabilities={"supports_text_prompt": False, "output_types": ["bbox"]})
    assert (await ask(client, "inference/query", model)).is_success
    assert (await ask(client, "moondream/detect", model, object_name="cat")).is_success


async def test_what_an_admin_switched_off_is_refused(client, moondream, register):
    model = register(capabilities=can("detect"))
    for path in ("moondream/query", "inference/query"):
        answer = await ask(client, path, model, question="Why?")
        assert (answer.status_code, answer.json()["message"]) == (
            400,
            f"Model {model['name']} does not answer questions",
        )
    assert moondream.requests == []


async def test_other_models_are_not_asked_in_its_way(client, moondream, register):
    chat = {"api_format": "openai_chat", "model_name": "moondream2", "inference_path": "/chat"}
    others = [
        # Moondream behind vLLM speaks the chat format, whatever its address says
        register("http://moondream-on-vllm:8000/v1", can("query"), endpoint_config=chat),
        register("http://yolo.test", can("auto_detect"), endpoint_config=None),
    ]
    for model in others:
        answer = await ask(client, "moondream/detect", model, object_name="cat")
        assert answer.json() == error(400, f"Model {model['name']} is not a Moondream model")
    assert moondream.requests == []


async def test_callers_choose_neither_the_address_nor_the_key(client, moondream, register):
    """Or everybody who is signed in could have the server call what only it can reach."""
    fields = {"base_url": "http://169.254.169.254", "api_key": "theirs", "object_name": "cat"}
    assert (await ask(client, "moondream/detect", register(), **fields)).is_success
    assert str(moondream.requests[0].url) == f"{CLOUD}/v1/detect"
    assert moondream.requests[0].headers["X-Moondream-Auth"] == KEY
    without_model = await client.post(
        "/api/v1/moondream/detect", data=fields, files={"image": ("a.jpg", picture())}
    )
    assert without_model.status_code == 422 and len(moondream.requests) == 1


@pytest.mark.parametrize("path", QUESTIONS)
@pytest.mark.parametrize(
    "status, says_why, told, reason",
    [
        # Not 401, which would sign the user out
        (401, f"Bad key {KEY}", 502, "refused its access token. An admin has to check it"),
        (404, "Nothing here", 502, ": the address is wrong. An admin has to check it"),
        (413, "Too big", 502, "refused the image because it is too large"),
        (400, "Unknown object", 502, "refused the request: Unknown object"),
        (400, f"Bad key {KEY}", 502, "answered with HTTP 400"),
        (500, "Trace", 502, "answered with HTTP 500"),
    ],
)
async def test_a_refusal_is_explained_without_the_key(
    client, moondream, register, path, status, says_why, told, reason
):
    moondream.answers = [httpx.Response(status, json={"error": {"message": says_why}})]
    model = register()
    answer = await ask(client, f"moondream/{path}", model, **QUESTIONS[path])
    assert answer.status_code == told
    assert answer.json()["message"].removeprefix(f"Model {model['name']}").strip() == reason
    assert KEY not in answer.text and CLOUD not in answer.text


@pytest.mark.parametrize("path", ["inference/query", "moondream/detect"])
async def test_a_rate_limit_is_waited_for_and_then_passed_on(
    client, moondream, register, monkeypatch, path
):
    """Its smallest account takes two questions a second. "Tag with AI" stops at the 429."""
    pauses = []

    async def sleep(seconds):
        pauses.append(seconds)

    monkeypatch.setattr(vision_llm.asyncio, "sleep", sleep)
    busy = httpx.Response(429, json={"error": {"message": "slow down"}})
    moondream.answers = [busy, says(objects=[], answer="[]")]
    assert (await ask(client, path, register(), object_name="cat")).is_success
    assert pauses == [2.0]
    moondream.answers = [busy]
    answer = await ask(client, path, register(), object_name="cat")
    assert answer.status_code == 429 and "takes no more requests" in answer.json()["message"]


@pytest.mark.parametrize(
    "path, answer",
    [
        ("detect", {"objects": [{"x_min": 0.1}]}),
        ("detect", {}),
        # The outline is in shares of a box that is missing
        ("segment", {"path": "M 0 0 L 1 1 Z"}),
        ("ocr", {"answer": None}),
    ],
)
async def test_an_answer_that_makes_no_sense_is_an_error_in_words(
    client, moondream, register, path, answer
):
    moondream.answers = [says(**answer)]
    response = await ask(client, f"moondream/{path}", register(), **QUESTIONS[path])
    assert response.status_code == 502 and "could not be read" in response.json()["message"]


async def test_finding_nothing_is_an_answer(client, moondream, register):
    model = register()
    for nothing in (says(path="", objects=[]), says(objects=[])):
        moondream.answers = [nothing]
        answer = await ask(client, "moondream/segment", model, object_name="cat")
        assert answer.json()["data"] == {"path": "", "bbox": None}
    nothing = await ask(client, "moondream/detect", model, object_name="cat")
    assert nothing.json()["data"] == {"objects": []}


async def test_one_that_cannot_be_reached_is_named_and_its_address_is_not(
    client, moondream, register
):
    moondream.answers = [httpx.ConnectError(f"{CLOUD} is down")]
    model = register()
    answer = await ask(client, "moondream/detect", model, object_name="cat")
    assert answer.json() == error(502, f"Model {model['name']} could not be reached")


async def test_a_connection_test_uses_the_stored_key(client, moondream, register):
    async def test(model) -> dict:
        path = "/api/v1/moondream/test-connection"
        answer = await client.post(path, data={"model_id": str(model["id"])})
        assert answer.is_success and KEY not in answer.text, answer.text
        return answer.json()["data"]

    model = register()
    assert (await test(model))["success"] is True
    assert str(moondream.requests[0].url) == f"{CLOUD}/v1/query"
    assert moondream.requests[0].headers["X-Moondream-Auth"] == KEY
    moondream.answers = [httpx.Response(401, json={"error": {"message": KEY}})]
    result = await test(model)
    assert (result["success"], result["message"]) == (False, "API error (401)")


MODELS = httpx.Response(200, json={"data": [{"id": "moondream3-preview"}]})
NOT_FOUND = httpx.Response(404, text="404 Not Found")


async def add(client, db_engine, endpoint_url=CLOUD, **config) -> dict:
    payload = {
        "name": f"Moon {uuid.uuid4().hex[:8]}",
        "endpoint_url": endpoint_url,
        "auth_token": KEY,
        "capabilities": can(*ABILITIES),
        "endpoint_config": {"inference_path": "/v1"} | config,
    }
    admin = World(db_engine).user("admin")["headers"]
    added = await client.post("/api/v1/models", json=payload, headers=admin)
    assert added.is_success and KEY not in added.text, added.text
    return added.json()["data"]


def asked(moondream) -> list[tuple[str, str]]:
    return [(request.method, str(request.url)) for request in moondream.requests]


@pytest.mark.parametrize("endpoint_url", [CLOUD, f"{CLOUD}/v1", "http://station.test:2020/v1/"])
async def test_a_model_that_works_is_healthy(client, db_engine, moondream, endpoint_url):
    """Moondream has no address for its health, but lists its models for free."""
    moondream.answers = [MODELS]
    model = await add(client, db_engine, endpoint_url)
    checked = await client.post(f"/api/v1/models/{model['id']}/health")
    assert (model["is_healthy"], checked.json()["data"]["is_healthy"]) == (True, True)
    listed = f"{endpoint_url.removesuffix('/').removesuffix('/v1')}/v1/models"
    assert asked(moondream) == [("GET", listed)] * 2
    assert {request.headers["authorization"] for request in moondream.requests} == {f"Bearer {KEY}"}


async def test_a_wrong_key_is_noticed(client, db_engine, moondream):
    moondream.answers = [httpx.Response(401, json={"error": "Invalid API key"})]
    model = await add(client, db_engine)
    checked = await client.post(f"/api/v1/models/{model['id']}/health")
    result = checked.json()["data"]
    assert (model["is_healthy"], result["is_healthy"]) == (False, False)
    assert result["status_message"] == "HTTP 401" and KEY not in checked.text
    assert len(moondream.requests) == 2  # Refused is an answer, so nothing else is asked


async def test_a_server_that_lists_no_models_is_asked_for_its_health(client, db_engine, moondream):
    moondream.answers = [NOT_FOUND, httpx.Response(200, json={"status": "ok"})]
    model = await add(client, db_engine, "http://moondream.test")
    assert model["is_healthy"] is True
    assert [url for _, url in asked(moondream)] == [
        "http://moondream.test/v1/models",
        "http://moondream.test/health",
    ]
    moondream.answers = [NOT_FOUND]
    checked = await client.post(f"/api/v1/models/{model['id']}/health")
    result = checked.json()["data"]
    assert (result["is_healthy"], result["status_message"]) == (False, "HTTP 404")


async def test_an_address_for_the_health_check_is_respected(client, db_engine, moondream):
    moondream.answers = [httpx.Response(200, json={"status": "ok"})]
    model = await add(client, db_engine, health_path="/ready")
    checked = await client.post(f"/api/v1/models/{model['id']}/health")
    assert (model["is_healthy"], checked.json()["data"]["is_healthy"]) == (True, True)
    assert asked(moondream) == [("GET", f"{CLOUD}/ready")] * 2


async def test_other_models_are_asked_for_their_health_only(client, db_engine, moondream):
    moondream.answers = [NOT_FOUND]
    payload = {
        "name": f"Yolo {uuid.uuid4().hex[:8]}",
        "endpoint_url": "http://yolo.test",
        "capabilities": {"supports_auto_detect": True},
    }
    admin = World(db_engine).user("admin")["headers"]
    added = await client.post("/api/v1/models", json=payload, headers=admin)
    assert added.json()["data"]["is_healthy"] is False
    assert asked(moondream) == [("GET", "http://yolo.test/health")]
