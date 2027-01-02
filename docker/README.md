# Docker setups

| File | Start with | State |
| --- | --- | --- |
| `docker-compose.yml`, profile `dev` | `make docker-up` | The supported way to run AnnotateANU |
| `docker-compose.yml`, profile `prod` | `make docker-up-prod` | Same services, with the web app built and served by nginx on port 3000 |
| `docker-compose.yml`, profile `mcp` | `make docker-up-mcp` | Adds the MCP server for AI agents to the running services |
| `docker-compose.yml` without `backend` and `model-server` | `make docker-up-lite` | For work that needs no model: leaves the GPU alone. `make backend-run-mock` next to it answers with invented SAM3 results |
| `docker-compose.deployment.yml` | `make production-deploy`, `make dev-deploy` | For a server that people work on: released versions with data of their own, next to a copy for trying things. See [Deployments](#deployments) |
| `docker-compose.test.yml` | `make test-db-up` | A Postgres in memory for the tests, on 127.0.0.1:18715. Not part of the app |
| `docker-compose.solo.yml` | `make docker-up-solo` | Early sketch: SAM3 and the web app only, no api-core, so sign-in and projects do not work |
| `docker-compose.team.yml` | `make docker-up-team` | Unfinished plan with Traefik and MinIO. It does not start: it builds a `workers` folder that does not exist |

## Main stack

| Service | Port on the host | Notes |
| --- | --- | --- |
| `frontend` | 18712 | Vite dev server |
| `frontend-prod` | 3000 | nginx with the built app; profile `prod` only. The one to use from far away, see below |
| `api-core` | 18711 | API reference at `/docs` |
| `backend` | 18710 | SAM3; API reference at `/docs` |
| `mcp-server` | 18714, only from this machine | For AI agents; profile `mcp` only. Every request needs the token of its user |
| `api-core-worker` | none | Exports, image-quality jobs and auto-label runs |
| `model-server` | none, on purpose | Runs uploaded `.pt` files, which can execute code. Only api-core may reach it, and only admins may upload or delete files |
| `postgres` | 5432, only from this machine | Its password is in the compose file and so public. From another machine, use an SSH tunnel |
| `redis` | none | |

The services run from built images, so a code change needs `make docker-rebuild-service service=<name>`. For hot reload, copy the override example below and keep its source mounts.

## Deployments

`make docker-up` runs the code of the folder it is called in, and every copy of the code on the machine means the same containers and the same data. That is right for developing, but not where people work: a command in another folder, or a half-finished migration, reaches their data. `tools/deployment.py` runs the app as separate deployments instead. Each has its own version, database, files, keys, ports and network, and the images are built from git, so editing files changes nothing that runs.

| Command | What it does |
| --- | --- |
| `make production-deploy version=1.2.3` | Builds the release while the old one runs, stops the app, backs up the database, updates it, starts the release and checks that every service answers. When the update fails, the database goes back and the old version starts again |
| `make production-rollback` | Starts the version from before. The database stays, with the work since then |
| `make production-backup` | The database and the images. Images that did not change take no extra room |
| `make production-status` | What runs, how much is in it, and the newest backup |
| `make dev-deploy` | Puts the code as it is in this folder, also what is not committed, on the deployment `dev` |
| `make dev-refresh` | The same, and replaces its data with a copy of production |

`tools/deployment.py --help` lists the rest. `<name> deploy --only-prepare` builds everything beforehand. `<name> rollback --restore-database` also puts the database back as it was before the deploy, for a migration that the old version cannot work with; what people did since then is only in the backup that it makes first.

### Make one

```bash
tools/deployment.py production init
```

This makes `~/annotateanu-deployments/production`, outside of the repository; `ANU_DEPLOYMENTS` names another place. Look through these files in it, then deploy:

- **`settings.env`:** the address, ports, label, services and where backups go. Each setting is explained there. Two deployments on one machine need different ports, and so does a stack of `make docker-up` next to them.
- **`sam3.env`:** `HF_TOKEN`. The first start downloads the model, some 3 GB, which can take longer than the deploy waits. `ANU_HUGGINGFACE_VOLUME` in `settings.env` takes the cache of another stack instead, such as `docker_huggingface_cache`.
- **`api-core.env`:** new keys, made by `init`. Keep a copy somewhere safe: without `SECRET_KEY` the stored S3 credentials cannot be read. Other settings of api-core can go here too.
- **`compose.override.yml`:** only if you need it, for what is special about the machine, such as the GPU to use.

For a deployment to try things in, set `ANU_PROTECTED=false`, `ANU_LABEL=DEV` and perhaps `ANU_SAM3_MOCK=true` in its `settings.env`. The label is shown with the version in the menu and in the browser tab, and a line across the top of every page. A protected deployment takes only tags on `main`, and no copy of other data once it runs.

**A copy of data holds people.** `--copy-from` leaves out sign-ins, access tokens and the stored passwords of storage, models and CVAT, and stops work that was under way, so the copy cannot act for anybody. Names, email addresses, images and annotations are in it, and people sign in with the password they know.

### Move a running stack into one

1. `init` the deployment. Put the keys of the running stack in `api-core.env`, or stored credentials cannot be read and everybody has to sign in again. Choose free ports for the database, the API and SAM3, as the old stack still has its own.
2. `tools/deployment.py production deploy 1.2.3 --only-prepare` builds it. Nothing changes yet. It has to be a release that has these deployments, so 0.14.0 or later.
3. Stop everything of the old stack except `postgres`, so that no work is lost after the copy.
4. `tools/deployment.py production deploy 1.2.3 --copy-from docker --keep-sign-ins`. `docker` is the project name of a stack from `make docker-up`. The old stack is only read.

Models that people uploaded are the exception: the old stack has them in `apps/model-server/models`. Copy them with `docker cp apps/model-server/models/. annotateanu-production-model-server:/code/models/`.

The old stack and its volumes stay as they are, so starting it again is the way back, without the work since the move. Delete it only when you are sure.

### Backups every night

One line for `crontab -e`, with the path of your copy of the code:

```
30 2 * * * /path/to/annotate-anu/tools/deployment.py production backup --files --nightly
```

Set `ANU_BACKUPS` to a folder on another disk. Nightly backups older than `ANU_KEEP_NIGHTLY_DAYS` are deleted, those before a deploy stay. A `.dump` is read with `pg_restore`.

## Images

| Image | Built from | Size |
| --- | --- | --- |
| `backend`, `model-server` | `apps/gpu.Dockerfile`, one target each | 7.0 GB and 6.9 GB, of which 6.5 GB are the same layers, stored once |
| `api-core`, also used by the worker | `apps/api-core/Dockerfile` | 0.76 GB |
| `frontend` | `apps/web/Dockerfile`, target `development` | 0.69 GB |
| `mcp-server` | `apps/mcp-server/Dockerfile` | 0.25 GB |
| `frontend-prod` | `apps/web/Dockerfile`, target `production` | 34 MB |

- **PyTorch and CUDA have a layer of their own.** It is installed from `apps/pylock.gpu.toml` and built again only when that file, the pinned base image or the version of uv changes. Every other update writes about 0.5 GB.
- **Both GPU apps must lock the same torch and CUDA packages.** To move it, change `torch` and `torchvision` in the `pyproject.toml` of both, run `uv lock` in both, then `make gpu-lock`. `make check-fast` fails when the three differ, also in what torch brings along, such as `cuda-bindings` or `sympy`. After a `uv lock --upgrade` in one app, run it in the other too, then `make gpu-lock`. The images still work then, but each has a second copy. Prove a new torch on the GPU host first.
- **Left out on purpose** (`exclude-dependencies` in the two `pyproject.toml`): Triton, 640 MB that only `torch.compile` on a GPU uses, and the desktop build of OpenCV, for the headless one.
- **The base of the GPU images is pinned by digest**, so a new Python image does not replace 6 GB by surprise. It gets no security updates by itself either: `apps/gpu.Dockerfile` says how to move it.
- **Old images** stay on the disk after a rebuild. `make docker-clean` removes those of AnnotateANU that no container uses, and nothing of other projects. It knows them by a label, which images built before this version do not have.

## Local overrides (`docker-compose.override.yml`)

Everything committed to git points at `localhost`. Anything specific to one machine — a LAN or VPN address, remapped host ports, GPU device ids — goes in a gitignored override instead, so a real host address never lands in a commit:

```bash
cp docker/docker-compose.override.example.yml docker/docker-compose.override.yml
# edit it, then:
make docker-up
```

`make docker-up` picks the override up automatically when it exists, and works fine when it does not — a fresh clone needs no override at all.

One gotcha if you run compose by hand: it only auto-loads `docker-compose.override.yml` when **no** `-f` flag is given. Pass `-f` and you must name both files:

```bash
docker compose -f docker/docker-compose.yml -f docker/docker-compose.override.yml up -d
```

Serving the UI of `frontend` from anything other than `localhost` means two things have to name that same host, or the browser blocks the requests:

1. the `VITE_*` URLs for the `frontend` service — Vite reads `VITE_`-prefixed process env and it takes precedence over `apps/web/.env`
2. `CORS_ORIGINS` on `api-core`

`frontend-prod` needs neither: its `VITE_*` build args are empty, so the page calls the address it came from, and nginx passes the calls on. An override that still names addresses there works, but doubles the wait for every call.

### From far away, such as over a VPN

Open `frontend-prod` (`make docker-up-prod`, port 3000) instead of `frontend`. The development server sends every source file by itself, some hundred for a page, and asks the browser to check each of them again on every load, which takes many seconds when a round trip takes a quarter of one. `apps/web/tests/slow-link-bench.mjs` measures the difference on a disposable stack.

Container-to-container URLs are not among them. `SAM3_API_URL=http://backend:8000` and `VITE_MODEL_SERVER_INTERNAL_URL=http://model-server:8002` resolve on the compose network and keep their internal ports.

## Environment variables

`CLAUDE.md` in the repository root lists the variables of each `.env` file, and every app has an `.env.example`. `HF_TOKEN` in `apps/api-inference/.env` is required, because the SAM3 model is gated.

`MAX_REQUEST_SIZE_MB` in `apps/api-core/.env` is optional and 512 by default: the most a signed-in user can send in one request. Without sign-in it is always 1 MB.

## Your own keys

`apps/api-core/.env` is committed, so its keys are public placeholders. With them, anybody who reaches the server can make a token and be signed in as any user. Your own keys go in `apps/api-core/.env.local`, which Git ignores. Make it once:

```bash
test -e apps/api-core/.env.local || for key in JWT_SECRET_KEY SECRET_KEY ENCRYPTION_KEY; do echo "$key=$(openssl rand -hex 32)"; done > apps/api-core/.env.local
```

Compose reads that file only when `docker/docker-compose.override.yml` names it. If you have no override yet, this is enough:

```yaml
services:
  api-core:
    env_file:
      - ../apps/api-core/.env.local
  api-core-worker:
    env_file:
      - ../apps/api-core/.env.local
```

Then run `make docker-up`. Everybody has to sign in again. Keep `SECRET_KEY` afterwards: it encrypts the stored S3 credentials, and with another one they have to be entered again.

## GPU

SAM3 and the model server reserve an NVIDIA GPU. The host needs a recent NVIDIA driver and the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html). The images bring their own CUDA libraries, so no CUDA installation is needed.

To run on the CPU, set `SAM3_DEVICE=cpu` and remove the `deploy` block of the service in an override. It works, but each prompt is very slow.

## Troubleshooting

- **A service does not start:** `make docker-logs service=<name>`.
- **The GPU is not found:** `docker run --rm --gpus all ubuntu nvidia-smi` must list it.
- **A port is taken:** change the host side in an override file. Note that Compose adds override ports to the existing list, so for a different port edit the entry in `docker-compose.yml` or free the port. CLAUDE.md lists the other settings that must follow a port change.
