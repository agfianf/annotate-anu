#!/usr/bin/env python3
"""Runs the app as deployments that know nothing of each other: each has its own version, data, keys and ports. See "Deployments" in docker/README.md.

It uses only the standard library, so that it works on a server without the packages of the apps.
"""

import argparse
import fcntl
import json
import os
import re
import secrets
import shutil
import signal
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

REPOSITORY = Path(__file__).resolve().parent.parent
HOME = Path(os.environ.get("ANU_DEPLOYMENTS") or Path.home() / "annotateanu-deployments")
VOLUMES = ("postgres", "redis", "core", "share", "thumbnails", "exports", "models")
#: Files that go along in a copy and a backup: volume -> service that has it, and where. Thumbnails are made again when somebody looks at them.
COPIED = {"core": ("api-core", "/app/data"), "share": ("api-core", "/data/share"), "exports": ("api-core", "/data/exports"), "models": ("model-server", "/code/models")}
#: Everything that writes to the database
APP = ("api-core", "api-core-worker", "mcp-server")
BUILT = ("backend", "model-server", "api-core", "mcp-server", "frontend-prod")
COUNTED = ("projects", "tasks", "jobs", "images", "detections", "segmentations", "users")
DATABASE = USER = "annotateanu"
#: SAM3 loads its model before it answers
START_SECONDS = 240


class Refused(Exception):
    """Something the person has to decide or correct. Only its text is shown."""


def say(text: str) -> None:
    try:
        print(f"{datetime.now():%H:%M:%S}  {text}", flush=True)
    except OSError:
        pass  # The connection to the terminal is gone, and the work goes on


def run(*command: str | Path, **options) -> str:
    """Its output. What a failed command said comes with the error."""
    options = {"stdout": subprocess.PIPE, "stderr": subprocess.PIPE} | options
    done = subprocess.run([str(part) for part in command], **options)
    if done.returncode:
        said = (done.stderr or b"").decode(errors="replace").strip() or (done.stdout or b"").decode(errors="replace").strip()
        raise Refused(f"`{' '.join(str(part) for part in command[:6])} …` failed:\n{said[-3000:]}")
    return (done.stdout or b"").decode(errors="replace").strip()


def git(*command: str) -> str:
    return run("git", "-C", REPOSITORY, *command)


def confirm(question: str, is_sure: bool) -> None:
    if is_sure:
        return
    if not sys.stdin.isatty():
        raise Refused(f"{question} Nobody can answer here: repeat it with --yes.")
    if input(f"{question} Type yes to go on: ").strip().lower() != "yes":
        raise Refused("Nothing was changed.")


