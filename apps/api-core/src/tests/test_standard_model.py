"""Models that follow the standard: what they are sent, how their answers are read, and what users are told when an answer does not follow it.

Requests go through the real application; only the model is a stand-in.
"""

import json
import uuid
from io import BytesIO

import httpx
import pytest
from PIL import Image

from app.models.byom import registered_models
from app.schemas.models.base import ModelBase
from app.services.health_checker import HealthChecker
from app.services.inference_proxy import InferenceProxyService
from app.services.models import ModelService
from app.services.standard_model import ModelAnswerError, StandardModelService
from tests.router_support import World, http_client

BASE = "http://model.test/m"
TOKEN = "secret-token"
FINDER = {"name": "cars", "kind": "objects", "labels": ["car", "bus"], "version": "7"}
SORTER = {"name": "ripeness", "kind": "labels", "labels": ["ripe", "unripe"]}
CAR = {"label": "car", "score": 0.9, "box": [10, 20, 110, 120]}


class NoCache:
    def __getattr__(self, _name):
        return lambda *_args, **_kwargs: None


class Server:
    """Gives the prepared answers and remembers what it was asked."""

    def __init__(self):
        self.info: dict | httpx.Response | Exception = FINDER
        self.answer: object = {"results": [{"objects": [CAR]}]}
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        said = self.info if request.url.path == "/m/info" else self.answer
        if isinstance(said, Exception):
            raise said
        if isinstance(said, httpx.Response):
            return httpx.Response(said.status_code, content=said.content)
        return httpx.Response(200, json=said)

    def body(self) -> bytes:
        return self.requests[-1].content


@pytest.fixture
def server():
    return Server()


@pytest.fixture
async def client(db_engine, server):
    async for client in http_client(db_engine):
        proxy, checker = InferenceProxyService(sam3_url="http://sam3.test"), HealthChecker()
        proxy._client = checker._client = httpx.AsyncClient(transport=httpx.MockTransport(server))
        service, inner = ModelService(NoCache(), checker), client._transport.app

        async def with_services(scope, receive, send):
            scope.setdefault("state", {}).update(model_service=service, inference_proxy=proxy)
            await inner(scope, receive, send)

        client._transport.app = with_services
        client.headers.update(World(db_engine).user("admin")["headers"])
        yield client
        await proxy.aclose()


@pytest.fixture
def register(db_engine):
    def insert(info=FINDER, **values) -> dict:
        config = {"api_format": "standard", "info": info}
        row = {"endpoint_url": BASE, "auth_token": TOKEN, "endpoint_config": config} | values
        return World(db_engine).insert(
            registered_models, name=f"Model {uuid.uuid4().hex[:8]}", **row
        )

    return insert


def picture(width=200, height=150, orientation=None) -> bytes:
    out, exif = BytesIO(), Image.Exif()
    if orientation:
        exif[0x0112] = orientation
    Image.new("RGB", (width, height)).save(out, "JPEG", exif=exif)
    return out.getvalue()


async def ask(client, path, model, image=None, **data) -> httpx.Response:
    return await client.post(
        f"/api/v1/inference/{path}",
        data={"model_id": str(model["id"])} | data,
        files={"image": ("a.jpg", image or picture(), "image/jpeg")},
    )


def sent_picture(body: bytes) -> Image.Image:
    start = body.index(b"\xff\xd8\xff")
    return Image.open(BytesIO(body[start : body.rindex(b"\xff\xd9") + 2]))


# --- registration and health --------------------------------------------------------------------


