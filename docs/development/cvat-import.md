# Import from CVAT

Brings the projects of a CVAT 1.x server into AnnotateANU: projects, tasks, jobs, labels with their attributes, boxes, polygons and image tags. It was tried on CVAT 1.7 with 56 projects and 1.5 million shapes. CVAT 2.x is not supported.

There are two ways. Both only read from CVAT, and both store a project completely or not at all.

| | In the app | With the command |
| --- | --- | --- |
| Needs | An account in CVAT that sees the projects | CVAT's database, and its image folders below the file share |
| Pictures | Downloaded into the file share | Read where they are, without a copy |
| Good for | Some projects, or a server you have only an account on | A whole server with a lot of pictures |

## In the app

Only admins see it: **Projects → Import from CVAT**.

1. Sign in with an account of that CVAT server. An admin there sees all projects.
2. Choose projects. Those that came over before are marked and cannot be chosen again.
3. The check says what comes over, what stays behind and why, how much is downloaded, and who has a job but no account here. It stores nothing. It tries only a few pictures of each project, so more can be missing than it says.
4. Import. It works on the server, so you can close the page and find it again under "Earlier". When you stop it, what came over stays, and the next try downloads only the pictures that are not here.

What to know when you run it:

- api-core and its worker have to reach the address of CVAT over the network. In Docker that is the address as seen from the containers, so `localhost` is not it.
- The pictures go to `cvat-downloads/<server>/` in the file share, so the share must be writable for the worker and have the space. An import ends when less than 5 GB would be left. About 8 pictures a second were downloaded in our trial, so 100,000 take some hours.
- When CVAT's image folders are mounted at `cvat-share/` or `cvat-data/`, as for the command below, the files that are there are used, and only the others are downloaded. One file of each task is compared with CVAT first.
- The password is stored encrypted while the check or the import runs, and is deleted when it ends. The browser never stores it. With an address that starts with `http://` it goes over the network in the clear, as it does when you sign in to that CVAT itself.
- One import runs at a time, and the next waits. A worker that is restarted goes on with it.

The rest of this page, up to "What becomes what", is about the command.

## Before you start

1. **Back up both databases** with `pg_dump`.
2. **Create the accounts** of the people who have jobs in CVAT. A person is found by email or username. The jobs of the others come over without an assignee.
3. **Mount CVAT's two image folders below the file share, read-only.** Images are not copied, AnnotateANU reads them where they are. Read-only matters: anybody who is signed in may delete files of the share that no project uses. In `docker/docker-compose.override.yml`:

   ```yaml
   services:
     api-core: &cvat-images
       volumes:
         - /path/to/cvat/share:/data/share/cvat-share:ro
         - /path/to/cvat/data/data:/data/share/cvat-data:ro
     api-core-worker: *cvat-images
   ```

   The first is what CVAT has as `/home/django/share`, the second is the folder `data` inside of `/home/django/data`. `docker inspect cvat` shows where they are on the host. Merge this with the entries your override has already.
   CVAT's folders can be deeper than the 5 levels that the file browser opens. The imported images work all the same. To pick such files for new tasks too, set `SHARE_MAX_DEPTH` for api-core.
4. **Let api-core reach CVAT's database.** On the same machine, join its network: `docker network connect <CVAT's network> anu-api-core-dev`. From another machine, use an SSH tunnel.

## Check first

Without `--write` the command only reads and reports:

```bash
docker exec -e CVAT_DATABASE_URL=postgresql://root@cvat_db:5432/cvat anu-api-core-dev uv run python -m app.cli.import_cvat --report /tmp/cvat-check.json
```

It shows one line for each project, then the totals: what has no place here, which files are missing, and who has no account. The JSON report names every one of them with its number in CVAT.

## Import with the command

```bash
docker exec -e CVAT_DATABASE_URL=postgresql://root@cvat_db:5432/cvat anu-api-core-dev uv run python -m app.cli.import_cvat --owner you@example.com --write --report /tmp/cvat-import.json
```

- `--project 22` imports one project; repeat it for more. `0` stands for the tasks without a project. Start with a small one and look at it.
- A project with missing image files is refused, unless you add `--allow-missing-files`. Its labels then come over, and the images without a file stay empty.
- Running it again skips the projects that are here. Their slug starts with `cvat-<number>-`, and they were created at the same time as in CVAT, which tells them from a project of another server with the same number. To bring over newer work, delete the project in AnnotateANU and import it again. What was changed in AnnotateANU since is lost with it.

Before a project is saved, its rows are counted again and compared with what CVAT holds.

## What becomes what

| CVAT | AnnotateANU |
| --- | --- |
| Subset Train, Validation, Test | Split train, val, test |
| Job state annotation, validation, completed | In progress (or assigned, pending), review, completed. Not approved, because an approved job is closed for changes |
| Attribute select or radio, checkbox, number, text | Choice, yes/no, number, text |
| Attribute nobody has set | The default value, as CVAT shows and exports it |
| Occluded, group, z-order | Attributes `occluded`, `cvat_group`, `cvat_z_order`, only where they are set |
| Points outside of the image | Moved to its edge |
| Photo that lies on its side | Upright, with its labels turned along. CVAT 1.x ignores the orientation that phones write, browsers follow it |
| TIFF image | A PNG copy in `cvat-converted/`, because browsers do not show TIFF |

Polylines, points, cuboids, tracks through a video and attributes of image tags have no place here. They are left out and listed in the report, and so are shapes without an area. Reviews, comments and the history of changes are not read.
