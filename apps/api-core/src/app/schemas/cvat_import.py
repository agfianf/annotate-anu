"""Schemas for imports from a CVAT server."""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AfterValidator, BaseModel, Field, SecretStr, field_validator

from app.models.cvat_import import cvat_import_projects

NAME_LENGTH = cvat_import_projects.c.name.type.length

Status = Literal["waiting", "running", "done", "stopped", "failed"]
ProjectState = Literal["waiting", "working", "checked", "imported", "here", "failed", "stopped"]


class CvatSignIn(BaseModel):
    """Where CVAT is, and an account there."""

    address: Annotated[str, Field(min_length=1, max_length=500)]
    username: Annotated[str, Field(min_length=1, max_length=150)]
    password: Annotated[SecretStr, Field(min_length=1, max_length=500)]


class CvatProject(BaseModel):
    id: int
    name: str
    tasks: int
    images: int
    updated_at: datetime | None
    #: The project here, when it came over before
    project_id: int | None


class CvatProjects(BaseModel):
    address: str
    projects: list[CvatProject]


class ChosenProject(BaseModel):
    id: Annotated[int, Field(ge=0, le=2**31 - 1)]
    #: CVAT takes a longer one than fits here
    name: Annotated[str, Field(max_length=1000), AfterValidator(lambda name: name[:NAME_LENGTH])]


class CvatImportStart(CvatSignIn):
    projects: Annotated[list[ChosenProject], Field(min_length=1, max_length=2000)]
    is_check: bool = True
    #: Bring a project over although CVAT has lost some of its pictures
    allow_missing_files: bool = False

    @field_validator("projects")
    @classmethod
    def _each_once(cls, projects: list[ChosenProject]) -> list[ChosenProject]:
        return list({project.id: project for project in projects}.values())


class LeftOut(BaseModel):
    kind: str
    reason: str
    count: int


class MissingPictures(BaseModel):
    count: int
    files: list[str]


class Download(BaseModel):
    files: int
    #: Estimated from a few of them, and unknown when none could be read
    bytes: int | None


class ImportReport(BaseModel):
    counts: dict[str, int]
    download: Download | None
    missing: MissingPictures
    left_out: list[LeftOut]
    other_sizes: int
    unknown_people: list[str]


class ImportedProject(BaseModel):
    cvat_id: int
    name: str
    state: ProjectState
    step: Literal["reading", "pictures", "storing"] | None
    done: int
    total: int
    message: str | None
    report: ImportReport | None
    project_id: int | None


class CvatImportSummary(BaseModel):
    id: UUID
    address: str
    username: str
    is_check: bool
    allow_missing_files: bool
    status: Status
    error: str | None
    started_by: str | None
    created_at: datetime
    finished_at: datetime | None
    project_count: int
    #: How many projects are in each state
    states: dict[ProjectState, int]


class CvatImportDetails(CvatImportSummary):
    projects: list[ImportedProject]