async def test_an_address_and_a_token_are_enough(client, db_engine, server):
    server.info = {"data": FINDER | {"outlines": True, "something": "new"}}
    added = await client.post(
        "/api/v1/models",
        json={
            "name": f"Model {uuid.uuid4().hex[:8]}",
            "endpoint_url": BASE,
            "auth_token": TOKEN,
            "endpoint_config": {"api_format": "standard", "info": SORTER},
        },
    )
    assert added.is_success, added.text
    model = added.json()["data"]
    assert (model["api_format"], model["is_healthy"]) == ("standard", True)
    assert model["info"]["kind"] == "objects" and model["info"]["version"] == "7"
    can = model["capabilities"]
    assert can["supports_auto_detect"] and not can["supports_classification"]
    assert (can["classes"], can["output_types"]) == (["car", "bus"], ["polygon", "bbox"])
    assert [str(request.url) for request in server.requests] == [f"{BASE}/info"]
    assert server.requests[0].headers["Authorization"] == f"Bearer {TOKEN}"
    stored = World(db_engine).row(registered_models, model["id"])["endpoint_config"]
    assert (stored["inference_path"], stored["health_path"]) == ("/predict", "/info")
    assert TOKEN not in added.text


@pytest.mark.parametrize(
    "said, reason",
    [
        (httpx.Response(401), "refused the access token"),
        (httpx.Response(404), "does not follow the standard"),
        (httpx.Response(503), "not loaded"),
        (httpx.Response(200, text="hello"), "not a JSON object"),
        (httpx.ConnectError("no route to 10.0.0.1"), "could not be reached"),
        ({"name": "x", "labels": ["a"]}, "kind: Field required"),
        (FINDER | {"labels": []}, "labels: List should have at least 1 item"),
    ],
)
async def test_one_that_says_nothing_useful_is_not_registered(client, server, said, reason):
    server.info = said
    address = {"endpoint_url": BASE}
    for path, body in [
        ("/models", {"name": "Never", "endpoint_config": {"api_format": "standard"}} | address),
        ("/models/look", address),
    ]:
        answer = await client.post(f"/api/v1{path}", json=body)
        assert answer.status_code == 422 and reason in answer.json()["message"], answer.text
        assert "10.0.0.1" not in answer.text


async def test_only_admins_look_and_try(client, db_engine, server):
    headers = World(db_engine).user()["headers"]
    look = await client.post("/api/v1/models/look", json={"endpoint_url": BASE}, headers=headers)
    tried = await client.post(
        "/api/v1/models/try",
        data={"model": json.dumps({"endpoint_url": BASE})},
        files={"image": picture()},
        headers=headers,
    )
    assert (look.status_code, tried.status_code, server.requests) == (403, 403, [])


async def test_the_health_check_takes_over_what_changed(client, db_engine, server, register):
    model = register()
    path = f"/api/v1/models/{model['id']}"
    server.info = FINDER | {"version": "8", "labels": ["car", "bus", "van"]}
    checked = (await client.post(f"{path}/health")).json()["data"]
    assert checked["is_healthy"] and "version 8" in checked["status_message"]
    now = (await client.get(path)).json()["data"]
    assert now["info"]["version"] == "8" and now["capabilities"]["classes"][-1] == "van"

    for said, reason in [(SORTER, "registered again"), (httpx.Response(503), "not loaded")]:
        server.info = said
        checked = (await client.post(f"{path}/health")).json()["data"]
        assert not checked["is_healthy"] and reason in checked["status_message"]
        assert (await client.get(path)).json()["data"]["info"]["version"] == "8"


async def test_an_older_registration_is_moved_to_the_standard(client, server, register):
    model = register(endpoint_config={"inference_path": "/inference"}, capabilities=None)
    path = f"/api/v1/models/{model['id']}"
    server.info = SORTER
    changed = await client.patch(path, json={"endpoint_config": {"api_format": "standard"}})
    assert changed.is_success, changed.text
    assert changed.json()["data"]["capabilities"]["supports_classification"]

    before = len(server.requests)
    assert (await client.patch(path, json={"description": "new"})).is_success
    assert len(server.requests) == before, "a new description is no reason to ask the model"


# --- answers ------------------------------------------------------------------------------------


