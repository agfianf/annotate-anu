"""The class of a whole image is a tag, and what a model says about it a suggestion until somebody accepts it."""

import asyncio
import uuid

import pytest

from app.models.class_suggestion import class_suggestions
from app.models.data_management import shared_image_tags, tag_categories, tags
from app.models.image import images
from app.models.job import jobs
from app.models.project import projects
from app.repositories.export import ExportRepository
from app.schemas.export import ClassificationMappingConfig
from tests.router_support import http_client
from tests.test_predictions import Job

MODEL = "a-sorter"


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        yield client


class Sorting(Job):
    """A job whose project asks how ripe something is, which a model answers."""

    def __init__(self, client, db_engine, pictures=1):
        super().__init__(client, db_engine, pictures)
        self.question, self.tags = self.ask("ripeness", "ripe", "unripe", "rotten")
        self.settings(question=str(self.question["id"]))

    def change(self, table, row_id, **values):
        self.world.execute(table.update().where(table.c.id == row_id).values(**values))

    def ask(self, name, *answers, **values):
        project_id = self.team["project"]["id"]
        question = self.world.insert(tag_categories, project_id=project_id, name=name, **values)
        made = {
            answer: self.world.insert(
                tags, project_id=project_id, category_id=question["id"], name=answer
            )
            for answer in answers
        }
        return question, made

    def settings(self, **values):
        self.change(projects, self.team["project"]["id"], model_settings={MODEL: values})

    async def says(self, name, confidence=0.9, image=None, model=MODEL, **call):
        run = {"id": str(uuid.uuid4()), "model_id": model, "model_name": model.title()}
        body = {"run": run, "predicted_class": name, "confidence": confidence}
        return await self.call(
            "POST", f"/images/{(image or self.images[0])['id']}/class-suggestions", body, **call
        )

    async def choose(self, tag, question=None, image=None, **call):
        path = (
            f"/images/{(image or self.images[0])['id']}/classes/{(question or self.question)['id']}"
        )
        return await self.call("PUT", path, {"tag_id": tag and str(self.tags[tag]["id"])}, **call)

    async def decide(self, suggestion, action, **call):
        path = f"/images/{self.images[0]['id']}/class-suggestions/{suggestion['id']}"
        return await self.call("POST", path, {"action": action}, **call)

    async def shown(self, **call):
        return (await self.call("GET", f"/images/{self.images[0]['id']}/classes", **call))[0]

    def links(self):
        return self.world.rows(
            shared_image_tags,
            shared_image_tags.c.shared_image_id == self.images[0]["shared_image_id"],
        )

    def states(self):
        found = self.world.rows(
            class_suggestions,
            class_suggestions.c.shared_image_id == self.images[0]["shared_image_id"],
        )
        return sorted(row["state"] for row in found)


async def test_a_suggestion_is_no_class_until_it_is_accepted(client, db_engine):
    job = Sorting(client, db_engine)
    result = await job.says("Ripe", 0.98)
    assert (result["outcome"], result["question"]) == ("suggested", "ripeness")
    suggestion = result["questions"][0]["suggestions"][0]
    assert suggestion["tag_id"] == str(job.tags["ripe"]["id"])
    assert (suggestion["confidence"], suggestion["model_name"]) == (0.98, "A-Sorter")
    assert result["questions"][0]["answer"] is None and job.links() == []

    question = (await job.decide(suggestion, "accept"))[0]
    assert question["suggestions"] == []
    assert question["answer"] == {
        "tag_id": str(job.tags["ripe"]["id"]),
        "by": job.user["full_name"],
        "model_name": "A-Sorter",
        "confidence": 0.98,
    }
    assert [link["tag_id"] for link in job.links()] == [job.tags["ripe"]["id"]]
    assert job.states() == ["accepted"]
    # And it is what an export by this category writes
    config = ClassificationMappingConfig(mode="categorized", category_id=job.question["id"])
    found = ExportRepository.class_of_images(job.team["project"]["id"], config)
    with db_engine.connect() as conn:
        assert [row.class_name for row in conn.execute(found)] == ["ripe"]


