---
name: reviewing-labels
description: Check finished labels in AnnotateANU for mistakes and record the verdicts. Use when somebody asks whether labels are good, wants a job reviewed or approved, or a quality check before training.
---

# Reviewing labels

This is about labels that exist. For suggestions that nobody has decided about, see `labelling-images`.

A verdict you give is the vote of the account you are signed in as. It counts as much as a person's, so judge only what you have looked at.

## 1. Let the numbers go first

`check_annotations` for the job. It finds doubles, crossing outlines, slivers and stray clicks from the shapes alone, and goes on with `next_cursor`. These are probable mistakes, not certain ones: see each with `view_image` and a `region` around it before you call it wrong.

It cannot see a wrong label or an object that nobody labelled. That is what the review is for.

## 2. Start the review

`list_reviews` first: continue one that is not finished instead of starting another. Otherwise `start_review`:

- `whole_images`: is everything on the image labelled, and well? The only way to notice missing objects, and the only one that shows boxes.
- `single_objects`: cut-outs of outlined objects, many at a time. Best for wrong labels, blind to missing objects.
- `votes_per_item`: 1 means that your verdict decides. If people should have a say, use 2 or more, and tell the user that they have to vote as well.

## 3. Judge

1. `view_review_items` shows a few items as one numbered picture. Take 6 to 9 at a time; more get too small to judge.
2. Agree on the rules before the first verdict. What is a loose outline here? Is a missed object in the background a mistake? Ask the user if nobody said, then keep to it from the first item to the last.
3. If you cannot tell, look closer with `view_image` and a `region`. If you still cannot tell, leave the item out and name it to the user. A guess looks the same as a judgement afterwards.
4. `judge_items` with `good`, `refine` (right, but to be corrected) or `bad` (unusable). Match `number` on the picture with `item` in the list. Give a `reason`, in the fixed words if one fits: Loose outline, Missing object, Wrong label, Extra object. In `single_objects` add `corrected_label` when you know the right one.
5. Go on until `left_for_you` is 0, or stop at a number that you agreed on and say so.

Everything good, ten pictures in a row? Slow down and look at the next ones larger. `undo_verdict` takes one back.

## 4. Report, then ask

`get_review` gives the spread, the reasons and what needs work. Tell the user how many of how many were judged, the share that is good, the most common reason with one or two examples, and what you left out.

What follows is for them to decide:

- `apply_review` writes the verdicts onto the images and corrects labels that have a `corrected_label`. It repairs nothing else.
- `change_job` with `return` and a `reason` that says what to correct, or `approve`. An approved job is closed.
- `change_annotation` or `delete_annotations` for single mistakes, if the user wants you to correct them.

Do not approve labels that you made yourself as if somebody had checked them. Say that they were yours.