async def test_objects(client, server, register):
    bus = {
        "label": "bus",
        "score": 0.6,
        "box": [-1, 0, 50, 151],
        "polygon": [[0, 0], [50, 0], [50, 150]],
    }
    unsure = CAR | {"score": 0.1}
    server.answer = {"data": {"results": [{"objects": [CAR, bus, unsure]}]}}
    model = register()
    answer = await ask(client, "auto", model, threshold="0.25")
    assert answer.is_success, answer.text
    found = answer.json()["data"]
    assert found["labels"] == ["car", "bus"] and found["scores"] == [0.9, 0.6]
    assert found["boxes"] == [[10, 20, 110, 120], [0, 0, 50, 150]], "moved to the edge"
    # The one without an outline would be lost for whoever asks for outlines
    assert found["masks"][0]["polygons"] == [[[10, 20], [110, 20], [110, 120], [10, 120]]]
    assert found["masks"][1] == {"polygons": [[[0, 0], [50, 0], [50, 150]]], "area": 3750}

    request = server.requests[-1]
    assert str(request.url) == f"{BASE}/predict"
    assert request.headers["Authorization"] == f"Bearer {TOKEN}"
    assert b'name="image"' in server.body() and b'name="threshold"\r\n\r\n0.25' in server.body()

    only = await ask(client, "auto", model, threshold="0.25", class_filter='["BUS"]')
    assert only.json()["data"]["labels"] == ["bus"] and only.json()["data"]["num_objects"] == 1

    server.answer = {"results": [{"objects": []}]}
    nothing = await ask(client, "auto", model)
    assert nothing.is_success and nothing.json()["data"]["num_objects"] == 0


async def test_labels(client, server, register):
    server.answer = {"results": [{"scores": {"unripe": 0.2, "ripe": 0.8000001}}]}
    model = register(SORTER)
    answer = await ask(client, "classify", model, top_k="1")
    assert answer.is_success, answer.text
    sorted_as = answer.json()["data"]
    assert sorted_as["predicted_class"] == "ripe"
    assert [it["class_name"] for it in sorted_as["top_k_predictions"]] == ["ripe"]
    assert set(sorted_as["class_probabilities"]) == {"ripe", "unripe"}
    assert b"threshold" not in server.body()


@pytest.mark.parametrize(
    "info, entry, reason",
    [
        (FINDER, {"objects": [CAR | {"label": "fruit"}]}, "the label 'fruit' is not in its list"),
        (FINDER, {"objects": [CAR | {"score": 1.2}]}, "a score of 1.2 is not between 0 and 1"),
        (FINDER, {"objects": [CAR | {"box": [1, 2, 3]}]}, "objects.0.box"),
        (FINDER, {"objects": [CAR | {"box": [110, 20, 10, 120]}]}, "second corner"),
        (
            FINDER,
            {"objects": [CAR | {"box": [0, 0, 640, 640]}]},
            "outside the picture of 200 by 150",
        ),
        (FINDER, {"objects": [CAR | {"polygon": [[1, 1], [2, 2]]}]}, "objects.0.polygon"),
        (FINDER, {"scores": {"car": 1}}, "objects: Field required"),
        (FINDER, {"error": "broken file"}, "could not use this picture: broken file"),
        (SORTER, {"scores": {"ripe": 1.001, "unripe": 0}}, "a score of 1.001 is not between"),
        (SORTER, {"scores": {"ripe": 1}}, "no score for the label 'unripe'"),
        (SORTER, {"scores": {"ripe": 0.9, "unripe": 0.9}}, "add up to 1.80"),
        (SORTER, {"scores": {"ripe": 1, "unripe": 0, "x": 0}}, "the label 'x' is not in its list"),
    ],
)
async def test_what_is_wrong_is_said(client, server, register, info, entry, reason):
    server.answer = {"results": [entry]}
    answer = await ask(client, "auto" if info is FINDER else "classify", register(info))
    assert answer.status_code == (422 if "error" in entry else 502), answer.text
    assert reason in answer.json()["message"]


async def test_the_number_of_results_has_to_fit(client, server, register):
    model = register()
    for answer, reason in [
        ({"objects": []}, "no list called results"),
        ({"results": []}, "0 results for 1 pictures"),
    ]:
        server.answer = answer
        said = await ask(client, "auto", model)
        assert said.status_code == 502 and reason in said.json()["message"]


