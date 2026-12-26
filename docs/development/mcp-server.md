# MCP server: AI agents in AnnotateANU

`apps/mcp-server` lets an AI agent such as Claude work in AnnotateANU: find images, look at them, have SAM3 find objects, suggest labels, check quality, freeze dataset versions and make exports. It speaks the [Model Context Protocol](https://modelcontextprotocol.io) in its 2026-07-28 revision and still answers clients that speak an older one.

An agent works as you, with your role in every project. What it or a model finds goes in as a **suggestion**, drawn in dashes, and counts as a label only once somebody accepts it.

## Set it up

You need [uv](https://docs.astral.sh/uv/) and a running AnnotateANU (`make docker-up`).

1. Sign in once. This keeps a refresh token in `~/.config/annotateanu-mcp/credentials.json`, readable by you only, so no password stands in a client's settings. It lasts seven days, or until you change your password, then you sign in again. To sign in less often, use an access token instead, as described below.

   ```bash
   make mcp-login
   ```

2. Add the server to your client.

   Claude Code:

   ```bash
   claude mcp add --transport stdio --scope user annotateanu -- uv --directory /absolute/path/to/annotate-anu/apps/mcp-server run annotateanu-mcp
   ```

   Claude Desktop, under Settings, Developer, Edit Config, and most other clients:

   ```json
   {
     "mcpServers": {
       "annotateanu": {
         "command": "uv",
         "args": ["--directory", "/absolute/path/to/annotate-anu/apps/mcp-server", "run", "annotateanu-mcp"]
       }
     }
   }
   ```

3. Ask for something: "Which of my AnnotateANU projects still need labels?", "Look through job 12 and suggest boxes for every car", "What would hurt a model trained on project 3?"

### With an access token instead

Create a token on your Profile page in the web app, under "Access tokens". It lasts up to a year, and you can withdraw it there at any time. Give it to the server as `ANNOTATEANU_ACCESS_TOKEN`, and leave out `make mcp-login`:

```bash
claude mcp add --env ANNOTATEANU_ACCESS_TOKEN=anu_pat_… --transport stdio --scope user annotateanu -- uv --directory /absolute/path/to/annotate-anu/apps/mcp-server run annotateanu-mcp
```

The client keeps the token in its settings in plain text, so make one for each client and withdraw it when you stop using that client. If an agent should only look, make the token read-only: AnnotateANU then refuses every change to its data, whatever the agent tries. Set `ANNOTATEANU_READ_ONLY=true` too, so that the agent does not see tools that would be refused.

If AnnotateANU runs on another machine, set `ANNOTATEANU_CORE_URL`, `ANNOTATEANU_SAM3_URL` and `ANNOTATEANU_WEB_URL` for the login as well as in the client's settings.

## What it can do

<!-- tools:start -->

**Projects and labels** (`projects`)

| Tool | What it does | Changes something |
| --- | --- | --- |
| `get_status` | Who you are signed in as, and which services answer. |  |
| `list_projects` | The projects you can open, last changed first, with their labels and progress. |  |
| `get_project` | A project with its labels and how often each is used, its members, and your role in it. |  |
| `create_project` | Start a project, with labels if you have them. | yes |
| `save_labels` | Add labels to a project. | yes |
| `delete_label` | Delete a label together with every annotation that uses it. | asks |

**Finding and looking at images** (`images`)

| Tool | What it does | Changes something |
| --- | --- | --- |
| `search_images` | Find images of a project by label, tag, name, quality or progress, with what is on each. |  |
| `view_image` | Look at one image with its labels and suggestions drawn and numbered, and a list of what the numbers are. |  |
| `view_images` | Look over many images at once: numbered small pictures with their labels drawn in the color of the label, and which image each number is. |  |
| `list_tags` | The tags images of a project can have, most used first. |  |
| `save_tags` | Add tags that images of the project can then get with tag_images. | yes |
| `tag_images` | Put tags on images, or take them off. | asks |

**Suggestions** (`suggestions`)

| Tool | What it does | Changes something |
| --- | --- | --- |
| `find_objects` | Have SAM3 find every object of some kinds on one image, by words or by examples, and look at the result. | yes |
| `outline_object` | Have SAM3 draw the exact outline of the one object at some points or in a rough box. | yes |
| `suggest_annotations` | Store what you yourself see on an image as suggestions, for a person to decide about. | yes |
| `auto_label_job` | Have SAM3 look for objects on the images of a job and store them as suggestions. | yes |
| `list_models` | SAM3 and the registered models: what each can do, which tool runs it, and whether it is healthy. |  |
| `run_model` | Run a registered model on images of a job and store what it finds as suggestions. | yes |
| `get_suggestions` | How many suggestions of a job wait for a decision, per confidence, label, model and image. |  |
| `view_suggestions` | See the suggestions just above and just below a confidence, up close. |  |
| `decide_suggestions` | Accept or reject all open suggestions of a job that meet every condition given; without any, all of them. | asks |
| `reopen_suggestions` | Undo a decide_suggestions: its suggestions wait for a decision again. | asks |

**Many images on the server** (`auto_label`)

| Tool | What it does | Changes something |
| --- | --- | --- |
| `start_auto_label_run` | Send SAM3 or a registered model over many images of a project. | yes |
| `list_auto_label_runs` | The auto-label runs of a project: those at work or in line, and earlier ones. |  |
| `get_auto_label_run` | How far an auto-label run is, what people decided about its suggestions so far, and which jobs have open ones. |  |
| `change_auto_label_run` | Stop an auto-label run or let it go on. | asks |

**Reviewing in the chat** (`review_app`)

| Tool | What it does | Changes something |
| --- | --- | --- |
| `open_review` | Let the user decide about the open suggestions of a job, one by one, on a page in the chat. |  |

**Labels on images** (`annotations`)

| Tool | What it does | Changes something |
| --- | --- | --- |
| `add_annotations` | Write labels directly: they count at once, without anybody accepting them. | yes |
| `change_annotation` | Give one annotation another label, box or outline. | asks |
| `delete_annotations` | Delete boxes, outlines or labels of the whole image from one image. | asks |
| `check_annotations` | Find labels that are probably mistakes from their shapes alone, without a model: objects labelled twice or with two labels, broken or crossing outlines, slivers and stray clicks. |  |

**Tasks and jobs** (`work`)

| Tool | What it does | Changes something |
| --- | --- | --- |
| `list_tasks` | The tasks of a project, newest first, with their progress, split, people and jobs per status. |  |
| `create_task` | Put images from the file share to work: they join the project's pool and are divided into jobs. | yes |
| `list_jobs` | What there is to do in a task, in a project, or for you: jobs with their progress and who has them, most urgent first. |  |
| `get_job` | A job with its progress, labels, open suggestions, the first images without labels, and what you may do with it next. |  |
| `list_job_images` | The images of a job in order, with the ids to look at and label them. |  |
| `change_job` | Move a job on. | asks |

**Files** (`files`)

| Tool | What it does | Changes something |
| --- | --- | --- |
| `browse_files` | Folders and images on the server's file share, from which create_task takes images. |  |
| `upload_images` | Copy pictures from this machine to the file share, so that create_task can use them. stdio only. | yes |

**Quality reviews** (`review`)

| Tool | What it does | Changes something |
| --- | --- | --- |
| `list_reviews` | The quality reviews of a project with their progress, newest first. |  |
| `start_review` | Start a quality review of finished labels. | yes |
| `view_review_items` | The next items of a quality review that this account has not judged, as one numbered picture: images with their labels drawn, or cut-outs of single objects with their outline. |  |
| `judge_items` | Give verdicts on items of a quality review you have looked at with view_review_items. | asks |
| `undo_verdict` | Take back the verdict this account gave on an item of a quality review, so that it can be judged again. | yes |
| `get_review` | How far a quality review is, how the verdicts are spread, how much reviewers agree, and which items need work and why. |  |
| `apply_review` | Write the verdicts of a quality review onto its images or objects, change labels that reviewers corrected, and move its job on if you say where to. | asks |

**Dataset health** (`insights`)

| Tool | What it does | Changes something |
| --- | --- | --- |
| `describe_dataset` | The numbers of a dataset in one call: how much is labelled, how often each label occurs, image sizes, splits and picture quality. |  |
| `find_problems` | What would hurt a model trained on this project, most serious first, with the numbers, a filter that finds the images, and what helps. |  |
| `compare_labels` | How large the objects of each label are and where in the image they sit, such as always small and at the bottom. |  |
| `start_quality_check` | Measure sharpness, light, contrast and near-duplicates of every image that was not measured yet. | yes |
| `get_quality_progress` | How far start_quality_check is, and once it is done how many images are blurred, dark or doubled. |  |

**Dataset versions** (`versions`)

| Tool | What it does | Changes something |
| --- | --- | --- |
| `list_dataset_versions` | The dataset versions of a project, newest first: frozen images and labels that never change again. |  |
| `get_dataset_version` | What is in a dataset version, or how far it is while it is being made, and where a person can download it. |  |
| `preview_dataset_version` | What a dataset version would hold if it was made now, what it would leave out and why, and how it differs from the newest one. |  |
| `create_dataset_version` | Freeze the images and labels of a project as they are now, so that it stays clear what a model was trained on. | yes |
| `compare_dataset_versions` | How one dataset version differs from another: images that are new, changed or gone, annotations per label, and what changed on single images. |  |
| `download_dataset_version` | Save a dataset version as a ZIP file in the user's download folder. stdio only. | yes |

**Exports** (`exports`)

| Tool | What it does | Changes something |
| --- | --- | --- |
| `preview_export` | What an export would hold, and what is wrong with it, without making one. |  |
| `create_export` | Make a file with the labels of a project, for training or to hand over. | yes |
| `get_export` | Whether an export is done, what is in it, and where a person can download it. |  |
| `list_exports` | The exports made so far, newest first. |  |
| `download_export` | Save a finished export as a ZIP file in the user's download folder. stdio only. | yes |

<!-- tools:end -->

A dataset version cannot be changed once it is made. Deleting one, changing its note and sending one to a storage bucket are left to people, in the web app.

Tools marked "asks" ask you before they change anything. Some only ask when it matters: `change_annotation` when a person drew the shape, `judge_items` when it would replace an earlier verdict. If what you were asked about changes while the question is open, nothing is done and you are asked again. A client that cannot show a question gets a refusal with the question and a short code instead: the agent asks you in the chat and gives the code back, which only fits that question.

Besides tools there are skills and prompts for whole workflows, and a page to accept or reject suggestions inside the chat, for clients that show [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview). In the others the same tool answers with a picture and a list.

## Settings

All are environment variables.

| Variable | Default | Meaning |
| --- | --- | --- |
| `ANNOTATEANU_CORE_URL` | `http://localhost:18711` | api-core |
| `ANNOTATEANU_SAM3_URL` | `http://localhost:18710` | The SAM3 service |
| `ANNOTATEANU_WEB_URL` | `http://localhost:18712` | The web app, for links |
| `ANNOTATEANU_READ_ONLY` | `false` | Leave out every tool that can change something. That includes looking for objects with SAM3, because it can save what it finds |
| `ANNOTATEANU_TOOLSETS` | all | Only these groups of tools, separated by commas |
| `ANNOTATEANU_EMAIL`, `ANNOTATEANU_PASSWORD` | none | Sign in without `mcp-login`, for example in CI. They win over a saved sign-in. stdio only |
| `ANNOTATEANU_ACCESS_TOKEN` | none | An access token from your Profile page. It wins over every other sign-in. stdio only |
| `ANNOTATEANU_CREDENTIALS_FILE` | `~/.config/annotateanu-mcp/credentials.json` | Where the sign-in is kept |
| `ANNOTATEANU_UPLOAD_ROOTS` | none | Folders on your machine that images may be uploaded from, separated by commas. Uploading is off without one. stdio only |
| `ANNOTATEANU_DOWNLOAD_DIR` | none | Folder that exports and dataset versions are saved in. stdio only |
| `ANNOTATEANU_MAX_IMAGE_SIDE` | `1280` | Longest side of a picture for the agent, in pixels. Smaller costs fewer tokens |
| `ANNOTATEANU_REQUEST_TIMEOUT`, `ANNOTATEANU_INFERENCE_TIMEOUT` | `60`, `180` | Seconds |
| `ANNOTATEANU_HTTP_HOST`, `ANNOTATEANU_HTTP_PORT` | `127.0.0.1`, `18714` | HTTP only |
| `ANNOTATEANU_ALLOWED_HOSTS` | localhost | More host names to answer to, such as `mcp.example.com`. HTTP only |
| `ANNOTATEANU_ALLOWED_ORIGINS` | localhost | More browser origins. HTTP only |
| `ANNOTATEANU_STATE_KEY` | made at start | At least 32 bytes, the same on every instance. Needed when more than one instance answers. HTTP only |

## Over HTTP

`make docker-up-mcp` starts the server next to the other services, at `http://localhost:18714/mcp`. It has no account of its own: every request has to bring an AnnotateANU access token as `Authorization: Bearer <token>`, and api-core decides what that person may do. A request without one gets a 401.

Create the token on your Profile page in the web app. In Claude Code:

```bash
claude mcp add --transport http --scope user annotateanu http://localhost:18714/mcp --header "Authorization: Bearer anu_pat_…"
```

What to know before you use it:

- **Everybody brings a token of their own.** Whoever has a token acts as its owner, so do not share one.
- **A session of an older client belongs to its token.** With another token, such a client has to connect anew.
- **The token of a normal sign-in works too, but only for 30 minutes.** That suits a program that signs in and renews it by itself.
- **It listens on this machine only.** To open it to a network, put a proxy with TLS in front and name the host in `ANNOTATEANU_ALLOWED_HOSTS`.

## What keeps it safe

- It never holds more rights than the person signed in. There are no tools for managing users, uploading `.pt` files, adding storage connections or deleting projects.
- Decisions stay with you: accepting suggestions in bulk, approving a job and deleting are asked for each time. The question names how many and of what, not every single one, so a suggestion that is swapped for another of the same kind while you decide goes unnoticed.
- It fetches no address that an agent names. Files are only read from the folders you allow.
- What is written in names, descriptions and pictures comes from other people. The server tells the agent to treat it as data, but no instruction to a model is a guarantee: use `ANNOTATEANU_READ_ONLY=true` for projects whose content you do not trust.

## Working on it

```bash
make mcp-install
make mcp-test
make mcp-lint
bunx @modelcontextprotocol/inspector uv --directory apps/mcp-server run annotateanu-mcp
```

A new tool goes in a module in `src/annotateanu_mcp/tools/`, declared with `@toolset.tool(title, kind)`. `kind` is `read`, `write` or `destructive`, and a destructive tool asks the user through a resolver that calls `ask_user`. `toolkit.py` has the parts that all of them share. Tests talk to the server through the client of the SDK, in both revisions of the protocol, with a stand-in for the API.
