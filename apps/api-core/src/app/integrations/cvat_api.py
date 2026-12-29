"""Read projects, labels and pictures from the REST API of a CVAT 1.x server, with the sign-in of one of its users.

Only GET is ever sent. A project read here answers the same questions as `app.integrations.cvat.CvatSource`, which reads CVAT's database.
"""

import asyncio
import json
from collections.abc import AsyncIterator, Awaitable, Iterable
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path
from urllib.parse import urlsplit

import httpx

from app.helpers.errors import RefusalError
from app.integrations.cvat import NO_PROJECT

#: Requests at the same time. People work in CVAT while an import runs
AT_ONCE = 4
TRIES = 3
PAGE = 1000
#: A larger answer is no picture anybody labels
LARGEST_PICTURE = 500 * 1024 * 1024


class CvatError(RefusalError):
    """CVAT did not give what was asked for. Its text is worded for the user."""


class NoAccessError(CvatError):
    """CVAT does not answer, or does not accept the sign-in, so that nothing else will work either."""


class _HiddenError(CvatError):
    """The account has no right to see something."""


async def together(work: Iterable[Awaitable]) -> list:
    """Like `asyncio.gather`, but when one fails, the others are over before its error goes on."""
    tasks = [asyncio.ensure_future(one) for one in work]
    try:
        return await asyncio.gather(*tasks)
    except BaseException:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        raise


def server_address(typed: str) -> str:
    """The address of the server from whatever page of it somebody copied."""
    typed = typed.strip()
    try:
        parts = urlsplit(typed if "://" in typed else f"http://{typed}")
        host, port = parts.hostname, parts.port
        if parts.scheme in ("http", "https") and host:
            host = f"[{host}]" if ":" in host else host
            address = f"{parts.scheme}://{host}" + (f":{port}" if port else "")
            # The client refuses some that `urlsplit` takes, such as one with an invisible character
            httpx.URL(address)
            return address
    except (ValueError, httpx.InvalidURL):
        pass
    raise CvatError("That is no web address. It should look like http://cvat.example.com:8080")


def _date(value: str | None) -> datetime | None:
    return datetime.fromisoformat(value) if value else None


def _described(project: dict | None) -> dict:
    """A project the way `CvatSource.projects` gives it; None stands for the tasks without one."""
    if project is None:
        return {
            "id": NO_PROJECT,
            "name": "CVAT tasks without a project",
            "bug_tracker": "",
            "created_date": None,
            "updated_date": None,
        }
    return {
        "id": project["id"],
        "name": project["name"],
        "bug_tracker": project.get("bug_tracker") or "",
        "created_date": _date(project["created_date"]),
        "updated_date": _date(project["updated_date"]),
    }


def _person(someone: dict | None) -> int | None:
    return someone["id"] if someone else None


