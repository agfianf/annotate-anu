"""How each label of a project is used, with a few examples of what it looks like."""

from collections import defaultdict

from sqlalchemy.ext.asyncio import AsyncConnection

from app.repositories.label_overview import LabelOverviewRepository
from app.repositories.project import LabelRepository
from app.schemas.project import ExampleBox, ExamplePicture, LabelExample, LabelOverview
from app.services.project_image import thumbnail_url

MAX_LABEL_EXAMPLES = 8
#: Outlines are thinned to this many points, which is plenty for one object in a side panel
MAX_POINTS = 50


def _outline(polygon: list | None) -> list[tuple[float, float]] | None:
    """At most `MAX_POINTS` points of an outline with four decimals, or None if it has no area to draw."""
    # Nothing checks that a stored point has two numbers
    points = [
        (round(point[0], 4), round(point[1], 4)) for point in polygon or [] if len(point) >= 2
    ]
    step = -(-len(points) // MAX_POINTS) or 1
    return points[::step] if len(points) >= 3 else None


async def list_label_overviews(
    connection: AsyncConnection, project_id: int, membership: dict | None, examples: int
) -> list[LabelOverview]:
    """Every label of the project in the order of the label list. With a `membership` only jobs count that this member may open.

    The examples are large shapes, each on another picture, and in a big project from different parts of it: pictures next to each other often look alike.
    """
    labels = await LabelRepository.list_for_project(connection, project_id)
    numbering = await LabelOverviewRepository.number_images(connection, project_id, membership)
    used = {}
    if labels and numbering.total:
        await LabelOverviewRepository.prepare(connection)
        used = {
            use.label_id: use
            for use in await LabelOverviewRepository.count_use(connection, numbering, examples)
        }

    # Nothing keeps the shapes in a project to its own labels
    pictures = {label["id"]: used[label["id"]].pictures for label in labels if label["id"] in used}
    # A label that is found in few places only may have more pictures there than one from each
    scarce = [
        label_id
        for label_id, found in pictures.items()
        if len(found) < min(examples, used[label_id].image_count)
    ]
    if scarce and numbering.block > 1:
        pictures |= await LabelOverviewRepository.best_pictures(
            connection, numbering, scarce, examples
        )

    shown = defaultdict(list)
    wanted = [(label_id, number) for label_id, found in pictures.items() for number in found]
    if wanted:
        for row in await LabelOverviewRepository.largest_shapes(connection, numbering, wanted):
            shown[row.label_id].append(
                LabelExample(
                    picture=ExamplePicture(
                        id=row.id,
                        filename=row.filename,
                        width=row.width,
                        height=row.height,
                        thumbnail_url=thumbnail_url(row.file_path),
                    ),
                    box=ExampleBox(
                        x_min=round(row.x_min, 4),
                        y_min=round(row.y_min, 4),
                        x_max=round(row.x_max, 4),
                        y_max=round(row.y_max, 4),
                    ),
                    points=_outline(row.polygon),
                )
            )
    return [
        LabelOverview(
            label_id=label["id"],
            image_count=used[label["id"]].image_count if label["id"] in used else 0,
            annotation_count=used[label["id"]].annotation_count if label["id"] in used else 0,
            examples=shown[label["id"]],
        )
        for label in labels
    ]
