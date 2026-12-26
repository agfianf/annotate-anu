---
name: preparing-a-dataset
description: Take images from files to a dataset for training in AnnotateANU, with splits, labels, checks and an export. Use when somebody has images to bring in, or wants to export or train.
---

# Preparing a dataset

Files, project, tasks with a split, labels, checks, export. Begin where the user is: `list_projects` and `describe_dataset` show what is done already.

## 1. Files

Images have to be on the server's file share. `browse_files` shows it. `upload_images` copies from this machine, if you have that tool and the user has allowed the folder; otherwise a person puts them there in the web app.

## 2. Project and labels

`get_project` for one that exists, else `create_project` with its labels. Agree on the labels before anything is labelled: few, not overlapping, each with a rule for doubtful cases. `delete_label` takes every annotation with it.

## 3. Tasks, one for each split

An image gets its split from the task it is in, so decide now. Later a person can give a whole task another split in the web app, but not single images, and only an admin can delete a task.

1. Agree on the shares, for example 80 train, 10 val, 10 test.
2. Keep pictures that belong together in one split: frames of one video, one place, one day, one patient. Neighbours in train and val make the scores look better than the model is. If you cannot tell from the names, ask.
3. `create_task` once for each split, with `split` and its own `paths`, first with `dry_run: true` to see the numbers. No image goes into two of them.
4. Look at `unreadable` in the answer: these files were left out.

## 4. Labels

See the skill `labelling-images`. Label val and test with the most care, and have a person look at them: they measure everything else.

## 5. Checks

Before the export, in this order:

1. `find_problems` lists what would hurt training, most serious first. Each finding has a `filter` that `view_images` takes as it is: look at some of them before you believe it. Read `not_checked` too: unknown is not fine.
2. If quality was never computed, `start_quality_check`, then `get_quality_progress`. Only then can blurred, dark and duplicate images be found.
3. `check_annotations` for each job, for shapes that are drawn wrong.
4. For labels that matter, a review: the skill `reviewing-labels`.

Go through the findings with the user. Images without objects may be on purpose, as examples of nothing.

## 6. Export

1. `preview_export` with the format. Boxes for detection, outlines for segmentation; `yolo_boxes` and `yolo_outlines`, or `coco_boxes` and `coco_outlines` for most other tools.
2. Read `warnings` to the user. The ones that ruin a training run without an error: no val split, suggestions that nobody accepted, boxes missing from an export of outlines, and YOLO without pictures (`include_images: true`).
3. Compare `labels` and `splits` with what `describe_dataset` said. A number that dropped has a reason; find it first.
4. `create_export` with a `name` that says what is in it, then `get_export` until it is completed. Hand over the link, or save it with `download_export` if you have that tool.

Tell the user in the end: images and annotations per split and label, what you left out and why, and what is still doubtful.