class CvatApi:
    def __init__(
        self,
        address: str,
        username: str,
        password: str,
        transport: httpx.AsyncBaseTransport | None = None,
    ):
        self.address = server_address(address)
        self._client = httpx.AsyncClient(
            base_url=f"{self.address}/api/v1",
            auth=httpx.BasicAuth(username, password),
            timeout=httpx.Timeout(120, connect=10),
            transport=transport,
        )
        self._turns = asyncio.Semaphore(AT_ONCE)

    async def __aenter__(self) -> "CvatApi":
        return self

    async def __aexit__(self, *_) -> None:
        await self._client.aclose()

    async def _get(self, path: str, limit: int | None = None, **params) -> bytes:
        """The answer, asked for again when CVAT has trouble for a moment. Raises CvatError, and FileNotFoundError for what is not there."""
        for left in reversed(range(TRIES)):
            try:
                async with (
                    self._turns,
                    self._client.stream("GET", path, params=params) as response,
                ):
                    status = response.status_code
                    if status == 200:
                        parts, size = [], 0
                        async for part in response.aiter_bytes():
                            size += len(part)
                            if limit and size > limit:
                                raise FileNotFoundError(path)
                            parts.append(part)
                        return b"".join(parts)
            except httpx.InvalidURL:
                raise CvatError("That is no web address") from None
            except httpx.HTTPError:
                if left:
                    await asyncio.sleep(1)
                    continue
                raise NoAccessError(
                    f"No answer from {self.address}. Check the address, and that this server can reach it"
                ) from None
            if status == 401:
                raise NoAccessError("CVAT does not accept this username and password")
            if status == 403:
                raise _HiddenError("This CVAT account may not see that")
            if status == 404:
                raise FileNotFoundError(path)
            if status in (429, 500, 502, 503, 504) and left:
                await asyncio.sleep(1)
                continue
            break
        raise CvatError(f"CVAT answered with an error ({status})")

    async def _json(self, path: str, **params) -> dict:
        try:
            return self._read(await self._get(path, **params))
        except FileNotFoundError:
            raise CvatError(
                f"There is no CVAT 1.x at {self.address}, or something was deleted there meanwhile"
            ) from None

    def _read(self, content: bytes) -> dict:
        try:
            return json.loads(content)
        except ValueError:
            raise CvatError(f"The answer of {self.address} is not one of CVAT") from None

    async def _all(self, path: str, **params) -> list[dict]:
        found, page = [], 1
        while True:
            answer = await self._json(path, page_size=PAGE, page=page, **params)
            if not isinstance(answer.get("results"), list):
                raise CvatError(f"The answer of {self.address} is not one of CVAT")
            found += answer["results"]
            if not answer.get("next"):
                return found
            page += 1

    async def sign_in(self) -> None:
        """Raises NoAccessError when CVAT does not accept the username and password."""
        await self._json("/users/self")

    async def projects(self) -> list[dict]:
        """Projects that this account may see with the number of their tasks and images, and last the tasks without a project."""
        projects, tasks = await together([self._all("/projects"), self._all("/tasks")])
        by_project: dict[int, list[dict]] = {}
        for task in tasks:
            by_project.setdefault(task["project_id"] or NO_PROJECT, []).append(task)
        found = [*map(_described, sorted(projects, key=lambda project: project["id"]))]
        if NO_PROJECT in by_project:
            found.append(_described(None))
        for project in found:
            own = by_project.get(project["id"], [])
            project["tasks"] = len(own)
            project["images"] = sum(task.get("size") or 0 for task in own)
        return found

    async def tasks(self, project_id: int) -> list[dict]:
        """The tasks of a project as CVAT describes them, with their labels and jobs."""
        if project_id != NO_PROJECT:
            return await self._all("/tasks", project_id=project_id)
        return [task for task in await self._all("/tasks") if not task["project_id"]]

    async def project(self, project_id: int) -> dict:
        return await self._json(f"/projects/{project_id}")

    async def frames(self, task_id: int) -> list[dict]:
        """Name, width and height of each image of a task."""
        return (await self._json(f"/tasks/{task_id}/data/meta"))["frames"]

    async def annotations(self, job_id: int) -> bytes:
        try:
            return await self._get(f"/jobs/{job_id}/annotations")
        except FileNotFoundError:
            raise CvatError(f"Job {job_id} was deleted in CVAT meanwhile") from None

    async def picture(self, task_id: int, frame: int) -> bytes:
        """The file of an image as it was uploaded. Raises FileNotFoundError when CVAT has lost it."""
        return await self._get(
            f"/tasks/{task_id}/data",
            LARGEST_PICTURE,
            type="frame",
            quality="original",
            number=frame,
        )

    async def email(self, user_id: int) -> str:
        """Empty when this account may not see it. Any other trouble is an error, because work would come over without the person who has it."""
        try:
            content = await self._get(f"/users/{user_id}")
        except (FileNotFoundError, _HiddenError):
            return ""
        return self._read(content).get("email") or ""


