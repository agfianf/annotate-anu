"""Which images a question is about. One filter for searching, tagging, statistics and exports, so that they always mean the same images."""

from typing import Any, Literal

from mcp.server.mcpserver.exceptions import ToolError
from pydantic import BaseModel, ConfigDict, Field

from .client import Api
from .geometry import Share
from .lookups import project_labels, tag_ids

Issue = Literal["blur", "low_brightness", "high_brightness", "low_contrast", "duplicate"]
Review = Literal["good", "needs_fix", "unreviewed"]


class ImageFilter(BaseModel):
    """Everything given has to hold. An empty filter is every image of the project."""

    model_config = ConfigDict(extra="forbid")

    filename: str | None = Field(None, max_length=255, description="Part of the file name")
    path: str | None = Field(
        None, max_length=255, description="Pattern for the whole path, such as `street/*night*`"
    )
    task_ids: list[int] | None = None
    job_id: int | None = Field(None, description="Wins over task_ids")
    labels: list[str] | None = Field(
        None, description="Images with a box or an outline of any of these labels, by name or id"
    )
    label_confidence: tuple[Share, Share] | None = Field(
        None, description="Only count shapes of `labels` in this range, such as [0, 0.5]"
    )
    tags: list[str] | None = Field(None, description="Image tags, by name or id")
    without_tags: list[str] | None = None
    all_tags: bool = Field(False, description="Ask for all of `tags` instead of any")
    is_annotated: bool | None = Field(None, description="Has a label of any kind")
    has_suggestions: bool | None = Field(None, description="Has suggestions nobody decided about")
    review: list[Review] | None = Field(
        None, description="Any of these verdicts of the review in Explore"
    )
    min_objects: int | None = Field(None, ge=0, description="Boxes and outlines per image")
    max_objects: int | None = Field(None, ge=0)
    issues: list[Issue] | None = Field(
        None, description="Any of these. Only images whose quality was computed can match"
    )
    min_quality: float | None = Field(None, ge=0, le=1)
    max_quality: float | None = Field(None, ge=0, le=1)
    min_width: int | None = Field(None, ge=0)
    min_height: int | None = Field(None, ge=0)

    async def params(self, api: Api, project_id: int) -> dict[str, Any]:
        """As api-core reads it, in a query as well as in the `filter_snapshot` of an export."""
        if self.label_confidence and not self.labels:
            raise ToolError("label_confidence needs labels to look at")
        labels = None
        if self.labels:
            known = await project_labels(api, project_id)
            low, high = self.label_confidence or (None, None)
            span = "" if low is None else f":{low:.4f}:{high:.4f}"
            labels = [known.id_of(name) + span for name in self.labels]
        found = {
            "search": self.filename,
            "filepath_pattern": self.path,
            "task_ids": self.task_ids,
            "job_id": self.job_id,
            "labels": labels,
            "tag_ids": await tag_ids(api, project_id, self.tags or []) or None,
            "excluded_tag_ids": await tag_ids(api, project_id, self.without_tags or []) or None,
            "include_match_mode": "AND" if self.all_tags else None,
            "is_annotated": self.is_annotated,
            "has_suggestions": self.has_suggestions,
            "review": self.review,
            "object_count_min": self.min_objects,
            "object_count_max": self.max_objects,
            "issues": self.issues,
            "quality_min": self.min_quality,
            "quality_max": self.max_quality,
            "width_min": self.min_width,
            "height_min": self.min_height,
        }
        return {name: value for name, value in found.items() if value is not None}
