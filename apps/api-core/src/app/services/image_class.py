"""The classes of a whole image: answering by hand, taking in what a model says, and deciding about it."""

from uuid import UUID

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncConnection

from app.repositories.auto_label import AutoLabelRepository
from app.repositories.image_class import ImageClassRepository
from app.repositories.prediction import PredictionRepository
from app.schemas.auto_label import plain
from app.schemas.image_class import ModelClassification


def tag_of_class(settings: dict, choices: list[dict], name: str) -> UUID | None:
    """The tag a class of a model leads to: the one that was set, else the one with the same name. `choices` are the tags of its question."""
    there = {choice["id"] for choice in choices if choice["id"]}
    answers = {plain(key): value for key, value in (settings.get("answers") or {}).items()}
    if plain(name) in answers:
        chosen = answers[plain(name)]
        # None leaves the class out. A tag that was deleted since leads nowhere
        return UUID(chosen) if chosen and UUID(chosen) in there else None
    return next((c["id"] for c in choices if c["id"] and plain(c["name"]) == plain(name)), None)


class ImageClassService:
    @staticmethod
    def _place(image: dict) -> tuple[int, UUID]:
        if not image["shared_image_id"]:
            raise HTTPException(409, "This image is not among the files, so it can have no class")
        return image["_project_id"], image["shared_image_id"]

    @staticmethod
    async def questions(connection: AsyncConnection, image: dict) -> list[dict]:
        """Every question of the project with the answer and the open suggestions of this image."""
        if not image["shared_image_id"]:
            return []
        place = ImageClassService._place(image)
        found: dict[UUID, dict] = {}
        for row in await ImageClassRepository.choices(connection, place[0]):
            question = found.setdefault(
                row["category_id"],
                {
                    "id": row["category_id"],
                    "name": row["display_name"] or row["category_name"],
                    "choices": [],
                    "answer": None,
                    "suggestions": [],
                },
            )
            if row["id"]:
                question["choices"].append(row)
        if not found:
            return []
        for answer in await ImageClassRepository.answers(connection, *place):
            question = found.get(answer["category_id"])
            if question and not question["answer"]:
                question["answer"] = answer
        for suggestion in await ImageClassRepository.open_suggestions(connection, *place):
            question = found.get(suggestion["category_id"])
            if not question or (question["answer"] or {}).get("tag_id") == suggestion["tag_id"]:
                continue
            # A tag can move to another category, and is no answer to this question then
            if any(choice["id"] == suggestion["tag_id"] for choice in question["choices"]):
                question["suggestions"].append(suggestion)
        return list(found.values())

    @staticmethod
    async def _hold(connection: AsyncConnection, image: dict) -> tuple[int, UUID]:
        place = ImageClassService._place(image)
        if not await ImageClassRepository.lock(connection, place[1]):
            raise HTTPException(404, "Image not found")
        return place

    @staticmethod
    async def answer(
        connection: AsyncConnection,
        image: dict,
        category_id: UUID,
        tag_id: UUID | None,
        user_id: UUID,
        accepted: UUID | None = None,
    ) -> list[dict]:
        """Give the image a class by hand, or with the suggestion `accepted`. Models that said the same were right, those that said something else were corrected."""
        place = await ImageClassService._hold(connection, image)
        choices = await ImageClassRepository.choices(connection, place[0], category_id)
        if not choices:
            raise HTTPException(404, "This question is not in the project")
        if tag_id and tag_id not in {choice["id"] for choice in choices}:
            raise HTTPException(400, "This is no answer to the question")
        agreed = None
        if tag_id:
            is_open = [
                suggestion
                for suggestion in await ImageClassRepository.open_suggestions(connection, *place)
                if suggestion["category_id"] == category_id
            ]
            right = [s["id"] for s in is_open if s["tag_id"] == tag_id]
            wrong = [s["id"] for s in is_open if s["tag_id"] != tag_id]
            await ImageClassRepository.set_state(connection, right, "accepted", user_id)
            await ImageClassRepository.set_state(connection, wrong, "corrected", user_id)
            agreed = accepted or (right[0] if right else None)
        now = [
            answer["tag_id"]
            for answer in await ImageClassRepository.answers(connection, *place)
            if answer["category_id"] == category_id
        ]
        # Chosen once more, it stays the answer of whoever gave it first
        if now != [tag_id]:
            await ImageClassRepository.answer(
                connection, *place, category_id, tag_id, user_id, suggestion_id=agreed
            )
        return await ImageClassService.questions(connection, image)

    @staticmethod
    async def take_in(
        connection: AsyncConnection, image: dict, said: ModelClassification, user_id: UUID
    ) -> dict:
        """Turn the answer of a model into a suggestion, if the project has said what it answers."""
        place = await ImageClassService._hold(connection, image)
        outcome, question = await ImageClassService._suggest(connection, place, said, user_id)
        questions = await ImageClassService.questions(connection, image)
        name = next((q["name"] for q in questions if q["id"] == question), None)
        return {"outcome": outcome, "question": name, "questions": questions}

    @staticmethod
    async def _suggest(
        connection: AsyncConnection,
        place: tuple[int, UUID],
        said: ModelClassification,
        user_id: UUID,
    ) -> tuple[str, UUID | None]:
        project_id, shared_image_id = place
        settings = await AutoLabelRepository.model_settings(
            connection, project_id, said.run.model_id
        )
        category_id = settings.get("question") and UUID(settings["question"])
        choices = category_id and await ImageClassRepository.choices(
            connection, project_id, category_id
        )
        if not choices:
            return "no_question", None
        tag_id = tag_of_class(settings, choices, said.predicted_class)
        here = (connection, project_id, shared_image_id)
        # Whatever it said before, it says this now
        await ImageClassRepository.remove_open(*here, category_id, said.run.model_id)
        if not tag_id:
            return "no_tag", category_id
        answers = await ImageClassRepository.answers(*here)
        if any(answer["tag_id"] == tag_id for answer in answers):
            return "known", category_id
        if await ImageClassRepository.was_turned_down(*here, tag_id, said.run.model_id):
            return "decided_before", category_id
        run = await PredictionRepository.run_of_project(
            connection, project_id, user_id, said.run.model_dump()
        )
        if (run["project_id"], run["created_by"], run["model_id"]) != (
            project_id,
            user_id,
            said.run.model_id,
        ):
            raise HTTPException(409, "This run id is taken")
        await ImageClassRepository.suggest(
            connection,
            {
                "run_id": run["id"],
                "model_id": run["model_id"],
                "project_id": project_id,
                "shared_image_id": shared_image_id,
                "category_id": category_id,
                "tag_id": tag_id,
                "confidence": said.confidence,
            },
        )
        return "suggested", category_id

    @staticmethod
    async def decide(
        connection: AsyncConnection, image: dict, suggestion_id: UUID, action: str, user_id: UUID
    ) -> list[dict]:
        place = await ImageClassService._hold(connection, image)
        is_open = await ImageClassRepository.open_suggestions(connection, *place)
        suggestion = next((s for s in is_open if s["id"] == suggestion_id), None)
        if not suggestion:
            raise HTTPException(409, "Somebody has decided about this already")
        if action == "accept":
            # The same as choosing it by hand, which also settles what other models said
            return await ImageClassService.answer(
                connection,
                image,
                suggestion["category_id"],
                suggestion["tag_id"],
                user_id,
                accepted=suggestion_id,
            )
        await ImageClassRepository.set_state(connection, [suggestion_id], "rejected", user_id)
        return await ImageClassService.questions(connection, image)