async def test_what_was_turned_down_is_not_brought_up_again(client, db_engine):
    job = Sorting(client, db_engine)
    suggestion = (await job.says("ripe"))["questions"][0]["suggestions"][0]
    assert (await job.decide(suggestion, "reject"))[0]["suggestions"] == []
    assert (await job.says("ripe"))["outcome"] == "decided_before"
    # Something else, or the same from another model, is news
    assert (await job.says("rotten"))["outcome"] == "suggested"
    assert job.states() == ["open", "rejected"]
    job.change(
        projects,
        job.team["project"]["id"],
        model_settings={"another": {"question": str(job.question["id"])}},
    )
    assert (await job.says("ripe", model="another"))["outcome"] == "suggested"


async def test_a_model_has_one_open_suggestion_and_the_last_one_counts(client, db_engine):
    job = Sorting(client, db_engine)
    await job.says("ripe")
    question = (await job.says("unripe"))["questions"][0]
    assert [s["tag_id"] for s in question["suggestions"]] == [str(job.tags["unripe"]["id"])]
    # Now it says something the project does not keep, so the earlier answer is no longer its own
    result = await job.says("a car")
    assert (result["outcome"], result["questions"][0]["suggestions"]) == ("no_tag", [])
    assert job.states() == []


async def test_answers_that_come_at_once_leave_one_suggestion(client, db_engine):
    job = Sorting(client, db_engine)
    await asyncio.gather(*(job.says(name) for name in ("ripe", "unripe", "rotten", "ripe")))
    assert job.states() == ["open"]


async def test_choosing_by_hand_settles_what_models_said(client, db_engine):
    job = Sorting(client, db_engine)
    await job.says("ripe")
    question = (await job.choose("unripe"))[0]
    assert question["answer"]["tag_id"] == str(job.tags["unripe"]["id"])
    assert (question["answer"]["model_name"], question["suggestions"]) == (None, [])
    assert job.states() == ["corrected"]
    assert (await job.says("ripe"))["outcome"] == "decided_before"
    assert (await job.says("unripe"))["outcome"] == "known"
    # One class per question, and it can be taken away
    await job.choose("rotten")
    assert len(job.links()) == 1
    assert (await job.choose(None))[0]["answer"] is None and job.links() == []


async def test_the_same_choice_again_stays_with_whoever_made_it(client, db_engine):
    job = Sorting(client, db_engine)
    await job.choose("ripe")
    await job.choose("ripe", user=job.team["maintainer"])
    assert (await job.shown())["answer"]["by"] == job.user["full_name"]


async def test_a_tag_given_elsewhere_hides_the_suggestion_that_says_the_same(client, db_engine):
    """Explore writes tags without knowing of suggestions."""
    job = Sorting(client, db_engine)
    await job.says("ripe")
    path = f"/projects/{job.team['project']['id']}/images/{job.images[0]['shared_image_id']}/tags"
    await job.call("POST", path, {"tag_ids": [str(job.tags["ripe"]["id"])]})
    question = await job.shown()
    assert question["answer"]["tag_id"] == str(job.tags["ripe"]["id"])
    assert question["suggestions"] == []


async def test_several_tags_of_one_question_from_before_become_one(client, db_engine):
    job = Sorting(client, db_engine)
    for name in ("ripe", "rotten"):
        job.world.insert(
            shared_image_tags,
            project_id=job.team["project"]["id"],
            shared_image_id=job.images[0]["shared_image_id"],
            category_id=job.question["id"],
            tag_id=job.tags[name]["id"],
        )
    await job.choose("ripe")
    assert [link["tag_id"] for link in job.links()] == [job.tags["ripe"]["id"]]


async def test_questions_do_not_touch_each_other_and_sorting_tags_are_none(client, db_engine):
    job = Sorting(client, db_engine)
    other, answers = job.ask("size", "small", "large")
    job.ask("uncategorized", "batch 1", is_uncategorized=True)
    job.tags |= answers
    await job.choose("ripe")
    questions = await job.choose("small", question=other)
    assert [q["name"] for q in questions] == ["ripeness", "size"]
    assert all(q["answer"] for q in questions) and len(job.links()) == 2
    answer = await client.put(
        f"/api/v1/images/{job.images[0]['id']}/classes/{other['id']}",
        json={"tag_id": str(job.tags["ripe"]["id"])},
        headers=job.user["headers"],
    )
    assert answer.status_code == 400


async def test_the_project_says_what_a_model_answers(client, db_engine):
    job = Sorting(client, db_engine)
    job.settings()
    assert (await job.says("ripe"))["outcome"] == "no_question"
    job.settings(
        question=str(job.question["id"]),
        answers={"Mature": str(job.tags["ripe"]["id"]), "rotten": None, "x": str(uuid.uuid4())},
    )
    assert (await job.says("mature"))["outcome"] == "suggested"
    assert (await job.says("rotten"))["outcome"] == "no_tag"
    assert (await job.says("x"))["outcome"] == "no_tag"
    assert (await job.says("unripe"))["outcome"] == "suggested"


