#!/usr/bin/env python3
"""Tries tools/deployment.py for real: two deployments with made-up data, three made-up releases in a copy of the repository, of which one fails. Needs Docker, no GPU, and some minutes. `make test-deployment` starts it.

Everything it makes has a name of its own, and is deleted at the end.
"""

import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

REPOSITORY = Path(__file__).resolve().parent.parent
MARK = secrets.token_hex(3)
OURS = tuple(f"annotateanu-{kind}{MARK}" for kind in "rbodpf")
PASSWORD = "Only-for-this-test-1!"
BEGAN = time.monotonic()
SECRETS = "SELECT (SELECT count(*) FROM refresh_tokens) + (SELECT count(auth_token) FROM registered_models)"


def sh(*command: object, cwd: Path | None = None, env: dict | None = None, fails: bool = False) -> str:
    done = subprocess.run([str(part) for part in command], cwd=cwd, env=env, capture_output=True, text=True, check=False, stdin=subprocess.DEVNULL)
    if bool(done.returncode) != fails:
        raise AssertionError(f"{' '.join(map(str, command))}\n{'should have failed' if fails else 'failed'}\n{done.stdout[-3000:]}\n{done.stderr[-3000:]}")
    return done.stdout + done.stderr


def free_ports(count: int) -> list[int]:
    open_ = [socket.socket() for _ in range(count)]
    for one in open_:
        one.bind(("127.0.0.1", 0))
    ports = [one.getsockname()[1] for one in open_]
    for one in open_:
        one.close()
    return ports


def check(name: str, is_right: object) -> None:
    if not is_right:
        raise AssertionError(name)
    print(f"PASS {time.monotonic() - BEGAN:4.0f} s  {name}", flush=True)


class Place:
    """One deployment, as the person at the keyboard and the browser see it."""

    def __init__(self, name: str, code: Path, home: Path, is_protected: bool) -> None:
        self.name, self.project, self.code, self.home = name, f"annotateanu-{name}", code, home
        self.token = None
        self("init")
        web, api, mcp, database = free_ports(4)
        self.web = f"http://127.0.0.1:{web}"
        new = {
            "ANU_PROTECTED": str(is_protected).lower(),
            "ANU_LABEL": "" if is_protected else "DEV",
            "ANU_WEB_URL": self.web,
            "ANU_WEB_PORT": f"127.0.0.1:{web}",
            "ANU_API_PORT": f"127.0.0.1:{api}",
            "ANU_MCP_PORT": f"127.0.0.1:{mcp}",
            "ANU_POSTGRES_PORT": f"127.0.0.1:{database}",
            "ANU_SERVICES": "postgres redis api-core api-core-worker mcp-server frontend-prod",
            "ANU_WORKER_PROCESSES": "1",
            # Of a range that is set aside for tests, so that it hides no real network
            "ANU_SUBNET": f"198.18.{secrets.randbelow(256)}.{secrets.randbelow(8) * 32}/27",
        }
        file = home / name / "settings.env"
        file.write_text("\n".join(f"{key}={new[key]}" if (key := line.split("=")[0]) in new else line for line in file.read_text().splitlines()))

    def __call__(self, *command: str, fails: bool = False) -> str:
        return sh(sys.executable, self.code / "tools/deployment.py", self.name, *command, env={**os.environ, "ANU_DEPLOYMENTS": str(self.home)}, fails=fails)

    def sql(self, statement: str) -> str:
        return sh("docker", "exec", f"{self.project}-postgres", "psql", "-U", "annotateanu", "-v", "ON_ERROR_STOP=1", "-qAtc", statement).strip()

    def call(self, method: str, path: str, body: dict | bytes | None = None, kind: str = "application/json", token: str | None = None) -> dict:
        data = body if isinstance(body, bytes) or body is None else json.dumps(body).encode()
        request = urllib.request.Request(f"{self.web}/api/v1{path}", data, {"Content-Type": kind}, method=method)
        if token or self.token:
            request.add_header("Authorization", f"Bearer {token or self.token}")
        with urllib.request.urlopen(request, timeout=20) as answer:
            return json.load(answer)["data"]

    def sign_in(self) -> str:
        form = urllib.parse.urlencode({"username": "nia@example.com", "password": PASSWORD}).encode()
        return self.call("POST", "/auth/login", form, "application/x-www-form-urlencoded")["access_token"]

    def refuses(self, token: str) -> bool:
        try:
            self.call("GET", "/auth/me", token=token)
            return False
        except urllib.error.HTTPError as error:
            return error.code == 401
        except OSError:
            return False

    def wait(self) -> None:
        for _ in range(60):
            if self.refuses("nobody"):
                return
            time.sleep(1)

    def version(self) -> str:
        return sh("docker", "inspect", f"{self.project}-api-core", "--format", "{{.Config.Image}} {{.State.Running}}").strip().partition(":")[2]

    def files(self) -> str:
        return sh("docker", "exec", f"{self.project}-api-core", "sh", "-c", "cd /data/share && find . -type f | sort | xargs md5sum")

    def add_project(self, name: str) -> None:
        self.sql(f"INSERT INTO projects (name, slug, owner_id) SELECT '{name}', lower('{name}'), id FROM users")

    def has_extra(self) -> bool:
        return self.sql("SELECT count(*) FROM information_schema.columns WHERE table_name = 'projects' AND column_name = 'extra'") == "1"

    def upload(self, name: str) -> None:
        picture = (self.code / "apps/web/public/favicon-32x32.png").read_bytes()
        part = f'--x\r\nContent-Disposition: form-data; name="files"; filename="{name}"\r\nContent-Type: image/png\r\n\r\n'.encode() + picture + b"\r\n--x--\r\n"
        self.call("POST", "/share/upload?destination=", part, "multipart/form-data; boundary=x")

    def fill(self) -> None:
        person = {"email": "nia@example.com", "username": "nia", "password": PASSWORD}
        self.call("POST", "/auth/register", {**person, "confirm_password": PASSWORD, "full_name": "Nia"})
        self.token = self.sign_in()
        self.call("POST", "/projects", {"name": "Street", "slug": "street"})
        self.upload("street.png")
        self.sql("INSERT INTO registered_models (name, endpoint_url, auth_token) VALUES ('m', 'http://m', 'secret')")


