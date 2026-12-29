"""Import projects from a CVAT 1.x server.

It only checks and reports until you add --write. Projects that are here already are skipped, so it can be run again.

    CVAT_DATABASE_URL=postgresql://root@cvat-db:5432/cvat python -m app.cli.import_cvat --report report.json
    CVAT_DATABASE_URL=... python -m app.cli.import_cvat --owner admin@example.com --write

The image folders of CVAT have to be mounted below SHARE_ROOT, see docs/development/cvat-import.md.
"""

import argparse
import asyncio
import json
import os
import sys
import time
from collections import Counter
from pathlib import Path

from app.config import settings
from app.helpers.database import get_async_engine
from app.integrations.cvat import open_cvat
from app.models.annotation import detections, image_tags, segmentations
from app.models.data_management import project_images, shared_images
from app.models.image import images
from app.models.job import jobs
from app.models.task import tasks
from app.repositories.user import UserAsyncRepository
from app.schemas.auth import UserBase
from app.services.cvat_files import Folders
from app.services.cvat_import import CvatImport, ProjectReport
from app.services.project import PROJECT_CREATOR_ROLES
from app.services.table_statistics import analyze

SHOWN = ("tasks", "jobs", "images", "boxes", "polygons", "image_tags", "attribute_values")


def arguments(given: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="python -m app.cli.import_cvat",
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("--write", action="store_true", help="import; without it only a check")
    parser.add_argument("--owner", metavar="EMAIL", help="who will own the projects")
    parser.add_argument(
        "--project", type=int, action="append", metavar="N", help="only this CVAT project; repeat for more, 0 for tasks without a project"
    )  # fmt: skip
    parser.add_argument("--report", type=Path, help="write everything that was found as JSON")
    parser.add_argument(
        "--allow-missing-files", action="store_true", help="import labels of images whose file is not in the share"
    )  # fmt: skip
    folders = Folders()
    parser.add_argument("--share-folder", default=folders.share, help="CVAT's share, below SHARE_ROOT (%(default)s)")  # fmt: skip
    parser.add_argument("--data-folder", default=folders.data, help="the 'data' folder of CVAT's data volume, below SHARE_ROOT (%(default)s)")  # fmt: skip
    parser.add_argument("--converted-folder", default=folders.converted, help="where PNG copies of TIFF files go (%(default)s)")  # fmt: skip
    found = parser.parse_args(given)
    if found.write and not found.owner:
        parser.error("--write needs --owner")
    return found


def line(report: ProjectReport, seconds: float) -> str:
    counts = report.counts
    parts = [f"{counts[name]:,} {name.replace('_', ' ')}" for name in SHOWN if counts[name]]
    if report.not_imported:
        parts.append(f"{len(report.not_imported):,} NOT IMPORTED")
    if report.missing_files:
        parts.append(f"{len(report.missing_files):,} FILES MISSING")
    if report.other_sizes:
        parts.append(f"{len(report.other_sizes)} FILES OF ANOTHER SIZE")
    text = f"[{report.state}] {report.cvat_id} {report.name}: {', '.join(parts) or 'empty'} ({seconds:.1f} s)"
    return f"{text}\n    {report.message}" if report.message else text


def summary(reports: list[ProjectReport]) -> str:
    total = sum((report.counts for report in reports), Counter())
    reasons = Counter(
        f"{item['kind']}: {item['reason']}" for report in reports for item in report.not_imported
    )
    people = sorted(set().union(*(report.unknown_people for report in reports)))
    states = Counter(report.state for report in reports)
    lines = [
        "",
        f"Projects: {', '.join(f'{number} {state}' for state, number in states.items())}",
        ", ".join(f"{total[name]:,} {name.replace('_', ' ')}" for name in SHOWN),
        f"Attribute values that nobody set, with the default CVAT shows: {total['default_values']:,}",
        f"Shapes with points outside of the image, moved to its edge: {total['moved_to_the_edge']:,}",
        f"Files: {total['files']:,}, of them {sum(len(report.missing_files) for report in reports):,} missing and {total['files_to_convert']:,} TIFF",
        f"Photos lying on their side in CVAT, turned upright with their labels: {total['turned_images']:,}",
        *(f"Not imported: {number:,} x {reason}" for reason, number in reasons.most_common()),
    ]
    if people:
        lines.append(
            f"Assigned in CVAT but without an account here, so their jobs have nobody: {', '.join(people)}"
        )
    return "\n".join(lines)


async def main(options: argparse.Namespace) -> int:
    url = os.environ.get("CVAT_DATABASE_URL")
    if not url:
        print("Set CVAT_DATABASE_URL to the address of CVAT's database.", file=sys.stderr)
        return 2
    engine = get_async_engine()
    try:
        owner = None
        if options.owner:
            async with engine.connect() as connection:
                row = await UserAsyncRepository.get_by_email(connection, options.owner)
            owner = UserBase(**row) if row else None
            if not owner or not owner.is_active or owner.role not in PROJECT_CREATOR_ROLES:
                print(f"{options.owner} is no active admin or member here.", file=sys.stderr)
                return 2
        folders = Folders(options.share_folder, options.data_folder, options.converted_folder)
        reports = []
        async with open_cvat(url) as source:
            projects = await source.projects()
            if options.project:
                if unknown := set(options.project) - {project["id"] for project in projects}:
                    print(f"CVAT has no project {sorted(unknown)}.", file=sys.stderr)
                    return 2
                projects = [project for project in projects if project["id"] in options.project]
            run = CvatImport(
                engine,
                source,
                settings.SHARE_ROOT,
                folders=folders,
                owner=owner,
                write=options.write,
                allow_missing_files=options.allow_missing_files,
            )
            for project in projects:
                start = time.monotonic()
                reports.append(await run.run(project))
                print(line(reports[-1], time.monotonic() - start), flush=True)
        if any(report.state == "imported" for report in reports):
            await analyze(
                engine, tasks, jobs, images, shared_images, project_images, detections, segmentations, image_tags
            )  # fmt: skip
        print(summary(reports))
        if options.report:
            found = [report.as_dict() for report in reports]
            options.report.write_text(json.dumps(found, indent=2, ensure_ascii=False))
        if not options.write:
            print("Nothing was written. Add --write and --owner to import.")
        return int(any(report.state == "failed" for report in reports))
    finally:
        await engine.dispose()


if __name__ == "__main__":
    sys.exit(asyncio.run(main(arguments())))
