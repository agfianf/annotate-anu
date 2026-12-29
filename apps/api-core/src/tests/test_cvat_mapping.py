"""What single values of CVAT become here."""

import pytest
from PIL import Image

from app.helpers.images import upright
from app.services import cvat_files, cvat_mapping
from app.services.cvat_mapping import NotImportedError


def shape(points: str, **more) -> dict:
    return {"points": points, "attributes": {}, "occluded": False, "group": 0, "z_order": 0} | more


def test_points_are_shares_of_the_image():
    assert cvat_mapping.points(shape("10,20,50,100"), 100, 200) == ([(0.1, 0.1), (0.5, 0.5)], False)


def test_points_outside_of_the_image_move_to_its_edge():
    assert cvat_mapping.points(shape("-5,0,150,100"), 100, 100) == ([(0, 0), (1, 1)], True)


@pytest.mark.parametrize("text", ["", "1,2,3", "1,x", "nan,1", "inf,2"])
def test_unreadable_points_are_refused(text):
    with pytest.raises(NotImportedError):
        cvat_mapping.points(shape(text), 100, 100)


def test_a_box_drawn_from_its_lower_right_corner_is_turned_round():
    assert cvat_mapping.box([(0.5, 0.6), (0.1, 0.2)]) == (0.1, 0.2, 0.5, 0.6)


def test_shapes_without_an_area_are_refused():
    with pytest.raises(NotImportedError):
        cvat_mapping.box([(1, 0.2), (1, 0.6)])
    with pytest.raises(NotImportedError):
        cvat_mapping.outline([(0, 0), (1, 1)])


def test_the_area_of_an_outline():
    around, area = cvat_mapping.outline([(0, 0), (0.5, 0), (0.5, 0.5), (0, 0.5)])
    assert around == (0, 0, 0.5, 0.5)
    assert area == pytest.approx(0.25)


@pytest.mark.parametrize(
    ("kind", "text", "value"),
    [
        ("boolean", "true", True),
        ("boolean", "False", False),
        ("boolean", "maybe", "maybe"),
        ("number", "3", 3),
        ("number", "2.5", 2.5),
        ("number", "", ""),
        ("number", "nan", "nan"),
        ("select", "true", "true"),
        ("text", "12", "12"),
    ],
)
def test_attribute_values_get_the_type_of_their_attribute(kind, text, value):
    found = cvat_mapping.attribute_value(kind, text)
    assert (found, type(found)) == (value, type(value))


def spec(input_type: str, values: str, default: str = "") -> dict:
    return {
        "id": 7,
        "name": "ripeness",
        "input_type": input_type,
        "values": values,
        "default_value": default,
    }


def test_attribute_definitions():
    assert cvat_mapping.attribute(spec("select", "NA\nRipe\n", "NA")) == {
        "id": "cvat-7",
        "name": "ripeness",
        "type": "select",
        "options": ["NA", "Ripe"],
        "defaultValue": "NA",
    }
    number = cvat_mapping.attribute(spec("number", "0\n10\n1", "0"))
    assert (number["min"], number["max"], number["defaultValue"]) == (0, 10, 0)
    assert cvat_mapping.attribute(spec("checkbox", "false", "false"))["defaultValue"] is False
    assert cvat_mapping.attribute(spec("text", ""))["type"] == "text"


def test_marks_of_a_shape_are_kept_only_when_set():
    specs = {7: {"name": "ripeness", "type": "select"}}
    plain = shape("", attributes={"7": "Ripe"})
    assert cvat_mapping.attributes(plain, specs) == ({"ripeness": "Ripe"}, 0)
    marked = shape("", occluded=True, group=4, z_order=-1)
    assert cvat_mapping.attributes(marked, {}) == (
        {"occluded": True, "cvat_group": 4, "cvat_z_order": -1},
        0,
    )


def test_an_attribute_without_a_value_gets_the_default_that_cvat_shows():
    specs = {
        7: {"name": "ripeness", "type": "select", "defaultValue": "NA"},
        8: {"name": "note", "type": "text"},
    }
    assert cvat_mapping.attributes(shape(""), specs) == ({"ripeness": "NA"}, 1)
    filled = shape("", attributes={"7": "Ripe"})
    assert cvat_mapping.attributes(filled, specs) == ({"ripeness": "Ripe"}, 0)