def release(code: Path, number: str, migrations: dict[str, str]) -> None:
    """A commit with another version number and these migrations, tagged on main."""
    config = code / "apps/api-core/src/app/config.py"
    config.write_text(re.sub(r'(API_CORE_VERSION: str = Field\(default=)"[^"]+"', rf'\1"{number}"', config.read_text()))
    versions = code / "apps/api-core/src/migrations/versions"
    for name, upgrade in migrations.items():
        revision, before = name.split(" after ")
        text = f'from alembic import op\n\nrevision = "{revision}"\ndown_revision = "{before}"\nbranch_labels = depends_on = None\n\n\ndef upgrade():\n{upgrade}\n\n\ndef downgrade():\n    pass\n'
        (versions / f"29990101_0000-{revision}_test.py").write_text(text)
    sh("git", "add", "-A", cwd=code)
    sh("git", "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "--allow-empty", "-qm", number, cwd=code)
    sh("git", "tag", f"v{number}", cwd=code)
    sh("git", "push", "-q", "--tags", "origin", "main", cwd=code)


def make_releases(work: Path) -> Path:
    code = work / "code"
    sh("git", "clone", "-q", "--bare", REPOSITORY, work / "origin.git")
    sh("git", "clone", "-q", "--no-checkout", work / "origin.git", code)
    # The commit that is checked out here, with what was edited
    commit = sh("git", "stash", "create", cwd=REPOSITORY).strip() or sh("git", "rev-parse", "HEAD", cwd=REPOSITORY).strip()
    sh("git", "fetch", "-q", REPOSITORY, commit, cwd=code)
    sh("git", "checkout", "-q", "-B", "main", commit, cwd=code)
    sh("git", "push", "-qf", "origin", "main", cwd=code)
    versions = code / "apps/api-core/src/migrations/versions"
    texts = "\n".join(file.read_text() for file in versions.glob("*.py"))
    # A migration that joins two names both
    earlier = {name for line in re.findall(r"^down_revision.*", texts, re.M) for name in re.findall(r"""["'](\w+)["']""", line)}
    (head,) = set(re.findall(r"""^revision.*?["'](\w+)["']""", texts, re.M)) - earlier
    release(code, "9.0.0", {})
    # With a secret that only this version has
    secrets_sql = code / "tools/deployment-clean-copy.sql"
    secrets_sql.write_text(secrets_sql.read_text() + "UPDATE projects SET extra_token = NULL;\n")
    release(code, "9.1.0", {f"b{MARK}01 after {head}": '    op.execute("ALTER TABLE projects ADD COLUMN extra text, ADD COLUMN extra_token text")'})
    # The first half is there for good when the second one fails
    half = '    with op.get_context().autocommit_block():\n        op.execute("ALTER TABLE projects DROP COLUMN extra")\n    op.execute("SELECT no_such_column")'
    # Its revision stays the same, so that alone does not say whether the database changed
    release(code, "9.2.0", {f"b{MARK}02 after b{MARK}01": half})
    return code


def try_releases(code: Path, home: Path) -> None:
    """Forward, a release that fails, and no room for a backup."""
    real = Place(f"r{MARK}", code, home, is_protected=True)
    real("deploy", "main", fails=True)
    real("deploy", "9.9.9", fails=True)
    check("a protected deployment takes only releases", "Nothing was deployed yet" in real("status"))
    real("deploy", "9.0.0")
    real.fill()
    check("a first deploy starts with an empty database that can be used", real.sql("SELECT count(*) FROM projects") == "1")

    real("deploy", "9.1.0")
    real.add_project("Later")
    check("a release updates the database", real.version().startswith("9.1.0 true") and real.sql("SELECT count(extra) FROM projects") == "0")
    said = real("deploy", "9.2.0", fails=True)
    check("a release that fails halfway is undone, with the database", "was not deployed" in said and real.version().startswith("9.1.0 true") and real.sql("SELECT count(extra) || ' ' || count(*) FROM projects") == "0 2")
    real.wait()
    check("and the version from before answers again", real.refuses("nobody"))

    # Like a full disk: no backup can be written
    settings = home / real.name / "settings.env"
    settings.write_text(settings.read_text().replace("ANU_BACKUPS=", f"ANU_BACKUPS={settings}/no-folder"))
    for command in (("deploy", "9.1.0"), ("rollback", "--yes")):
        said = real(*command, fails=True)
        real.wait()
        check(f"without room for a backup, {command[0]} leaves the app running as it was", "runs again" in said and real.version().startswith("9.1.0 true") and real.refuses("nobody"))


def try_ways_back(code: Path, home: Path) -> None:
    real = Place(f"b{MARK}", code, home, is_protected=True)
    real("deploy", "9.0.0")
    real.fill()
    real("deploy", "9.1.0")
    real.add_project("Later")
    real("rollback", fails=True)
    check("going back asks first, and does nothing when nobody can answer", real.version().startswith("9.1.0 true"))

    image = f"{real.project}/web:9.0.0"
    sh("docker", "tag", image, f"{real.project}/held:9.0.0")
    sh("docker", "rmi", image)
    said = real("rollback", "--restore-database", "--yes", fails=True)
    real.wait()
    check("when the version from before cannot start, everything stays as it was", "runs again" in said and real.version().startswith("9.1.0 true") and real.refuses("nobody") and real.sql("SELECT count(*) FROM projects") == "2")
    sh("docker", "tag", f"{real.project}/held:9.0.0", image)

    real("rollback", "--yes")
    check("going back keeps the work since then", real.version().startswith("9.0.0 true") and real.sql("SELECT count(*) FROM projects") == "2")
    said = real("deploy", "9.0.0", fails=True)
    check("a version that does not know the database is refused before anything stops", "does not know" in said and real.version().startswith("9.0.0 true"))


def try_restoring(code: Path, home: Path) -> None:
    real = Place(f"o{MARK}", code, home, is_protected=True)
    real("deploy", "9.0.0")
    real.fill()
    real("deploy", "9.1.0")
    real.add_project("Lost")
    real("deploy", "9.1.0")
    images = sh("docker", "images", "--filter", f"reference={real.project}/web", "--format", "{{.Tag}}").split()
    check("only this version and the one before keep their images and files", sorted(images) == sorted(path.name for path in (home / real.name / "releases").iterdir()) == ["9.0.0", "9.1.0"])
    real("rollback", "--restore-database", "--yes")
    check("going back with the database takes it to before the version, also when that was deployed twice", real.sql("SELECT string_agg(name, ' ') FROM projects") == "Street" and not real.has_extra())
    saved = max((home / real.name / "backups").glob("*before-rollback*"), key=lambda file: file.stat().st_mtime)
    check("and what leaves the app is in a backup", saved.stat().st_size > 10_000)


def try_copies(code: Path, home: Path) -> None:
    """Deployments beside each other, filled from each other."""
    dev, real = Place(f"d{MARK}", code, home, is_protected=False), Place(f"p{MARK}", code, home, is_protected=True)
    # A folder of the machine instead of a volume, as an override can have it
    pictures = home / "pictures"
    pictures.mkdir()
    (pictures / "mounted.png").write_text("picture")
    (home / dev.name / "compose.override.yml").write_text(f"services:\n  api-core:\n    volumes:\n      - {pictures}:/data/share/mounted\n")
    dev("deploy", "v9.0.0")
    dev.fill()

    with socket.socket() as taken:
        taken.bind(("127.0.0.1", int(real.web.rpartition(":")[2])))
        taken.listen()
        said = real("deploy", "9.0.0", "--copy-from", dev.project, "--keep-sign-ins", fails=True)
    check("a move that cannot start says so", "is not all right" in said)
    dev.add_project("Meanwhile")
    real("deploy", "9.0.0", "--copy-from", dev.project, "--keep-sign-ins", "--yes")
    check("and can be repeated, with the same rows and the same files as in the original", real.sql("SELECT count(*) FROM projects") == "2" and "street.png" in real.files() and "mounted.png" in real.files() and real.files() == dev.files())
    check("moving a deployment takes its sign-ins along", int(real.sql(SECRETS)) == int(dev.sql(SECRETS)) > 1)
    check("a sign-in of one is worth nothing in the other", real.refuses(dev.token) and not dev.refuses(dev.token))
    real.add_project("Later")
    said = real("deploy", "9.1.0", "--copy-from", dev.project, "--yes", fails=True)
    check("nothing is copied over the data of a protected deployment", "protected" in said and real.sql("SELECT count(*) FROM projects") == "3")

    dev.upload("only-dev.png")
    dev("deploy", "v9.2.0", "--copy-from", real.project, "--yes", fails=True)
    check("a copy that fails leaves the data and the files that were there", dev.version().startswith("v9-0-0") and dev.sql("SELECT count(*) FROM projects") == "2" and "only-dev.png" in dev.files())
    fresh = Place(f"f{MARK}", code, home, is_protected=False)
    fresh("deploy", "v9.2.0", "--copy-from", real.project, fails=True)
    left = int(fresh.sql(SECRETS))
    fresh("deploy", "v9.1.0")
    check("what a failed copy left behind has no secrets when it starts later", left > 1 and fresh.sql(SECRETS) == "0" and fresh.sql("SELECT count(*) FROM projects") == "3")

    dev("deploy", "v9.1.0", "--copy-from", real.project, "--yes")
    check("a copy for trying things has the work, and no sign-in or stored password", dev.sql(SECRETS) == "0" and dev.sql("SELECT count(*) FROM projects") == "3")
    check("what one does leaves the other alone", dev.has_extra() and not real.has_extra() and real.version().startswith("9.0.0 true"))
    check("people sign in with the password they know", dev.sign_in())
    label = 'grep -rlE "[\'\\`\\"]DEV[\'\\`\\"]" /usr/share/nginx/html/assets'
    check("only the deployment with a label says so", sh("docker", "exec", f"{dev.project}-web", "sh", "-c", label) and not sh("docker", "exec", f"{real.project}-web", "sh", "-c", label, fails=True))

    real("backup", "--files", "--nightly")
    time.sleep(1)
    real("backup", "--files", "--nightly")
    pictures = sorted((home / real.name / "backups").glob("*-files/share/street.png"))
    check("a backup has the images, and the next one needs no room for them again", len(pictures) == 2 and pictures[0].samefile(pictures[1]))

    mounts = sh("docker", "ps", "-a", "--filter", f"name={dev.project}", "--filter", f"name={real.project}", "--format", "{{.Names}} {{.Mounts}}").splitlines()
    check("no container has a volume of somebody else", len(mounts) == 12 and "docker_" not in "".join(mounts))
    sh("docker", "restart", *(f"{real.project}-{name}" for name in ("postgres", "redis", "api-core", "worker", "web")))
    real.wait()
    check("it comes back after a restart", real.refuses("nobody"))


def clean_up(work: Path) -> None:
    def ours(*command: str) -> list[str]:
        return [name for name in sh(*command).split() if name.startswith(OURS)]

    if left := ours("docker", "ps", "-a", "--format", "{{.Names}}"):
        sh("docker", "rm", "-f", *left)
    if left := ours("docker", "volume", "ls", "-q"):
        sh("docker", "volume", "rm", *left)
    if left := ours("docker", "network", "ls", "--format", "{{.Name}}"):
        sh("docker", "network", "rm", *left)
    if left := ours("docker", "images", "--format", "{{.Repository}}:{{.Tag}}"):
        sh("docker", "rmi", *left)
    # The files of a snapshot belong to root
    sh("docker", "run", "--rm", "-v", f"{work}:/work", "redis:7-alpine", "sh", "-c", "rm -rf /work/deployments")
    shutil.rmtree(work)


if __name__ == "__main__":
    folder = Path(tempfile.mkdtemp(prefix="annotateanu-deployment-"))
    failed = False
    try:
        code = make_releases(folder)
        # Three at once: each part runs the whole app up to three times
        with ThreadPoolExecutor(3) as both:
            for part in [both.submit(one, code, folder / "deployments") for one in (try_releases, try_ways_back, try_restoring, try_copies)]:
                if error := part.exception():
                    failed = True
                    said = error.read().decode() if isinstance(error, urllib.error.HTTPError) else ""
                    print(f"FAIL {type(error).__name__}: {error} {said}", file=sys.stderr)
    finally:
        clean_up(folder)
    sys.exit(failed)