async def test_the_settings_take_only_tags_of_the_question(client, db_engine):
    job = Sorting(client, db_engine)
    other, answers = job.ask("size", "small")
    project_id = job.team["project"]["id"]

    async def save(**values):
        return await client.patch(
            f"/api/v1/projects/{project_id}",
            json={"model_settings": {MODEL: values}},
            headers=job.team["maintainer"]["headers"],
        )

    ripe = str(job.tags["ripe"]["id"])
    saved = await save(question=str(job.question["id"]), answers={"mature": ripe, "bad": None})
    assert saved.status_code == 200, saved.text
    stored = job.world.row(projects, project_id)["model_settings"][MODEL]
    assert stored["answers"] == {"mature": ripe, "bad": None}
    assert (await save(answers={"mature": str(answers["small"]["id"])})).status_code == 400
    assert (await save(question=str(uuid.uuid4()))).status_code == 400
    # Another question, so the earlier answers mean nothing
    assert (await save(question=str(other["id"]))).status_code == 200
    assert job.world.row(projects, project_id)["model_settings"][MODEL] == {
        "question": str(other["id"])
    }


async def test_who_may_say_what_an_image_is(client, db_engine):
    job = Sorting(client, db_engine)
    path = f"/api/v1/images/{job.images[0]['id']}/classes"
    body = {"tag_id": str(job.tags["ripe"]["id"])}
    viewer, stranger = job.team["viewer"]["headers"], job.world.user()["headers"]
    assert (await client.get(path, headers=viewer)).status_code == 200
    assert (await client.get(path, headers=stranger)).status_code == 403
    url = f"{path}/{job.question['id']}"
    assert (await client.put(url, json=body, headers=viewer)).status_code == 403
    job.change(jobs, job.job["id"], status="approved")
    assert (await client.put(url, json=body, headers=job.user["headers"])).status_code == 409


async def test_the_answer_names_the_model_that_was_accepted(client, db_engine):
    """Not the surest one that said the same."""
    job = Sorting(client, db_engine)
    asked = {"question": str(job.question["id"])}
    job.change(projects, job.team["project"]["id"], model_settings={MODEL: asked, "another": asked})
    await job.says("ripe", 0.99)
    found = (await job.says("ripe", 0.7, model="another"))["questions"][0]["suggestions"]
    chosen = next(s for s in found if s["model_id"] == "another")
    answer = (await job.decide(chosen, "accept"))[0]["answer"]
    assert (answer["model_name"], answer["confidence"]) == ("Another", 0.7)
    assert job.states() == ["accepted", "accepted"]


async def test_a_tag_that_moved_away_is_no_longer_suggested(client, db_engine):
    job = Sorting(client, db_engine)
    other, _ = job.ask("size")
    await job.says("ripe")
    job.change(tags, job.tags["ripe"]["id"], category_id=other["id"])
    assert (await job.shown())["suggestions"] == []


async def test_a_member_limited_to_another_job_sees_and_says_nothing(client, db_engine):
    job = Sorting(client, db_engine)
    limited = job.world.user()
    other = job.world.job(job.world.task(job.team["project"]))
    job.world.member(job.team["project"], limited, allowed_job_ids=[other["id"]])
    path = f"/api/v1/images/{job.images[0]['id']}/classes"
    assert (await client.get(path, headers=limited["headers"])).status_code == 403
    answer = await client.put(
        f"{path}/{job.question['id']}",
        json={"tag_id": str(job.tags["ripe"]["id"])},
        headers=limited["headers"],
    )
    assert answer.status_code == 403


async def test_a_deleted_tag_takes_its_suggestions_along_and_an_image_without_a_file_has_no_part(
    client, db_engine
):
    job = Sorting(client, db_engine)
    await job.says("ripe")
    path = f"/projects/{job.team['project']['id']}/tags/{job.tags['ripe']['id']}"
    await job.call("DELETE", path, user=job.team["maintainer"])
    assert (await job.shown())["suggestions"] == [] and job.states() == []
    job.change(images, job.images[0]["id"], shared_image_id=None)
    assert await job.call("GET", f"/images/{job.images[0]['id']}/classes") == []
