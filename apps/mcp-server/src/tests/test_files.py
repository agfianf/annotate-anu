import os
import re

import httpx
import pytest
from mcp import Client

from annotateanu_mcp import server
from annotateanu_mcp.config import Settings
from annotateanu_mcp.tools import files

from .conftest import body, png, text


@pytest.fixture(autouse=True)
def only_files(monkeypatch):
    monkeypatch.setattr(server, "TOOLSETS", [files.toolset])
    for name in [name for name in os.environ if name.startswith("ANNOTATEANU_")]:
        monkeypatch.delenv(name)


def entry(path, size=None):
    kind = {"type": "directory", "children_count": 2} if size is None else {"type": "file"}
    return {
        "name": path.rsplit("/")[-1],
        "path": path,
        "size": size,
        "children_count": None,
        **kind,
    }


async def test_a_folder_comes_in_pages(connect, fake):
    items = [entry("s/night"), *(entry(f"s/{n}.jpg", 1) for n in range(4)), entry("s/x.png", 1)]
    fake.on("GET", "/share", {"path": "s", "items": items, "total_count": 6})
    async with connect() as client:
        first = await client.call_tool("browse_files", {"path": "/s/", "limit": 3})
        last = await client.call_tool("browse_files", {"path": "s", "limit": 3, "page": 2})
        found = await client.call_tool("browse_files", {"path": "s", "search": "X"})
    assert fake.sent("GET", "/share")[0].url.params["path"] == "s"
    assert first.structured_content == {
        "path": "s",
        "folders": [{"path": "s/night", "entries": 2}],
        "images": ["s/0.jpg", "s/1.jpg"],
        "total_folders": 1,
        "total_images": 5,
        "next_page": 2,
    }
    assert last.structured_content["images"] == ["s/2.jpg", "s/3.jpg", "s/x.png"]
    assert last.structured_content["next_page"] is None
    assert found.structured_content["images"] == ["s/x.png"]


async def test_browsing_stays_on_the_share(connect, fake):
    async with connect() as client:
        result = await client.call_tool("browse_files", {"path": "a/../../etc"})
    assert result.is_error and not fake.requests


# Uploading


@pytest.fixture
def allowed(tmp_path):
    folder = tmp_path / "allowed"
    folder.mkdir()
    return folder


@pytest.fixture
def secret(tmp_path):
    """A real picture that the user did not allow, so that only the place can be why it is refused."""
    path = tmp_path / "secret.png"
    path.write_bytes(png(31, 31))
    return path


@pytest.fixture
def share(fake):
    """A folder on the share that is not there yet, and takes files as api-core does."""
    fake.stored = stored = {}
    fake.folders = folders = set()

    def listing(request):
        if request.url.params["path"] not in folders:
            return httpx.Response(404, json={"message": "Directory not found"})
        return {"items": [entry(f"in/{name}", len(data)) for name, data in stored.items()]}

    def make(request):
        folders.add(body(request)["nested_path"])
        return {"created": [], "skipped": []}

    def upload(request):
        assert request.url.params["destination"] in folders
        boundary = request.headers["content-type"].split("boundary=")[1].encode()
        saved = []
        for part in request.content.split(b"--" + boundary)[1:-1]:
            head, data = part.split(b"\r\n\r\n", 1)
            name = re.search(rb'filename="([^"]*)"', head)[1].decode()
            while name in stored:
                name = name.replace(".", "_1.")
            stored[name] = data[:-2]
            saved.append(f"in/{name}")
        return {"uploaded": saved, "failed": []}

    fake.on("GET", "/share", listing)
    fake.on("POST", "/share/mkdir-nested", make)
    fake.on("POST", "/share/upload", upload)
    return fake


async def send(connect, roots, *paths, **options):
    async with connect(upload_roots=[roots]) as client:
        return await client.call_tool(
            "upload_images",
            {"paths": [str(path) for path in paths], "destination": "in"},
            **options,
        )


async def test_uploading_is_off_until_the_user_allows_a_folder(connect, share, secret):
    async with connect() as client:
        result = await client.call_tool(
            "upload_images", {"paths": [str(secret)], "destination": "in"}
        )
    assert result.is_error and "ANNOTATEANU_UPLOAD_ROOTS" in text(result)
    assert not share.requests


async def test_a_folder_that_does_not_exist_is_said_to_be_wrong(connect, share, tmp_path, secret):
    result = await send(connect, tmp_path / "gone", secret)
    assert result.is_error and "does not exist" in text(result)


