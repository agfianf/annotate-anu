"""The work on auto-label runs. One run at a time in the whole installation, because the graphics card is shared, and one image after the other, so that whoever clicks on the annotation page waits for one answer at most."""

import asyncio
import time
from datetime import timedelta
from io import BytesIO
from uuid import UUID

import httpx
from PIL import Image
from sqlalchemy.ext.asyncio import AsyncEngine

from app.core.security import create_access_token
from app.dependencies.rbac import has_role, is_restricted, resolve_project_access
from app.helpers.errors import RefusalError, public_message
from app.helpers.logger import logger
from app.repositories.auto_label import AutoLabelRepository
from app.repositories.user import UserAsyncRepository
from app.services.auto_label import (
    label_of_names,
    labels_there,
    model_trouble,
    read_picture,
    usable_model,
)
from app.services.inference_proxy import InferenceProxyService, UnsupportedByModelError
from app.services.model_finder import UnreadableImageError, find_objects, without_doubles
from app.services.prediction import ImageGoneError, PredictionService
from app.services.standard_model import PictureRefusedError

#: How long one task works before it hands over to the next. Celery gives a task that takes more than an hour to a second worker, and exports and other jobs want their turn.
SLICE_SECONDS = 120
#: Waits before a model that does not answer is asked again: it may be starting up
PATIENCE = (2, 5, 15)
#: So many images in a row that the model fails on are its fault and not theirs
FAILURES_IN_A_ROW = 5
#: Answers that have nothing to do with the image
NOT_THE_IMAGE = {401, 403, 404, 429, 502, 503, 504}


class ModelIsOutError(RefusalError):
    """The model does not answer at all."""


def _is_whole(content: bytes) -> bool:
    """Whether the picture can be read to its end. Slow, so only asked after a model failed on it."""
    try:
        with Image.open(BytesIO(content)) as picture:
            picture.load()
        return True
    except (OSError, SyntaxError, ValueError):
        return False


async def _ask(work: "_Work", content: bytes):
    """Ask again for a while when the model is out. Raises ModelIsOutError after that."""
    model = work.model
    for wait in (*PATIENCE, None):
        try:
            return await find_objects(
                work.proxy,
                model,
                content,
                work.names,
                work.settings["percent"],
                work.authorization,
                work.settings,
            )
        except httpx.HTTPError as error:
            is_about_image = (
                isinstance(error, httpx.HTTPStatusError)
                and error.response.status_code not in NOT_THE_IMAGE
            )
            if is_about_image:
                raise
            if wait is None:
                raise ModelIsOutError(model_trouble(model, error)) from error
            await asyncio.sleep(wait)
            work.sign_in()