class CvatApiProject:
    """One project. `load` first, and `load_labels` before anything about jobs and shapes."""

    def __init__(self, api: CvatApi, project_id: int, folder: Path):
        self._api = api
        self._id = project_id
        #: What people drew, one file for each job, so that a large project does not fill the memory
        self._folder = folder
        self._tasks: list[dict] = []
        self._frames: dict[int, list[dict]] = {}
        self._labels: list[dict] = []
        #: The project itself, as `CvatImport.run` takes it
        self.described = _described(None)
        self._jobs: list[dict] = []
        #: The server that its number belongs to
        self.address = api.address
        #: Set by whoever knows the file share: in which of `cvat_files.Folders` an image is, by its task and frame
        self.storage: dict[tuple[int, int], str] = {}

    async def load(self) -> None:
        """Tasks, labels and the names of the images."""
        # A task without images is one that somebody began to make
        tasks = [
            task
            for task in await self._api.tasks(self._id)
            if task.get("data") and task.get("size")
        ]
        self._tasks = sorted(tasks, key=lambda task: task["id"])
        for task in self._tasks:
            if task.get("dimension", "2d") != "2d" or task.get("mode") == "interpolation":
                raise CvatError(
                    f"Task {task['id']} ({task['name']}) is a video or 3D, which has no place here"
                )
        frames = await together(self._api.frames(task["id"]) for task in self._tasks)
        for task, images in zip(self._tasks, frames):
            if len(images) != task["size"]:
                raise CvatError(
                    f"CVAT names {len(images)} of {task['size']} images of task {task['id']}"
                )
            self._frames[task["id"]] = images
        if self._id == NO_PROJECT:
            labels = [label for task in self._tasks for label in task["labels"]]
        else:
            project = await self._api.project(self._id)
            self.described, labels = _described(project), project["labels"]
        self._labels = sorted(
            {label["id"]: label for label in labels}.values(), key=lambda label: label["id"]
        )

    async def load_labels(self) -> None:
        """What people drew in each job."""
        jobs = [
            {
                "id": job["id"],
                "status": job["status"],
                "assignee_id": _person(job["assignee"]),
                "task_id": task["id"],
                "start_frame": segment["start_frame"],
                "stop_frame": segment["stop_frame"],
            }
            for task in self._tasks
            for segment in sorted(task["segments"], key=lambda segment: segment["start_frame"])
            for job in sorted(segment["jobs"], key=lambda job: job["id"])
        ]

        async def load(job: dict) -> dict:
            content = await self._api.annotations(job["id"])
            found = await asyncio.to_thread(self._keep, job["id"], content)
            return {**job, **found}

        self._jobs = await together(map(load, jobs))

    def _path(self, job_id: int) -> Path:
        return self._folder / f"{job_id}.json"

    def _keep(self, job_id: int, content: bytes) -> dict:
        found = json.loads(content)
        self._path(job_id).write_bytes(content)
        return {"has_labels": bool(found["shapes"] or found["tags"])}

    async def _read(self, job_id: int) -> dict:
        return await asyncio.to_thread(lambda: json.loads(self._path(job_id).read_bytes()))

    # ------------------------------------------------------------------ the same as CvatSource

    @asynccontextmanager
    async def snapshot(self) -> AsyncIterator[None]:
        """Everything was read before."""
        yield

    async def labels(self, _: int) -> list[dict]:
        return [
            {
                "id": label["id"],
                "name": label["name"],
                "color": label.get("color") or "",
                "attributes": json.dumps(
                    [
                        {
                            "id": spec["id"],
                            "name": spec["name"],
                            "input_type": spec["input_type"],
                            "values": "\n".join(spec["values"]),
                            "default_value": spec["default_value"],
                        }
                        for spec in sorted(label["attributes"], key=lambda spec: spec["id"])
                    ]
                ),
            }
            for label in self._labels
        ]

    async def tasks(self, _: int) -> list[dict]:
        return [
            {
                "id": task["id"],
                "name": task["name"],
                "subset": task.get("subset"),
                "assignee_id": _person(task["assignee"]),
                "created_date": _date(task["created_date"]),
                "updated_date": _date(task["updated_date"]),
                "data_id": task["data"],
            }
            for task in self._tasks
        ]

    async def jobs(self, _: int) -> list[dict]:
        return self._jobs

    async def images(self, _: int) -> list[dict]:
        return [
            {
                "task_id": task_id,
                "frame": number,
                "path": frame["name"],
                "width": frame["width"],
                "height": frame["height"],
                "storage": self.storage.get((task_id, number), "download"),
            }
            for task_id, frames in self._frames.items()
            for number, frame in enumerate(frames)
        ]

    async def users(self) -> dict[int, dict]:
        """Those who have work assigned."""
        people = {
            someone["id"]: someone["username"]
            for task in self._tasks
            for someone in [
                task["assignee"],
                *(job["assignee"] for segment in task["segments"] for job in segment["jobs"]),
            ]
            if someone
        }
        emails = await together(map(self._api.email, people))
        return {
            number: {"id": number, "username": name, "email": email}
            for (number, name), email in zip(people.items(), emails)
        }

    async def image_tags(self, _: int) -> list[dict]:
        return [
            {
                "id": tag["id"],
                "job_id": job["id"],
                "frame": tag["frame"],
                "label_id": tag["label_id"],
                "source": tag.get("source", "manual"),
                "attribute_count": len(tag["attributes"]),
            }
            for job in self._jobs
            for tag in (await self._read(job["id"]))["tags"]
        ]

    async def tracks(self, _: int) -> list[dict]:
        return [
            {"id": track["id"], "job_id": job["id"], "frame": track["frame"]}
            for job in self._jobs
            for track in (await self._read(job["id"]))["tracks"]
        ]

    async def shapes(self, _: int) -> AsyncIterator[list[dict]]:
        """Shapes job by job."""
        # CVAT answers with an empty text for an attribute that nobody has set and that has no default
        unset = {
            spec["id"]
            for label in self._labels
            for spec in label["attributes"]
            if not spec["default_value"]
        }
        for job in self._jobs:
            if shapes := (await self._read(job["id"]))["shapes"]:
                yield [
                    {
                        **shape,
                        "job_id": job["id"],
                        "source": shape.get("source", "manual"),
                        "points": ",".join(map(str, shape["points"])),
                        "attributes": {
                            value["spec_id"]: value["value"]
                            for value in shape["attributes"]
                            if value["value"] or value["spec_id"] not in unset
                        },
                    }
                    for shape in shapes
                ]

    async def totals(self, _: int) -> dict[str, int]:
        """The API has no count of its own to compare with. That all images are there was checked with `load`."""
        return {}
