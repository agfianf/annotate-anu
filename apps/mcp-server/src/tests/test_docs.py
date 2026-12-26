"""The guide lists the tools that there are. After changing one, `uv run python -m tests.test_docs` from `src` writes the list anew."""

import inspect
import re
from pathlib import Path

from annotateanu_mcp.tools import TOOLSETS

GUIDE = Path(__file__).parents[4] / "docs/development/mcp-server.md"
START, END = "<!-- tools:start -->", "<!-- tools:end -->"
GROUPS = {
    "projects": "Projects and labels",
    "images": "Finding and looking at images",
    "suggestions": "Suggestions",
    "auto_label": "Many images on the server",
    "review_app": "Reviewing in the chat",
    "annotations": "Labels on images",
    "work": "Tasks and jobs",
    "files": "Files",
    "review": "Quality reviews",
    "insights": "Dataset health",
    "versions": "Dataset versions",
    "exports": "Exports",
}


def _first_sentence(text: str) -> str:
    return re.split(r"(?<=\.)\s", inspect.cleandoc(text), maxsplit=1)[0]


def listed() -> str:
    lines = []
    for toolset in TOOLSETS:
        lines += [f"**{GROUPS[toolset.name]}** (`{toolset.name}`)", ""]
        lines += ["| Tool | What it does | Changes something |", "| --- | --- | --- |"]
        for spec in toolset.specs:
            if spec.visibility == ("app",):
                continue
            asks = "confirm" in inspect.signature(spec.fn).parameters
            changes = "" if spec.kind == "read" else "asks" if asks else "yes"
            only = " stdio only." if spec.transport == "stdio" else ""
            lines.append(
                f"| `{spec.fn.__name__}` | {_first_sentence(spec.fn.__doc__)}{only} | {changes} |"
            )
        lines.append("")
    return "\n".join(lines)


def test_the_guide_lists_every_tool():
    text = GUIDE.read_text()
    assert text[text.index(START) + len(START) : text.index(END)].strip() == listed().strip()


if __name__ == "__main__":
    text = GUIDE.read_text()
    before, after = text[: text.index(START) + len(START)], text[text.index(END) :]
    GUIDE.write_text(f"{before}\n\n{listed()}\n{after}")
