"""Histogram intervals agree with inclusive integer gallery filters."""

import pytest
from sqlalchemy import func, select, update

from app.models.data_management import shared_images
from app.repositories.image_scope import ImageScopeRepository
from tests.test_explore_filters import gallery  # noqa: F401


@pytest.mark.asyncio
async def test_histogram_gaps_and_maximum_share_unique_bins(gallery):  # noqa: F811
    conn = gallery["conn"]
    for image_id, width in zip(gallery["pool"].values(), [0, 5, 95, 100, 100, 100]):
        await conn.execute(
            update(shared_images).where(shared_images.c.id == image_id).values(width=width)
        )
    [stats] = await ImageScopeRepository.numeric_column_stats(
        conn, gallery["project_id"], [shared_images.c.width]
    )
    bins = stats["histogram"]
    assert len(bins) == 20
    assert sum(bucket["count"] for bucket in bins) == 6
    assert bins[0] == {"bucket_start": 0, "bucket_end": 5, "count": 1}
    assert bins[1]["count"] == 1
    assert all(bucket["count"] == 0 for bucket in bins[2:19])
    assert bins[-1] == {"bucket_start": 95, "bucket_end": 100, "count": 4}


@pytest.mark.asyncio
async def test_constant_and_empty_histograms(gallery):  # noqa: F811
    conn = gallery["conn"]
    await conn.execute(
        update(shared_images)
        .where(shared_images.c.id.in_(gallery["pool"].values()))
        .values(width=512)
    )
    [stats] = await ImageScopeRepository.numeric_column_stats(
        conn, gallery["project_id"], [shared_images.c.width]
    )
    assert stats["histogram"] == [{"bucket_start": 512, "bucket_end": 512, "count": 6}]
    [empty] = await ImageScopeRepository.numeric_column_stats(conn, -1, [shared_images.c.width])
    assert empty["histogram"] == []


@pytest.mark.asyncio
async def test_columns_read_together_keep_their_own_numbers(gallery):  # noqa: F811
    """One constant column, one with missing values and one ordinary one, in one call and alone."""
    conn = gallery["conn"]
    values = [(640, None, 10), (640, 100, 20), (640, 300, None), (640, 100, 990), (640, 200, 500)]
    for image_id, (width, height, size) in zip(gallery["pool"].values(), values):
        await conn.execute(
            update(shared_images)
            .where(shared_images.c.id == image_id)
            .values(width=width, height=height, file_size_bytes=size)
        )
    columns = [shared_images.c.height, shared_images.c.width, shared_images.c.file_size_bytes]
    project_id = gallery["project_id"]
    together = await ImageScopeRepository.numeric_column_stats(conn, project_id, columns)
    alone = [
        (await ImageScopeRepository.numeric_column_stats(conn, project_id, [column]))[0]
        for column in columns
    ]
    assert together == alone
    for column, stats in zip(columns, together):
        present = (
            await conn.execute(
                select(func.count(column)).where(
                    shared_images.c.id.in_(list(gallery["pool"].values()))
                )
            )
        ).scalar_one()
        assert sum(bucket["count"] for bucket in stats["histogram"]) == present


@pytest.mark.asyncio
async def test_directory_filters_are_literal_and_preserve_roots(gallery):  # noqa: F811
    from app.repositories.project_image import ProjectImageRepository
    from app.schemas.image_filters import ImageFilterParams

    conn = gallery["conn"]
    paths = [
        "dataset/folder_1/a.jpg",
        "dataset/folderA1/b.jpg",
        "50%/c.jpg",
        "500/d.jpg",
        "root.jpg",
        "/absolute/e.jpg",
    ]
    ids = list(gallery["pool"].values())
    for image_id, path in zip(ids, paths):
        await conn.execute(
            update(shared_images).where(shared_images.c.id == image_id).values(file_path=path)
        )
    for directory, expected in [
        ("dataset/folder_1", ids[:1]),
        ("50%", ids[2:3]),
        ("", ids[4:5]),
        ("/absolute", ids[5:6]),
    ]:
        query = ProjectImageRepository.build_filtered_query(
            gallery["project_id"], ImageFilterParams(filepath_paths=[directory])
        )
        result = (await conn.execute(query)).fetchall()
        assert {row.id for row in result} == set(expected)


@pytest.mark.asyncio
async def test_category_deletion_rolls_back_and_preserves_children_when_requested(
    gallery,  # noqa: F811
    monkeypatch,
):  # noqa: F811
    from sqlalchemy import select

    from app.models.data_management import tag_categories, tags
    from app.repositories.tag_category import TagCategoryRepository
    from app.services.tag_category import TagCategoryService

    conn = gallery["conn"]
    category_id = (
        await conn.execute(select(tags.c.category_id).where(tags.c.id == gallery["tags"]["red"]))
    ).scalar_one()
    original_delete = TagCategoryRepository.delete

    async def fail(*args):
        raise RuntimeError("Injected failure after child removal")

    monkeypatch.setattr(TagCategoryRepository, "delete", fail)
    with pytest.raises(RuntimeError):
        async with conn.begin_nested():
            await TagCategoryService.delete(conn, category_id, gallery["project_id"], True)
    restored = (
        (await conn.execute(select(tags.c.id).where(tags.c.id.in_(gallery["tags"].values()))))
        .scalars()
        .all()
    )
    assert set(restored) == set(gallery["tags"].values())
    assert (
        await conn.execute(select(tag_categories.c.id).where(tag_categories.c.id == category_id))
    ).scalar_one() == category_id
    monkeypatch.setattr(TagCategoryRepository, "delete", original_delete)
    assert await TagCategoryService.delete(conn, category_id, gallery["project_id"], False)
    remaining = (
        (
            await conn.execute(
                select(tags.c.category_id).where(tags.c.id.in_(gallery["tags"].values()))
            )
        )
        .scalars()
        .all()
    )
    assert len(remaining) == len(gallery["tags"])
    assert all(value is not None and value != category_id for value in remaining)


@pytest.mark.asyncio
async def test_category_with_tags_removes_associations_atomically(gallery):  # noqa: F811
    from sqlalchemy import select

    from app.models.data_management import shared_image_tags, tag_categories, tags
    from app.services.tag_category import TagCategoryService

    conn = gallery["conn"]
    category_id = (
        await conn.execute(select(tags.c.category_id).where(tags.c.id == gallery["tags"]["red"]))
    ).scalar_one()
    assert await TagCategoryService.delete(conn, category_id, gallery["project_id"], True)
    assert not (
        await conn.execute(select(tags.c.id).where(tags.c.id.in_(gallery["tags"].values())))
    ).all()
    assert not (
        await conn.execute(
            select(shared_image_tags.c.tag_id).where(
                shared_image_tags.c.tag_id.in_(gallery["tags"].values())
            )
        )
    ).all()
    assert not (
        await conn.execute(select(tag_categories.c.id).where(tag_categories.c.id == category_id))
    ).all()
