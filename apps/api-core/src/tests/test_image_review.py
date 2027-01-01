"""The verdict of a review: who may give it, what it covers, and how Explore finds and counts it."""

import pytest
from sqlalchemy import select

from app.models.data_management import project_images
from tests.router_support import http_client
from tests.test_explore_suggestions import Gallery


@pytest.fixture
async def client(db_engine):
    async for client in http_client(db_engine):
        yield client


@pytest.fixture
def gallery(client, db_engine):
    return Gallery(client, db_engine)


async def review(gallery, state, who="annotator", **targets):
    return await gallery.client.put(
        f"/api/v1/projects/{gallery.project_id}/images/review",
        json={"state": state, **targets},
        headers=gallery.team[who]["headers"],
    )


def ids(gallery, *names):
    return [str(gallery.shared[name]) for name in names]


async def test_a_verdict_is_kept_found_and_counted(gallery):
    answer = await review(gallery, "good", shared_image_ids=ids(gallery, "both", "plain"))
    assert answer.json()["data"] == {"images_affected": 2, "images_changed": 2}
    await review(gallery, "needs_fix", shared_image_ids=ids(gallery, "pool"))

    _, shown = await gallery.explore()
    assert {name: image["review_state"] for name, image in shown.items()} == {
        "both": "good",
        "plain": "good",
        "pool": "needs_fix",
        "decided": None,
    }
    assert shown["both"]["reviewed_at"] and shown["both"]["reviewed_by_name"]
    assert shown["decided"]["reviewed_by_name"] is None

    assert await gallery.found(review=["good"]) == {"both", "plain"}
    assert await gallery.found(review=["unreviewed"]) == {"decided"}
    assert await gallery.found(review=["needs_fix", "unreviewed"]) == {"pool", "decided"}

    assert (await gallery.get("explore/sidebar"))["review"] == {
        "good": 2,
        "needs_fix": 1,
        "unreviewed": 1,
    }
    narrowed = await gallery.get("explore/sidebar", review=["good"])
    assert narrowed["review"] == {"good": 2, "needs_fix": 0, "unreviewed": 0}
    assert narrowed["filtered_images"] == 2


async def test_approving_the_rest_leaves_out_what_was_marked(gallery):
    await review(gallery, "needs_fix", shared_image_ids=ids(gallery, "pool"))
    scope = {
        "filters": {"review": ["unreviewed"]},
        "excluded_image_ids": ids(gallery, "decided"),
    }
    answer = await review(gallery, "good", scope=scope)
    assert answer.json()["data"] == {"images_affected": 2, "images_changed": 2}
    assert await gallery.found(review=["good"]) == {"both", "plain"}
    assert await gallery.found(review=["needs_fix"]) == {"pool"}
    assert await gallery.found(review=["unreviewed"]) == {"decided"}


async def test_the_first_reviewer_stays_and_a_verdict_can_be_taken_back(gallery, db_engine):
    one = ids(gallery, "both")
    await review(gallery, "good", shared_image_ids=one)
    again = await review(gallery, "good", who="owner", shared_image_ids=one)
    assert again.json()["data"] == {"images_affected": 1, "images_changed": 0}
    of_it = (
        select(
            project_images.c.review_state,
            project_images.c.reviewed_by,
            project_images.c.reviewed_at,
        )
        .where(project_images.c.project_id == gallery.project_id)
        .where(project_images.c.shared_image_id == gallery.shared["both"])
    )
    with db_engine.connect() as connection:
        assert str(connection.execute(of_it).one().reviewed_by) == str(
            gallery.team["annotator"]["id"]
        )
    await review(gallery, None, shared_image_ids=one)
    with db_engine.connect() as connection:
        assert tuple(connection.execute(of_it).one()) == (None, None, None)


async def test_who_may_review_and_what(gallery, db_engine):
    one = ids(gallery, "both")
    assert (await review(gallery, "good", who="viewer", shared_image_ids=one)).status_code == 403
    assert (await review(gallery, "splendid", shared_image_ids=one)).status_code == 422
    assert (await review(gallery, "good")).status_code == 422
    other = Gallery(gallery.client, db_engine)
    foreign = await review(gallery, "good", shared_image_ids=ids(other, "both"))
    assert foreign.status_code == 400
    assert await other.found(review=["good"]) == set()