async def test_it_takes_no_prompts_and_does_only_its_kind(client, register):
    model = register(capabilities=None)
    for path, data in [("text", {"text_prompt": "car"}), ("classify", {})]:
        assert (await ask(client, path, model, **data)).status_code == 400


async def test_a_broken_picture_does_not_spoil_the_others(server):
    server.answer = {"results": [{"objects": [CAR]}, {"error": "no"}, {"objects": []}]}
    http = httpx.AsyncClient(transport=httpx.MockTransport(server))
    config = {"api_format": "standard", "info": FINDER}
    model = ModelBase.model_construct(
        id="m", name="Cars", endpoint_url=BASE, auth_token=None, endpoint_config=config
    )
    first, second, third = await StandardModelService(lambda: http).predict(
        model, "objects", [picture(), picture(), picture()]
    )
    assert (first.num_objects, third.num_objects) == (1, 0)
    assert isinstance(second, ModelAnswerError)
    assert server.body().count(b'name="image"') == 3
    assert "Authorization" not in server.requests[-1].headers


@pytest.mark.parametrize("config", [None, {"api_format": "standard", "info": FINDER}])
async def test_a_photo_on_its_side_is_sent_upright(client, server, register, config):
    """Also to models that do not follow the standard: some follow the note on how to turn it, others do not."""
    if config is None:
        server.answer = {"boxes": [], "scores": []}
    answer = await ask(client, "auto", register(endpoint_config=config), picture(200, 150, 6))
    assert answer.is_success, answer.text
    sent = sent_picture(server.body())
    assert sent.size == (150, 200) and sent.getexif().get(0x0112) is None

    straight = picture()
    await ask(client, "auto", register(endpoint_config=config), straight)
    assert straight in server.body(), "an upright one is not compressed again"


# --- classifiers that do not follow it ----------------------------------------------------------


async def test_a_classifier_of_the_model_server_from_before_still_answers(client, server, register):
    server.answer = {
        "predictions": [{"label": "a", "confidence": 0.3}, {"label": "b", "confidence": 0.7}]
    }
    model = register(endpoint_config={"inference_path": "/inference"})
    answer = (await ask(client, "classify", model)).json()["data"]
    assert (answer["predicted_class"], answer["confidence"]) == ("b", 0.7)
    assert server.requests[-1].url.path == "/m/classify"


@pytest.mark.parametrize(
    "said",
    [
        {"confidence": 0.9},
        {},
        [],
        {"predictions": [{"label": "a", "confidence": 97}]},
        httpx.Response(200, text="ok"),
    ],
)
async def test_an_answer_without_a_label_is_an_error(client, server, register, said):
    server.answer = said
    answer = await ask(client, "classify", register(endpoint_config=None))
    assert answer.status_code == 502, answer.text
    assert "answer of Model" in answer.json()["message"]


# --- trying one before it is registered ---------------------------------------------------------


async def attempt(client, model: dict, **data) -> dict:
    answer = await client.post(
        "/api/v1/models/try",
        data={"model": json.dumps({"endpoint_url": BASE, "auth_token": TOKEN} | model)} | data,
        files={"image": ("a.jpg", picture(), "image/jpeg")},
    )
    assert answer.is_success, answer.text
    assert TOKEN not in answer.text
    return answer.json()["data"]


async def test_trying_keeps_nothing(client, db_engine, server):
    before = World(db_engine).count(registered_models)
    standard = {"endpoint_config": {"api_format": "standard"}}
    server.info = FINDER | {"threshold": 0.3}
    tried = await attempt(client, standard)
    assert tried["kind"] == "objects" and tried["found"]["labels"] == ["car"]
    assert tried["problem"] is None and b"\r\n\r\n0.3\r\n" in server.body()

    server.info, server.answer = SORTER, {"results": [{"scores": {"ripe": 1, "unripe": 0}}]}
    tried = await attempt(client, standard)
    assert tried["kind"] == "labels" and tried["classified"]["predicted_class"] == "ripe"

    server.answer = {"found": {"where": [[1, 2, 3, 4]], "sure": [0.5]}}
    mapping = {"boxes_field": "found.where", "scores_field": "found.sure"}
    tried = await attempt(client, {"endpoint_config": {"response_mapping": mapping}})
    assert tried["found"]["boxes"] == [[1, 2, 3, 4]]
    assert World(db_engine).count(registered_models) == before


