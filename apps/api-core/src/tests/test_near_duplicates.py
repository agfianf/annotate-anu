"""Near-duplicates are found among all measured images of a project, whichever batch they were measured in."""

import numpy as np
import pytest
from PIL import Image
from sqlalchemy import select
from sqlalchemy.ext.asyncio import create_async_engine

from app.config import settings
from app.models.data_management import shared_images
from app.models.image_quality import image_quality_metrics
from app.services.image_quality_service import ImageQualityService
from tests.api_support import add_pool_images, make_world


@pytest.fixture
async def engine(db_engine):
    engine = create_async_engine(db_engine.url.set(drivername="postgresql+asyncpg"))
    yield engine
    await engine.dispose()


async def test_a_copy_measured_in_a_later_batch_is_a_duplicate(engine, tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "SHARE_ROOT", tmp_path)
    noise = np.random.default_rng(1).integers(0, 256, (2, 64, 64, 3), dtype=np.uint8)
    for name, pixels in (("a.png", noise[0]), ("copy.png", noise[0]), ("other.png", noise[1])):
        Image.fromarray(pixels).save(tmp_path / name)
    world = await make_world(engine)
    async with engine.begin() as conn:
        for path in ("a.png", "copy.png", "other.png"):
            await add_pool_images(engine, world, [path])
            result = await ImageQualityService.process_pending_for_project(conn, world.project_id)
            assert result["processed"] == 1
        rows = await conn.execute(
            select(
                shared_images.c.file_path,
                image_quality_metrics.c.uniqueness,
                image_quality_metrics.c.issues,
            ).join(shared_images, shared_images.c.id == image_quality_metrics.c.shared_image_id)
        )
        found = {row.file_path: row for row in rows}
    # The first of the two looked unique when it was measured
    for name in ("a.png", "copy.png"):
        assert found[name].uniqueness == 0 and "duplicate" in found[name].issues, name
    assert found["other.png"].uniqueness > 0.1 and "duplicate" not in found["other.png"].issues


async def test_uniqueness_is_one_minus_the_share_of_equal_bits(engine):
    """Pairs in one batch count as well, and an image is never compared with itself."""
    world = await make_world(engine)
    one, two, three, none = await add_pool_images(
        engine, world, [f"bits/{name}.png" for name in ("one", "two", "three", "none")]
    )
    hashes = {one: "0" * 16, two: "0" * 15 + "f", three: "f" * 16, none: None}
    async with engine.connect() as conn:
        found = await ImageQualityService.compute_uniqueness_for_batch(
            conn, world.project_id, hashes
        )
        alone = await ImageQualityService.compute_uniqueness_for_batch(
            conn, world.project_id, {one: "0" * 16}
        )
    assert found == {one: 4 / 64, two: 4 / 64, three: 60 / 64, none: 1.0}
    assert alone == {one: 1.0}