async def test_a_folder_is_uploaded_once(connect, share, allowed):
    for number in range(25):
        (allowed / f"{number:02}.png").write_bytes(png(20 + number, 20))
    (allowed / "notes.txt").write_text("not for the share")
    (allowed / 'say "hi".png').write_bytes(png(9, 9))
    seen = []

    async def progress(done, total, message):
        seen.append((done, total))

    first = await send(connect, allowed, allowed, progress_callback=progress)
    assert first.structured_content["uploaded"] == 26, text(first)
    assert share.stored["03.png"] == png(23, 20) and "notes.txt" not in share.stored
    assert seen == [(20, 26), (26, 26)]
    assert len(share.sent("POST", "/share/mkdir-nested")) == 1

    again = await send(connect, allowed, allowed)
    assert again.structured_content["already_there"] == 26
    assert len(share.sent("POST", "/share/upload")) == 2


async def test_another_file_of_the_same_name_is_kept_apart(connect, share, allowed):
    share.folders.add("in")
    share.stored["a.png"] = b"other"
    (allowed / "a.png").write_bytes(png())
    result = await send(connect, allowed, allowed / "a.png")
    assert result.structured_content["saved_under_other_names"] == ["in/a_1.png"]
    assert not share.sent("POST", "/share/mkdir-nested")


async def test_one_call_has_an_end_and_says_so(connect, share, allowed, monkeypatch):
    monkeypatch.setattr(files, "CALL_FILES", 3)
    monkeypatch.setattr(files, "BATCH_FILES", 2)
    for number in range(5):
        (allowed / f"{number}.png").write_bytes(png(20 + number, 20))
    first = await send(connect, allowed, allowed)
    assert first.structured_content["uploaded"] == 3
    assert first.structured_content["not_tried"] == 2
    second = await send(connect, allowed, allowed)
    assert second.structured_content["uploaded"] == 2
    assert second.structured_content["not_tried"] == 0
    assert len(share.stored) == 5


async def test_a_broken_connection_says_how_far_it_got(connect, share, allowed, monkeypatch):
    monkeypatch.setattr(files, "BATCH_FILES", 1)
    (allowed / "a.png").write_bytes(png(20, 20))
    (allowed / "b.png").write_bytes(png(21, 20))
    whole = share._routes[0]

    def breaks(request):
        if len(share.sent("POST", "/share/upload")) == 2:
            raise httpx.ReadTimeout("slow")
        return whole[2][0](request)

    share.on("POST", "/share/upload", breaks)
    result = await send(connect, allowed, allowed)
    assert result.is_error and "1 images were uploaded before that" in text(result)


def refusals(result):
    return {
        os.path.basename(one["path"]): one["reason"] for one in result.structured_content["refused"]
    }


async def test_only_what_is_inside_the_folder_leaves_the_machine(connect, share, allowed, secret):
    outside = secret.parent
    (allowed / "sub").mkdir()
    (allowed / "link.png").symlink_to(secret)
    (allowed / "way").symlink_to(outside)
    (allowed / "chain.png").symlink_to(allowed / "link.png")
    # A folder whose name starts like the allowed one
    (outside / "allowed-not").mkdir()
    (outside / "allowed-not" / "twin.png").write_bytes(png(32, 32))
    result = await send(
        connect,
        allowed,
        secret,
        allowed / "link.png",
        allowed / "chain.png",
        allowed / "way" / "secret.png",
        allowed / "sub" / ".." / ".." / "secret.png",
        outside / "allowed-not" / "twin.png",
        "secret.png",
        "~/secret.png",
        "/etc/passwd",
        "/",
    )
    assert result.structured_content["uploaded"] == 0 and not share.sent("POST", ".*")
    assert result.structured_content["refused_total"] == 10


async def test_links_inside_the_folder_are_fine(connect, share, allowed):
    (allowed / "real").mkdir()
    (allowed / "real" / "a.png").write_bytes(png(20, 20))
    (allowed / "same").symlink_to(allowed / "real")
    result = await send(connect, allowed, allowed / "same" / "a.png")
    assert result.structured_content["uploaded"] == 1


async def test_only_pictures_leave_the_machine(connect, share, allowed, monkeypatch):
    monkeypatch.setattr(files, "MAX_FILE", 100_000)
    (allowed / "words.png").write_text("password: hunter2")
    # A real beginning, so that looking at the header is not enough
    (allowed / "cut.png").write_bytes(png(300, 300)[:200] + b"password: hunter2")
    (allowed / ".hidden.png").write_bytes(png())
    (allowed / ".ssh").mkdir()
    (allowed / ".ssh" / "in.png").write_bytes(png())
    (allowed / "big.png").write_bytes(png() + b"0" * 100_000)
    (allowed / "key.pem").write_text("key")
    (allowed / "folder.png").mkdir()
    os.mkfifo(allowed / "pipe.png")
    names = ["words.png", "cut.png", ".hidden.png", ".ssh/in.png", "big.png", "key.pem"]
    names += ["folder.png", "pipe.png", "missing.png"]
    result = await send(connect, allowed, *(allowed / name for name in names))
    assert result.structured_content["uploaded"] == 0 and not share.sent("POST", ".*")
    reasons = refusals(result)
    assert set(reasons) == {os.path.basename(name) for name in names}
    assert "not a picture" in reasons["words.png"] and "not a picture" in reasons["cut.png"]
    assert reasons["pipe.png"] == reasons["folder.png"] == "not a file"
    assert reasons["missing.png"] == "there is no such file"