def test_an_attribute_goes_before_a_mark_of_the_same_name():
    found = cvat_mapping.attributes(
        shape("", occluded=True, attributes={"7": "partly"}),
        {7: {"name": "occluded", "type": "text"}},
    )
    assert found == ({"occluded": "partly"}, 0)


@pytest.mark.parametrize(
    ("status", "assigned", "has_labels", "here"),
    [
        ("completed", True, True, "completed"),
        ("validation", True, True, "review"),
        ("annotation", False, True, "in_progress"),
        ("annotation", True, False, "assigned"),
        ("annotation", False, False, "pending"),
    ],
)
def test_job_states(status, assigned, has_labels, here):
    assert cvat_mapping.job_status(status, assigned, has_labels) == here


def test_task_states():
    assert cvat_mapping.task_status(["completed", "completed"]) == "completed"
    assert cvat_mapping.task_status(["completed", "pending"]) == "in_progress"
    assert cvat_mapping.task_status(["assigned", "pending"]) == "pending"
    assert cvat_mapping.task_status([]) == "pending"


def test_slugs_start_with_the_number_and_fit():
    assert cvat_mapping.slug(22, "Palm  Fruit (2026)") == "cvat-22-palm-fruit-2026"
    assert cvat_mapping.slug(3, "果実") == "cvat-3"
    assert len(cvat_mapping.slug(3, "x" * 400)) == 200


def test_labels_without_a_usable_colour_get_one():
    row = {"name": "fruit", "color": ""}
    assert cvat_mapping.label(row, [], 0)["color"] == cvat_mapping.COLORS[0]
    assert cvat_mapping.label(row | {"color": "#fa32b7"}, [], 0)["color"] == "#FA32B7"


@pytest.mark.parametrize("mode", ["RGB", "L", "I;16", "F", "CMYK", "1"])
def test_every_kind_of_tiff_becomes_a_png_of_the_same_size(tmp_path, mode):
    Image.new(mode, (30, 20)).save(tmp_path / "a.tif")
    assert cvat_files.convert(tmp_path, {"a.tif": "copies/a.tif.png"}) == []
    with Image.open(tmp_path / "copies/a.tif.png") as copy:
        assert (copy.format, copy.size) == ("PNG", (30, 20))
        assert copy.mode in ("L", "RGB")


def test_a_broken_tiff_is_reported_and_leaves_no_half_copy(tmp_path):
    (tmp_path / "a.tif").write_bytes(b"II*\0broken")
    assert cvat_files.convert(tmp_path, {"a.tif": "copies/a.tif.png"}) == ["a.tif"]
    assert list((tmp_path / "copies").iterdir()) == []


def test_files_outside_of_the_share_count_as_missing(tmp_path):
    (tmp_path / "share").mkdir()
    (tmp_path / "secret.jpg").write_bytes(b"x")
    assert cvat_files.inspect(tmp_path / "share", ["../secret.jpg", "gone.jpg"]) == {}


@pytest.mark.parametrize("orientation", range(1, 9))
def test_labels_turn_with_the_photo(tmp_path, orientation):
    """A label on a white field of the stored picture is on that field when the picture is upright."""
    stored = Image.new("L", (80, 40))
    stored.paste(255, (10, 4, 30, 12))
    exif = Image.Exif()
    exif[0x0112] = orientation
    stored.save(tmp_path / "a.png", exif=exif)

    file = cvat_files.inspect(tmp_path, ["a.png"])["a.png"]
    turned = file.turned_since(80, 40)
    left, top, right, bottom = cvat_mapping.box(
        cvat_mapping.points(shape("10,4,30,12"), 80, 40, turned)[0]
    )
    with Image.open(tmp_path / "a.png") as img:
        shown = upright(img)
        assert file.shown == shown.size
        width, height = shown.size
        assert shown.getbbox() == tuple(
            round(value) for value in (left * width, top * height, right * width, bottom * height)
        )


def test_labels_stay_where_cvat_had_turned_the_photo():
    file = cvat_files.File(1, (80, 40), 6)
    assert (file.turned_since(80, 40), file.turned_since(40, 80)) == (6, 1)


def test_an_orientation_without_a_meaning_turns_nothing(tmp_path):
    exif = Image.Exif()
    exif[0x0112] = 0
    Image.new("L", (80, 40)).save(tmp_path / "a.jpg", exif=exif)
    assert cvat_files.inspect(tmp_path, ["a.jpg"])["a.jpg"].turned_since(80, 40) == 1
