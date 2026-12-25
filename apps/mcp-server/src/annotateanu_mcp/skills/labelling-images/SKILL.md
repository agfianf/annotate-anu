---
name: labelling-images
description: Label the images of an AnnotateANU job with AI and have a person decide. Use when somebody wants objects found, outlined, counted or pre-labelled.
---

# Labelling images

The result is a set of suggestions and a line that the user agreed to. Nothing you find is a label before that.

## 1. Know what is wanted

1. `get_job` shows the labels, how many images have none, and `next_actions`. No job yet: see the skill `preparing-a-dataset`, or `create_task`.
2. Look at three or four different images with `view_images` (filter by `job_id`). Take a dark, a crowded and an ordinary one, not the first three in a row.
3. Say what each label should cover, and ask about what is really open: does a van count as Car? Are cut-off objects labelled? Are far and tiny ones? Such questions are cheap now and expensive after the job.

## 2. Find the prompts

`find_objects` on one or two of those images, with `save` left false. It only looks.

- SAM3 wants a short English noun, whatever language the label has: `{"car": "Mobil"}`. Other languages find little or nothing.
- One prompt is one kind of thing. Not a sentence, not a list in one string.
- Prompts do not know about each other. `car` and `truck` both take a van, each with high confidence. Try labels that are alike together on one image, and look for objects with two outlines.
- Colour and shape help (`white car`, `round cell`) when the plain word takes too much. A more general word helps when it takes too little.
- Nothing works in words: give `examples`, boxes around two or three such things on that image. This is for one image at a time. A registered model that knows the class may do better for a whole job: `list_models`, then `run_model`.
- Look at the picture, not only at `found`. One outline around everything, or parts of an object instead of the object, are the common failures.

Use the lowest `threshold` that still finds no nonsense, often 0.3 to 0.4. Weak suggestions can be cut off later in one step; what was not found cannot be brought back that way.

## 3. Run it on the job

`auto_label_job` with the same prompts and threshold. It answers after some images: call it again with the same arguments and `cursor` set to `next_cursor` until that is null. Mention `failed` images and `images_without_objects` to the user.

It leaves out images that have labels already. `only_unannotated: false` includes them; objects that are labelled are not suggested twice.

For many jobs at once, a maintainer has `start_auto_label_run`: the server works through the images of a project by itself, also while nobody is connected. Do a `dry_run` first, tell the user how many images it is, and try the prompts on some of its `samples`. All projects share one line of runs, so a large one keeps others waiting. `get_auto_label_run` tells how far it is and which jobs to look at then. If the prompts turn out wrong, `change_auto_label_run` stops it, and `remove_open` clears what nobody has decided about.

A better prompt later adds to what is there and does not replace it. Reject the old suggestions first if they were wrong, but know that a rejected shape is not suggested again on that image.

## 4. Find the line

1. `get_suggestions` counts per label and confidence.
2. `view_suggestions` with a `min_percent` shows the nearest above and below it. Move the line until those above are right and those below are wrong.
3. Do this for each label by itself (`labels: ["Car"]`). A line that is right for one is often wrong for another.

High confidence does not mean the right label. If those far above the line are wrong, the prompt is at fault, and no line repairs that.

## 5. Let the user decide

Tell them per label: the line, how many it accepts on how many images, and what you saw go wrong. Then one of these:

- Many, and the line is clear: `decide_suggestions` with `action: "accept"`, `labels` and `min_percent`. It asks the user. Keep `undo_id`; `reopen_suggestions` takes it back.
- Few, or every one matters: `open_review`, where the user goes through them one by one.
- No line separates right from wrong: `decide_suggestions` with `suggestion_ids`, the ids from `view_image` or `view_suggestions`, and the `image_ids` they are on.

`min_percent` always means from there UP, also when rejecting. To clear the rest, accept first, then reject with the same `labels` and without `min_percent`. Ask before you do: the user may want to go through those by hand.

If a call is refused with a question and a code, put that question to the user in the chat. Give the code as `confirm` only after they said yes to exactly that: when the numbers change, so does the code.

## 6. What is left

SAM3 misses things. Look at some finished images with `view_image` and add what is missing: `outline_object` for an exact outline from a point or a box, `suggest_annotations` for what you see yourself. Check your shapes on the picture that comes back. Then `get_job` again, and `change_job` with `complete` if the user wants to hand it in.