class Deployment:
    def __init__(self, name: str) -> None:
        if not re.fullmatch(r"[a-z][a-z0-9]{1,20}", name):
            raise Refused("The name of a deployment is 2 to 21 small letters and digits.")
        self.name, self.folder = name, HOME / name
        # Never the name of the folder `docker`, which every other copy of the code has
        self.project = f"annotateanu-{name}"

    # ------------------------------------------------------------ what it knows

    def load(self) -> None:
        file = self.folder / "settings.env"
        if not file.exists():
            raise Refused(f"There is no deployment {self.name} in {HOME}. Make it with: tools/deployment.py {self.name} init")
        lines = (line.strip() for line in file.read_text().splitlines())
        given = dict(line.split("=", 1) for line in lines if line and not line.startswith("#"))
        self.settings = {
            **given,
            "ANU_PROJECT": self.project,
            "ANU_FOLDER": str(self.folder),
            "ANU_HUGGINGFACE_VOLUME": given.get("ANU_HUGGINGFACE_VOLUME") or f"{self.project}_huggingface",
        }
        self.is_protected = given.get("ANU_PROTECTED", "true").lower() != "false"
        self.services = given["ANU_SERVICES"].split()
        self.backups = Path(given.get("ANU_BACKUPS") or self.folder / "backups")
        network = self.folder / "network.json"
        if subnet := given.get("ANU_SUBNET"):
            network.write_text(json.dumps({"networks": {"anu-network": {"ipam": {"config": [{"subnet": subnet}]}}}}))
        else:
            network.unlink(missing_ok=True)
        state = self.folder / "state.json"
        self.state = json.loads(state.read_text()) if state.exists() else {"current": None, "previous": None}

    def remember(self, **changes) -> None:
        self.state |= changes
        new = self.folder / "state.json.new"
        new.write_text(json.dumps(self.state, indent=2) + "\n")
        new.replace(self.folder / "state.json")

    def release(self, version: str) -> Path:
        return self.folder / "releases" / version

    def compose(self, version: str, *command: str, **options) -> str:
        """With the files of that version, as a later one may have other services."""
        docker = self.release(version) / "docker"
        files = [docker / "docker-compose.yml", docker / "docker-compose.deployment.yml", self.folder / "network.json", self.folder / "compose.override.yml"]
        named = [part for file in files if file.exists() for part in ("-f", file)]
        # Nothing of the shell may get in between, such as a project name or a list of compose files
        clean = {key: value for key, value in os.environ.items() if not key.startswith(("ANU_", "COMPOSE_"))}
        environment = {**clean, **self.settings, "ANU_VERSION": version, "DOCKER_BUILDKIT": "1"}
        profiles = ("--profile", "prod", "--profile", "mcp")
        return run("docker", "compose", "-p", self.project, *named, *profiles, *command, env=environment, **options)

    # ------------------------------------------------------------ database

    def psql(self, statement: str, database: str = DATABASE) -> str:
        return run(
            "docker", "exec", "-i", f"{self.project}-postgres", "psql", "-U", USER, "-d", database, "-v", "ON_ERROR_STOP=1", "-qAt",
            input=statement.encode(),
        )  # fmt: skip

    def has_table(self, table: str) -> bool:
        return self.psql(f"SELECT to_regclass('public.{table}') IS NOT NULL") == "t"

    def revision(self) -> str | None:
        return (self.psql("SELECT version_num FROM alembic_version") or None) if self.has_table("alembic_version") else None

    def counts(self) -> dict[str, int]:
        return {table: int(self.psql(f"SELECT count(*) FROM {table}")) for table in COUNTED if self.has_table(table)}

    def start_database(self, version: str) -> None:
        self.compose(version, "up", "-d", "--no-build", "--no-deps", "postgres", "redis")
        for _ in range(60):
            try:
                # Over the network of the container: while it makes a new database, the server answers only on its socket
                run("docker", "exec", f"{self.project}-postgres", "pg_isready", "-q", "-h", "127.0.0.1", "-U", USER, "-d", DATABASE)
                return
            except Refused:
                time.sleep(1)
        raise Refused("The database did not start. Look at: docker logs " + f"{self.project}-postgres")

    def dump(self, kind: str) -> Path:
        self.backups.mkdir(parents=True, exist_ok=True, mode=0o700)
        file = self.backups / f"{self.name}-{kind}-{datetime.now():%Y%m%d-%H%M%S}.dump"
        dump_database(f"{self.project}-postgres", file)
        return file

    def replace_database(self, dump: Path) -> None:
        """A new database beside the old one, which only then takes its name. So a dump that cannot be read changes nothing, and no table of a newer version stays behind."""
        self.psql("DROP DATABASE IF EXISTS incoming", "postgres")
        self.psql(f"CREATE DATABASE incoming OWNER {USER}", "postgres")
        with dump.open("rb") as file:
            run("docker", "exec", "-i", f"{self.project}-postgres", "pg_restore", "-U", USER, "-d", "incoming", "--exit-on-error", "--no-owner", stdin=file)
        self.psql("DROP DATABASE IF EXISTS outgoing WITH (FORCE)", "postgres")
        self.psql(f"SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '{DATABASE}'", "postgres")
        self.psql(f"BEGIN; ALTER DATABASE {DATABASE} RENAME TO outgoing; ALTER DATABASE incoming RENAME TO {DATABASE}; COMMIT", "postgres")
        self.psql("DROP DATABASE outgoing WITH (FORCE)", "postgres")

    # ------------------------------------------------------------ steps of a deploy

    def find(self, wanted: str | None) -> tuple[str, str]:
        """The version and its commit. A protected deployment takes only what was released."""
        if self.is_protected:
            if not wanted or not re.fullmatch(r"\d+\.\d+\.\d+", wanted):
                raise Refused(f"{self.name} takes only releases, such as: version=1.2.3")
            git("fetch", "--quiet", "--tags", "origin")
            tag = f"refs/tags/v{wanted}"
            try:
                commit = git("rev-parse", "--verify", "--quiet", f"{tag}^{{commit}}")
                git("merge-base", "--is-ancestor", commit, "origin/main")
            except Refused:
                raise Refused(f"There is no release v{wanted} on main.") from None
            return wanted, commit
        commit = git("rev-parse", "--verify", f"{wanted or 'HEAD'}^{{commit}}")
        name = wanted or git("rev-parse", "--abbrev-ref", "HEAD")
        label = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:40] or "commit"
        if not wanted and (edited := git("stash", "create")):
            # A commit of what was edited, which changes neither the files nor the stash
            commit, label = edited, f"{label}-edited"
        if not wanted and (new := git("ls-files", "--others", "--exclude-standard")):
            say("Not in it, because git does not know these files yet: " + ", ".join(new.splitlines()[:5]))
        return f"{label}-{commit[:8]}", commit

    def prepare(self, version: str, commit: str) -> None:
        """The files and images of a version. What runs is not touched."""
        folder = self.release(version)
        if not folder.exists():
            new = folder.with_name(f".{version}.new")
            shutil.rmtree(new, ignore_errors=True)
            new.mkdir(parents=True)
            archive = subprocess.Popen(["git", "-C", str(REPOSITORY), "archive", commit], stdout=subprocess.PIPE)
            # -m: written now, not at the time of the commit. Docker takes a file with the same size and time for the same file, and commits of a rebase can have one time.
            run("tar", "-x", "-m", "-C", new, stdin=archive.stdout)
            if archive.wait():
                raise Refused(f"The files of {version} could not be read from git.")
            if not (new / "docker/docker-compose.deployment.yml").exists():
                raise Refused(f"{version} is older than deployments, so it cannot be one.")
            # Where docker-compose.yml looks for the settings of SAM3
            (new / "apps/api-inference/.env").symlink_to(self.folder / "sam3.env")
            new.rename(folder)
        say(f"Building the images of {version}")
        self.compose(version, "build", *(name for name in BUILT if name in self.services))

    def knows(self, version: str, revision: str) -> bool:
        try:
            self.alembic(version, "show", revision)
            return True
        except Refused:
            return False

    def alembic(self, version: str, *command: str) -> str:
        return self.compose(version, "run", "--rm", "--no-deps", "-T", "-w", "/app/src", "api-core", "uv", "run", "--no-sync", "alembic", *command)

    def stop_app(self, version: str) -> None:
        self.compose(version, "stop", *(name for name in APP if name in self.services))

    def start(self, version: str) -> None:
        self.compose(version, "up", "-d", "--no-build", "--no-deps", *self.services)

    def check(self, version: str) -> None:
        """That everything runs and answers, and that it is this version."""
        ask = "import sys, urllib.request as r; print(r.urlopen(sys.argv[1], timeout=5).read().decode())"
        questions = {
            "api-core": ("uv", "run", "--no-sync", "python", "-c", ask, "http://127.0.0.1:8001/health"),
            "backend": ("uv", "run", "--no-sync", "python", "-c", ask, "http://127.0.0.1:8000/api/v1/sam3/health"),
            "model-server": ("uv", "run", "--no-sync", "python", "-c", ask, "http://127.0.0.1:8002/health"),
            "mcp-server": ("python", "-c", ask, "http://127.0.0.1:18714/health"),
            # Through the web app to the API: 401 is the right answer to somebody who is not signed in
            "frontend-prod": ("sh", "-c", "wget -qO- http://127.0.0.1/health && wget -qO- http://127.0.0.1/api/v1/auth/me 2>&1 | grep -q 401"),
            "api-core-worker": ("uv", "run", "--no-sync", "celery", "-A", "app.tasks.main", "inspect", "ping", "--timeout", "5"),
        }
        waiting, last = {name: questions[name] for name in self.services if name in questions}, ""
        end = time.monotonic() + START_SECONDS
        while waiting:
            for service, question in list(waiting.items()):
                try:
                    answer = self.compose(version, "exec", "-T", service, *question)
                except Refused as error:
                    last = f"{service}: {error}"
                    continue
                if service == "api-core" and self.is_protected and f'"{version}"' not in answer:
                    raise Refused(f"The API answers with another version: {answer}")
                del waiting[service]
            if waiting and time.monotonic() > end:
                raise Refused(f"No answer from {', '.join(waiting)}. {last}")
            if waiting:
                time.sleep(2)

    def files_of(self, source: str) -> dict[str, list[str]]:
        """What to mount to read the files of another compose project. Asks its containers, as an override can keep them somewhere else than in the usual volumes."""
        found = {}
        for name, (service, path) in COPIED.items():
            labels = (f"com.docker.compose.project={source}", f"com.docker.compose.service={service}", "com.docker.compose.oneoff=False")
            containers = run("docker", "ps", "-aq", *(part for label in labels for part in ("--filter", f"label={label}"))).split()
            mounts = json.loads(run("docker", "inspect", containers[0], "--format", "{{json .Mounts}}")) if containers else []
            # Also what is mounted in a folder below it, the outer one first
            inside = sorted((mount for mount in mounts if f"{mount['Destination']}/".startswith(f"{path}/")), key=lambda mount: mount["Destination"])
            if inside and inside[0]["Destination"] == path:
                found[name] = [part for mount in inside for part in ("-v", f"{mount.get('Name') or mount['Source']}:/from{mount['Destination'][len(path) :]}:ro")]
            elif name == "models":
                say(f"{source} has no model server, so no uploaded models are copied")
            else:
                raise Refused(f"The files of {source} were not found: it needs a container of {service}, which may be stopped, with {path}.")
        return found

    def copy_database(self, source: str, keeps_sign_ins: bool) -> None:
        """The other database is only read, and can be in use."""
        say(f"Copying the database of {source}")
        labels = (f"label=com.docker.compose.project={source}", "label=com.docker.compose.service=postgres")
        container = run("docker", "ps", "-q", "--filter", labels[0], "--filter", labels[1])
        if len(container.split()) != 1:
            raise Refused(f"The database of {source} does not run, or there are several.")
        file = self.folder / "incoming.dump"
        try:
            dump_database(container, file)
            # Before the secrets are in: if this stops halfway, the next deploy still takes them out
            self.remember(holds_secrets=not keeps_sign_ins)
            self.replace_database(file)
        finally:
            file.unlink(missing_ok=True)

    def take_out_secrets(self, version: str) -> None:
        """After the update of the database, as the SQL is for the tables of this version, and before anything starts on it."""
        self.psql("BEGIN;\n" + (self.release(version) / "tools/deployment-clean-copy.sql").read_text() + "\nCOMMIT;")
        self.remember(holds_secrets=False)

    def copy_files(self, source: str, files: dict[str, list[str]]) -> None:
        """Last, as nothing brings the files back that were here. And after the database: an image that comes in between is then a file without a row, and not a row without a file."""
        say(f"Copying the files of {source}")
        run("docker", "exec", f"{self.project}-redis", "redis-cli", "FLUSHALL")
        script = "find /to -mindepth 1 -delete && cp -a /from/. /to/ && test $(find /from -type f | wc -l) -le $(find /to -type f | wc -l)"
        for name, mounts in files.items():
            run("docker", "run", "--rm", *mounts, "-v", f"{self.project}_{name}:/to", "redis:7-alpine", "sh", "-c", script)
        run("docker", "run", "--rm", "-v", f"{self.project}_thumbnails:/to", "redis:7-alpine", "find", "/to", "-mindepth", "1", "-delete")

    # ------------------------------------------------------------ commands

    def init(self) -> None:
        if (self.folder / "settings.env").exists():
            raise Refused(f"{self.folder} is there already.")
        self.folder.mkdir(parents=True, exist_ok=True, mode=0o700)
        keys = "".join(f"{key}={secrets.token_hex(32)}\n" for key in ("JWT_SECRET_KEY", "SECRET_KEY", "ENCRYPTION_KEY"))
        for name, text in {"api-core.env": keys, "sam3.env": "# SAM3 does not start without it, unless ANU_SAM3_MOCK is true\nHF_TOKEN=\n"}.items():
            if not (self.folder / name).exists():
                (self.folder / name).touch(mode=0o600)
                (self.folder / name).write_text(text)
        shutil.copyfile(REPOSITORY / "docker/deployment.env.example", self.folder / "settings.env")
        say(f"Made {self.folder}. Look through settings.env and sam3.env, then deploy.")

    def deploy(self, wanted: str | None, source: str | None, keeps_sign_ins: bool, only_prepare: bool, is_sure: bool) -> None:
        current = self.state["current"]
        if source == self.project:
            raise Refused("It cannot be copied from itself.")
        # One that never came up well holds only the copy of an earlier try
        if source and self.is_protected and self.state.get("has_run"):
            raise Refused(f"{self.name} is protected and has data of its own, so nothing is copied over it.")
        files = self.files_of(source) if source else {}
        version, commit = self.find(wanted)
        self.prepare(version, commit)
        if only_prepare:
            say(f"{version} is ready. Nothing that runs was changed.")
            return
        for volume in (*(f"{self.project}_{name}" for name in VOLUMES), self.settings["ANU_HUGGINGFACE_VOLUME"]):
            # Makes it only when it is missing
            run("docker", "volume", "create", volume)
        self.start_database((current or {}).get("version", version))
        before, counts = self.revision(), self.counts()
        if source:
            if counts.get("users"):
                confirm(f"This deletes everything in {self.name} and puts the data of {source} there.", is_sure)
        elif before and not self.knows(version, before):
            raise Refused(f"The database is from a version that {version} does not know ({before}). Go back with rollback, or copy the data again with --copy-from.")

        backup = None
        try:
            self.stop_app((current or {}).get("version", version))
            # Somebody can have worked until now
            counts = self.counts()
            if before:
                backup = self.dump(f"before-{version}")
                say(f"Backup: {backup}")
            self.start_database(version)
            if source:
                self.copy_database(source, keeps_sign_ins)
                counts = self.counts()
            say("Updating the database")
            self.alembic(version, "upgrade", "head")
            if (now := self.counts()) | counts != now:
                raise Refused(f"Rows are missing after the update. Before: {counts}. After: {now}.")
            if self.state.get("holds_secrets"):
                self.take_out_secrets(version)
            if source:
                self.copy_files(source, files)
        except (Exception, KeyboardInterrupt) as error:  # Also a full disk: whatever it is, the app must not stay stopped
            self.undo(current, backup)
            raise Refused(f"{error or 'Stopped.'}\n\n{version} was not deployed. " + (f"{current['version']} runs again." if current else "Nothing ran before, so nothing runs now.")) from None

        say(f"Starting {version}")
        entry = {"version": version, "commit": commit, "revision": self.revision(), "backup": backup and str(backup), "at": f"{datetime.now():%Y-%m-%d %H:%M:%S}"}
        is_same = current and current["version"] == version
        if is_same:
            # Going back needs the database from before this version, and not from before its second deploy
            entry |= {"backup": current["backup"], "at": current["at"]}
        self.remember(current=entry, previous=self.state["previous"] if is_same else current)
        try:
            self.start(version)
            self.check(version)
        except Refused as error:
            back = f"\n\nTo go back: tools/deployment.py {self.name} rollback" if self.state["previous"] else ""
            raise Refused(f"{error}\n\n{version} was started, but is not all right.{back}") from None
        self.remember(has_run=True)
        self.forget_old_versions()
        say(f"{self.name} runs {version}: {', '.join(f'{number} {table}' for table, number in counts.items()) or 'an empty database'}")

    def forget_old_versions(self) -> None:
        """Keeps the files and images of what runs and of the version before it."""
        kept = {entry["version"] for entry in (self.state["current"], self.state["previous"]) if entry}
        for folder in (self.folder / "releases").iterdir():
            if folder.name not in kept:
                shutil.rmtree(folder)
        for image in run("docker", "images", "--filter", f"reference={self.project}/*", "--format", "{{.Repository}}:{{.Tag}}").split():
            if image.partition(":")[2] not in kept:
                try:
                    run("docker", "rmi", image)
                except Refused as error:
                    say(str(error))

    def undo(self, current: dict | None, backup: Path | None) -> None:
        """Nobody has worked since the backup, as everything was stopped. The database goes back even when its revision is the same: a migration that fails can leave a part of its work behind."""
        if not current:
            return
        say("It failed: starting the version from before again")
        if backup:
            self.replace_database(backup)
            self.remember(holds_secrets=False)
        self.start(current["version"])

    def rollback(self, restores: bool, is_sure: bool) -> None:
        current, previous = self.state["current"], self.state["previous"]
        if not previous:
            raise Refused("There is no version before this one.")
        if restores and not current["backup"]:
            raise Refused(f"There is no backup from before {current['version']}.")
        what = f"This goes from {current['version']} back to {previous['version']}"
        if restores:
            confirm(f"{what} and puts the database of {current['at']} back. All work since then leaves the app; a backup of it is made first.", is_sure)
        elif current["revision"] != previous["revision"]:
            confirm(f"{what} and keeps the database, which {current['version']} changed. That works when it only added tables and columns; otherwise use --restore-database.", is_sure)
        else:
            confirm(f"{what}. The database stays.", is_sure)
        self.start_database(current["version"])
        saved, is_replaced = None, False
        try:
            self.stop_app(current["version"])
            saved = self.dump("before-rollback")
            say(f"Backup: {saved}")
            if restores:
                self.replace_database(Path(current["backup"]))
                is_replaced = True
            self.start(previous["version"])
        except (Exception, KeyboardInterrupt) as error:
            if is_replaced:
                self.replace_database(saved)
            self.start(current["version"])
            raise Refused(f"{error or 'Stopped.'}\n\nNothing was changed, and {current['version']} runs again.") from None
        self.remember(current={**previous, "revision": self.revision(), "backup": str(saved)}, previous=None)
        self.check(previous["version"])
        say(f"{self.name} runs {previous['version']}")

    def backup(self, with_files: bool, is_nightly: bool) -> None:
        kind = "nightly" if is_nightly else "backup"
        file = self.dump(kind)
        say(f"Database: {file}")
        if with_files:
            say(f"Files: {self.snapshot(kind)}")
        if is_nightly:
            oldest = time.time() - int(self.settings.get("ANU_KEEP_NIGHTLY_DAYS") or 14) * 86400
            for old in self.backups.glob(f"{self.name}-nightly-*.dump"):
                if old.stat().st_mtime < oldest:
                    old.unlink()

    def snapshot(self, kind: str) -> Path:
        """Every file in a folder of its own for each backup. What did not change is the same file as in the one before, so it takes no room again."""
        name = f"{self.name}-{kind}-{datetime.now():%Y%m%d-%H%M%S}-files"
        mounts = [part for volume in COPIED for part in ("-v", f"{self.project}_{volume}:/from/{volume}:ro")]
        keep = self.settings.get("ANU_KEEP_NIGHTLY_DAYS") or "14"
        run(
            "docker", "run", "--rm", "-i", *mounts, "-v", f"{self.backups}:/to", "--entrypoint", "python3",
            f"{self.project}/api-core:{self.state['current']['version']}", "-", name, self.name, keep,
            input=SNAPSHOT.encode(),
        )  # fmt: skip
        return self.backups / name

    def status(self) -> None:
        current, previous = self.state["current"], self.state["previous"]
        print(f"{self.name}: {self.settings['ANU_WEB_URL']}{'' if self.is_protected else ', not protected'}")
        if not current:
            print("Nothing was deployed yet.")
            return
        print(f"Version {current['version']} since {current['at']}" + (f", before that {previous['version']}" if previous else ""))
        print(self.compose(current["version"], "ps", "-a", "--format", "table {{.Service}}\t{{.Status}}"))
        try:
            print("Database " + (self.revision() or "empty") + ": " + ", ".join(f"{number} {table}" for table, number in self.counts().items()))
        except Refused:
            print("The database does not answer.")
        newest = max(self.backups.glob(f"{self.name}-*.dump"), key=lambda file: file.stat().st_mtime, default=None)
        print(f"Newest backup: {newest or 'none'}")

    def stop(self) -> None:
        self.compose(self.state["current"]["version"], "stop")
        say(f"{self.name} is stopped. Its data stays, and deploy starts it again.")