async def test_trying_says_what_went_wrong(client, server):
    config = {"endpoint_config": {"api_format": "standard"}}
    for said, reason in [
        ({"results": [{"objects": [CAR | {"label": "x"}]}]}, "the label 'x' is not in its list"),
        (httpx.Response(413, json={"message": "Too large"}), "HTTP 413: Too large"),
        (httpx.ConnectError("x"), "could not be reached"),
    ]:
        server.answer = said
        tried = await attempt(client, config)
        assert reason in tried["problem"] and tried["found"] is None

    server.info = httpx.Response(503)
    tried = await attempt(client, config)
    assert (tried["problem"], tried["kind"]) == ("The model is not loaded", None)

    server.answer = {"boxes": "none", "scores": []}
    assert "could not be read" in (await attempt(client, {}))["problem"]
    by_name = {"capabilities": {"supports_text_prompt": True}}
    assert "Say what to look for" in (await attempt(client, by_name))["problem"]

    wrong = await client.post(
        "/api/v1/models/try", data={"model": "{}"}, files={"image": picture()}
    )
    assert wrong.status_code == 422 and "endpoint_url" in wrong.json()["message"]


async def test_another_sam3_service_is_asked_at_its_own_addresses(client, server):
    """The paths are those of apps/api-inference, which has one for each kind of prompt."""
    server.answer = {
        "data": {"num_objects": 1, "boxes": [[1, 2, 3, 4]], "scores": [0.9], "masks": []}
    }
    sent = {
        "name": "SAM3 elsewhere",
        "endpoint_url": BASE,
        "capabilities": {"supports_text_prompt": True, "supports_bbox_prompt": True},
        "endpoint_config": {"api_format": "sam3"},
    }
    made = await client.post("/api/v1/models", json=sent)
    assert made.json()["data"]["is_healthy"], made.text
    assert server.requests[-1].url.path == "/m/health"
    model = made.json()["data"]
    for path, data in [
        ("text", {"text_prompt": "car"}),
        ("bbox", {"bounding_boxes": "[[1, 2, 3, 4, 1]]"}),
    ]:
        answer = await ask(client, path, model, **data)
        assert answer.json()["data"]["boxes"] == [[1, 2, 3, 4]], answer.text
        assert server.requests[-1].url.path == f"/m/inference/{path}"
        assert b'name="mode"' not in server.body()


# --- changing one -------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "address, typed, sent",
    [
        (BASE, None, f"Bearer {TOKEN}"),
        (BASE + "/", None, f"Bearer {TOKEN}"),
        (BASE, "typed", "Bearer typed"),
        ("http://other.test/m", None, None),
    ],
)
async def test_the_stored_token_is_tried_at_its_own_address_only(
    client, server, register, address, typed, sent
):
    asked = {"endpoint_url": address, "auth_token": typed, "model_id": str(register()["id"])}
    looked = await client.post("/api/v1/models/look", json=asked)
    assert looked.is_success and TOKEN not in looked.text
    tried = await attempt(client, asked | {"endpoint_config": {"api_format": "standard"}})
    assert tried["problem"] is None
    assert len(server.requests) == 3
    assert {request.headers.get("Authorization") for request in server.requests} == {sent}


async def test_a_model_tells_its_settings_but_not_its_token(client, register):
    model = register()
    for path in ("", f"/{model['id']}"):
        answer = await client.get(f"/api/v1/models{path}")
        data = answer.json()["data"]
        said = next(m for m in data["models"] if m["id"] == str(model["id"])) if not path else data
        assert said["has_token"] and TOKEN not in answer.text
        assert said["endpoint_config"] == {"api_format": "standard"} and said["info"]
    assert not (await client.get(f"/api/v1/models/{register(auth_token=None)['id']}")).json()[
        "data"
    ]["has_token"]