async def test_a_picture_that_unpacks_to_too_much_is_refused(connect, share, allowed, monkeypatch):
    monkeypatch.setattr(files, "MAX_PIXELS", 100)
    (allowed / "bomb.png").write_bytes(png(20, 20))
    result = await send(connect, allowed, allowed / "bomb.png")
    assert "megapixels" in refusals(result)["bomb.png"] and not share.sent("POST", ".*")


async def test_uploading_is_never_offered_over_http(connect):
    """Over HTTP the paths would be those of the server, for every caller."""
    over_http = server.create_server(Settings(), "http")
    async with Client(over_http) as remote, connect() as local:
        assert [tool.name for tool in (await remote.list_tools()).tools] == ["browse_files"]
        assert "upload_images" in {tool.name for tool in (await local.list_tools()).tools}


async def test_a_file_that_grows_is_read_to_the_limit_only(allowed, monkeypatch):
    (allowed / "a.png").write_bytes(png())
    real = os.fstat

    def before_it_grew(descriptor):
        found = real(descriptor)
        monkeypatch.setattr(files, "MAX_FILE", found.st_size - 1)
        return os.stat_result((found.st_mode, 0, 0, 1, 0, 0, 1, 0, 0, 0))

    monkeypatch.setattr(files.os, "fstat", before_it_grew)
    with pytest.raises(files._RefusalError, match="larger"):
        files._read(str(allowed / "a.png"), [str(allowed)], set())


@pytest.mark.parametrize("swapped", ["file", "folder"])
@pytest.mark.parametrize("moment", ["realpath", "stat"])
async def test_a_link_put_in_place_after_the_check_leads_nowhere(
    allowed, secret, monkeypatch, swapped, moment
):
    inside = allowed / "sub"
    inside.mkdir()
    target = inside / secret.name
    target.write_bytes(png(20, 20))
    module = files.os.path if moment == "realpath" else files.os
    real = getattr(module, moment)

    def swap(path, *args, **kwargs):
        found = real(path, *args, **kwargs)
        victim = target if swapped == "file" else inside
        # The last check of the thing that is swapped
        if not victim.is_symlink() and (moment == "realpath" or path == victim.name):
            victim.rename(allowed / "aside")
            victim.symlink_to(secret if swapped == "file" else secret.parent)
        return found

    monkeypatch.setattr(module, moment, swap)
    with pytest.raises(files._RefusalError):
        files._read(str(target), [str(allowed)], set())
    monkeypatch.undo()
    assert (target if swapped == "file" else inside).is_symlink()


@pytest.mark.skipif(not os.path.isdir("/proc/self/fd"), reason="Needs Linux")
async def test_no_descriptor_stays_open(allowed, secret):
    (allowed / "sub").mkdir()
    (allowed / "sub" / "a.png").write_bytes(png())
    (allowed / "sub" / "b.png").write_text("no")
    before = len(os.listdir("/proc/self/fd"))
    files._read(str(allowed / "sub" / "a.png"), [str(allowed)], set())
    files._images_at(str(allowed / "sub"), [str(allowed)])
    for name in ("sub/b.png", "sub/c.png", "nowhere/c.png", "sub/a.png/x.png", "sub"):
        with pytest.raises(files._RefusalError):
            files._read(str(allowed / name), [str(allowed)], set())
    assert len(os.listdir("/proc/self/fd")) == before


async def test_pictures_that_got_a_number_are_not_sent_again(connect, share, allowed):
    """Two folders with a file of one name each: the second is stored as `a_1.png`, and a repeated call has to know it there."""
    for folder, side in (("one", 40), ("two", 90)):
        (allowed / folder).mkdir()
        (allowed / folder / "a.png").write_bytes(png(side, side))
    arguments = {"paths": [str(allowed / "one"), str(allowed / "two")], "destination": "both"}
    async with connect(upload_roots=[allowed]) as client:
        first = await client.call_tool("upload_images", arguments)
        again = await client.call_tool("upload_images", arguments)
    assert first.structured_content["uploaded"] == 2
    assert again.structured_content["already_there"] == 2