#: Runs in a container, because the files belong to its root user
SNAPSHOT = """
import os, shutil, sys, time
from pathlib import Path
name, deployment, keep = sys.argv[1:]
to, source = Path('/to'), Path('/from')
done = sorted((p for p in to.glob(f'{deployment}-*-files') if p.is_dir()), key=lambda p: p.stat().st_mtime)
before, new = done[-1] if done else None, to / f'.{name}.new'
for folder, _, files in os.walk(source):
    here = Path(folder).relative_to(source)
    (new / here).mkdir(parents=True, exist_ok=True)
    for file in files:
        path, old = Path(folder, file), before and before / here / file
        try:
            now = path.stat()
            same = old and old.exists() and (old.stat().st_size, old.stat().st_mtime_ns) == (now.st_size, now.st_mtime_ns)
            os.link(old, new / here / file) if same else shutil.copy2(path, new / here / file)
        except FileNotFoundError:
            pass  # Deleted while this runs
os.utime(new)
new.rename(to / name)
for old in to.glob(f'{deployment}-nightly-*-files'):
    if old.name != name and old.stat().st_mtime < time.time() - int(keep) * 86400:
        shutil.rmtree(old)
"""


def dump_database(container: str, file: Path) -> None:
    """Only a dump that can be read again gets its name."""
    new = file.with_name(f".{file.name}.new")
    try:
        with open(os.open(new, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as out:
            run("docker", "exec", container, "pg_dump", "-Fc", "-U", USER, "-d", DATABASE, stdout=out)
        with new.open("rb") as written:
            run("docker", "exec", "-i", container, "pg_restore", "--list", stdin=written)
        new.replace(file)
    finally:
        new.unlink(missing_ok=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="Runs the app as separate deployments. See docker/README.md.")
    parser.add_argument("name", help="of the deployment, such as production")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("init", help="make its folder with settings and new keys")
    deploy = commands.add_parser("deploy", help="build a version, back up, update the database and start it")
    deploy.add_argument("version", nargs="?", help="a release such as 1.2.3; without protection also a branch, or nothing for the code as it is here")
    deploy.add_argument("--copy-from", metavar="PROJECT", help="replace its data with that of another compose project, without its sign-ins and passwords")
    deploy.add_argument("--keep-sign-ins", action="store_true", help="with --copy-from: take sign-ins and stored passwords along, to move a deployment. Needs the same keys")
    deploy.add_argument("--only-prepare", action="store_true", help="build the images and change nothing that runs")
    rollback = commands.add_parser("rollback", help="start the version from before")
    rollback.add_argument("--restore-database", action="store_true", help="also put the database back as it was before the deploy")
    for command in (deploy, rollback):
        command.add_argument("--yes", action="store_true", help="do not ask")
    backup = commands.add_parser("backup", help="back up the database")
    backup.add_argument("--files", action="store_true", help="and the images")
    backup.add_argument("--nightly", action="store_true", help="and delete old backups of this kind")
    commands.add_parser("status", help="what runs, and the newest backup")
    commands.add_parser("stop", help="stop it; its data stays")
    given = parser.parse_args()

    deployment = Deployment(given.name)
    if given.command == "init":
        deployment.init()
        return
    deployment.load()
    if given.command == "status":
        deployment.status()
        return
    with (deployment.folder / ".lock").open("w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise Refused(f"Another command works on {deployment.name}.") from None
        if given.command == "deploy":
            deployment.deploy(given.version, given.copy_from, given.keep_sign_ins, given.only_prepare, given.yes)
            return
        if not deployment.state["current"]:
            raise Refused("Nothing was deployed yet.")
        if given.command == "rollback":
            deployment.rollback(given.restore_database, given.yes)
        elif given.command == "backup":
            deployment.backup(given.files, given.nightly)
        else:
            deployment.stop()


def stop_in_order(*_) -> None:
    raise KeyboardInterrupt


if __name__ == "__main__":
    # A lost connection must not leave the app stopped halfway through a deploy
    signal.signal(signal.SIGHUP, signal.SIG_IGN)
    signal.signal(signal.SIGTERM, stop_in_order)
    try:
        main()
    except Refused as refused:
        print(f"\n✗ {refused}", file=sys.stderr)
        sys.exit(1)
    except KeyboardInterrupt:
        sys.exit(130)
