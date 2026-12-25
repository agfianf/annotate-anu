"""The toolsets, in the order the agent sees them. The order never changes between calls, so that clients can cache the list."""

from . import (
    annotations,
    exports,
    files,
    images,
    insights,
    projects,
    review,
    review_app,
    suggestions,
    work,
)

TOOLSETS = [
    projects.toolset,
    images.toolset,
    suggestions.toolset,
    review_app.toolset,
    annotations.toolset,
    work.toolset,
    files.toolset,
    review.toolset,
    insights.toolset,
    exports.toolset,
]
