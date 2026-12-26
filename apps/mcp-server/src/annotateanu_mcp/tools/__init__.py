"""The toolsets, in the order the agent sees them. The order never changes between calls, so that clients can cache the list."""

from . import (
    annotations,
    auto_label,
    exports,
    files,
    images,
    insights,
    projects,
    review,
    review_app,
    suggestions,
    versions,
    work,
)

TOOLSETS = [
    projects.toolset,
    images.toolset,
    suggestions.toolset,
    auto_label.toolset,
    review_app.toolset,
    annotations.toolset,
    work.toolset,
    files.toolset,
    review.toolset,
    insights.toolset,
    versions.toolset,
    exports.toolset,
]