class _Work:
    """What stays the same for the images of one run."""

    def __init__(self, engine: AsyncEngine, proxy: InferenceProxyService, run: dict):
        self.engine, self.proxy, self.run = engine, proxy, run
        self.id: UUID = run["id"]
        self.settings: dict = run["settings"]
        self.failed_in_a_row: list[UUID] = []

    async def prepare(self) -> None:
        """Everything that can have changed since somebody started the run. Raises RefusalError when it cannot go on."""
        project_id = self.run["project_id"]
        async with self.engine.connect() as connection:
            user = self.run["acts_for"] and await UserAsyncRepository.get_by_id(
                connection, self.run["acts_for"]
            )
            access = (
                await resolve_project_access(connection, project_id, user)
                if user and user.is_active
                else None
            )
            if not access or not has_role(access[0], "maintainer") or is_restricted(access[1]):
                raise RefusalError("Whoever started it may not do so any more")
            self.model = await usable_model(
                connection, project_id, self.run["model_id"], self.proxy.sam3_url
            )
            there = await labels_there(connection, project_id, self.settings)
            self.names = list(label_of_names(self.settings, there))
            if not self.names:
                raise RefusalError("None of its labels exists any more")
        self.sign_in()

    def sign_in(self) -> None:
        """SAM3 answers people who are signed in. This speaks for whoever started the run, and only for as long as a slice can take. A password they change in the meantime ends it, so it is done again before SAM3 is asked again."""
        token = create_access_token({"sub": str(self.run["acts_for"])}, timedelta(minutes=30))
        self.authorization = f"Bearer {token}" if self.model.id == "sam3" else None

    async def look_at(self, image: dict) -> None:
        begun = time.monotonic()
        if image["status"] == "approved":
            return await self._fail(image, "Its job is approved")
        try:
            content = await read_picture(image["s3_key"])
        except Exception as error:
            message = public_message(error, f"reading image {image['id']}")
            return await self._fail(image, message)
        try:
            shapes, _ = await _ask(self, content)
        except (UnreadableImageError, PictureRefusedError) as error:
            return await self._fail(image, str(error))
        except (ModelIsOutError, UnsupportedByModelError):
            raise
        except Exception as error:
            if not await asyncio.to_thread(_is_whole, content):
                return await self._fail(
                    image, "The picture is damaged, part of the file is missing"
                )
            message = (
                model_trouble(self.model, error)
                if isinstance(error, httpx.HTTPError)
                else public_message(error, f"auto-labelling image {image['id']}")
            )
            return await self._fail(image, message, is_model=True)

        async with self.engine.begin() as connection:
            there = await labels_there(connection, self.run["project_id"], self.settings)
            label_of = label_of_names(self.settings, there)
            items = [
                {**{key: value for key, value in shape.items() if key != "name"}, "label_id": label}
                for shape in shapes
                if (label := label_of.get(shape["name"]))
            ]
            # Two names can lead to one label
            items = without_doubles(items, "label_id")
            result = await PredictionService.store(connection, self.id, image["id"], items)
            await AutoLabelRepository.finish_image(
                connection,
                self.id,
                image["id"],
                "done",
                found=len(result["predictions"]),
                known=result["known"] + result["rejected_before"],
                took_ms=round((time.monotonic() - begun) * 1000),
            )
        self.failed_in_a_row.clear()

    async def _fail(self, image: dict, message: str, is_model: bool = False) -> None:
        async with self.engine.begin() as connection:
            await AutoLabelRepository.finish_image(
                connection, self.id, image["id"], "failed", error=message
            )
            if not is_model:
                return
            self.failed_in_a_row.append(image["id"])
            if len(self.failed_in_a_row) >= FAILURES_IN_A_ROW:
                await AutoLabelRepository.reset_images(connection, self.id, self.failed_in_a_row)
        if len(self.failed_in_a_row) >= FAILURES_IN_A_ROW:
            raise ModelIsOutError(message)


async def _work_on(engine: AsyncEngine, proxy: InferenceProxyService, run_id, until: float) -> None:
    async with engine.begin() as connection:
        run = await AutoLabelRepository.get(connection, run_id)
        if not run or not await AutoLabelRepository.begin(connection, run_id):
            return
    work = _Work(engine, proxy, run)
    status, reason = "done", None
    try:
        await work.prepare()
        while time.monotonic() < until:
            async with engine.connect() as connection:
                if not await AutoLabelRepository.is_running(connection, run_id):
                    return
                image = await AutoLabelRepository.next_image(connection, run_id)
            if image is None:
                break
            try:
                await work.look_at(image)
            except ImageGoneError:
                pass  # and with it its place in the run
        else:
            return  # the next task goes on
    except (RefusalError, UnsupportedByModelError) as error:
        status, reason = "failed", str(error)
    except Exception as error:
        status, reason = "failed", public_message(error, f"auto-label run {run_id}")
    async with engine.begin() as connection:
        await AutoLabelRepository.end(connection, run_id, status, reason)
    logger.info(f"Auto-label run {run_id} is {status}")


async def work(
    engine: AsyncEngine, proxy: InferenceProxyService, seconds: float = SLICE_SECONDS
) -> bool:
    """Work on the runs in the line for a while. True when there is more to do and nobody else does it."""
    until = time.monotonic() + seconds
    # The lock belongs to this connection, so it goes away with a worker that dies
    async with engine.connect() as connection:
        guard = await connection.execution_options(isolation_level="AUTOCOMMIT")
        if not await AutoLabelRepository.take_lock(guard):
            return False
        try:
            while time.monotonic() < until:
                run_id = await AutoLabelRepository.next_in_line(guard)
                if run_id is None:
                    break
                await _work_on(engine, proxy, run_id, until)
        finally:
            await AutoLabelRepository.give_lock_back(guard)
        # Looked up after the lock is free: a task for a run that came just now found it taken and left
        return await AutoLabelRepository.next_in_line(guard) is not None
