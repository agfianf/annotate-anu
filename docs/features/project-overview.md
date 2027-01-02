# Overview of a project

A project opens on its overview: a greeting with the one thing to do, and a board of panels that everybody arranges for themselves.

## The board

- Each role starts with other panels: maintainers with the jobs, reviews and who is working, annotators with their own jobs, viewers with the progress. The usual panels are in `apps/web/src/components/overview/usual-boards.ts`.
- *Edit* adds, moves, widens and removes panels. Nothing is stored before *Save*. A board that somebody saved is theirs, and nobody else changes it.
- Maintainers can save a board as the start of a role. It reaches everybody of that role who has no board of their own.
- A panel is one entry in `components/overview/panels/` with an id, a title, a width and a body. Its code is loaded when it is on a board. The server stores only ids, widths and the filter of a panel, and a board with an id that the app no longer has still opens.

## Who sees what

| | Maintainer | Annotator | Viewer |
| --- | --- | --- | --- |
| How much somebody else annotated | yes | no | no |
| *Who is working*, *Waiting for review* | yes | no | no |
| *Needs a look* | the whole project | their own jobs | the whole project, without the button to fix |
| Saving a start for others, deleting a saved filter | yes | no | no |

A note can be read by its writer only, not even by an admin. Members who are limited to some tasks or jobs see the jobs and the history of those. Panels that count the whole project say that they cannot show it.

## Needs a look

The worker goes over a project when somebody opens the overview and annotations or images changed since the last look. The rules are in `apps/api-core/src/app/repositories/project_look.py`.

| Kind | When |
| --- | --- |
| Drawn twice | two shapes of one label on an image that cover almost the same |
| Far too large, specks | many times larger or smaller than usual for the label and the kind of shape, measured as a share of the image |
| Unsure model | a model was less than 40% sure, and nobody confirmed it |
| Nothing drawn | an image that was finished without an object |
| Bad image | what the quality check found: dark, bright, blurred, or the same as another |

These are guesses. Nothing is changed or deleted by them. Relabelling in a quality review and simplifying outlines do not start a new look by themselves; the next change of an annotation does.

## History

Entries are written in the transaction of the change they are about (`app/services/history.py`), and a project keeps about 5,000. Work on annotations is added up in `annotation_work` by person, job and quarter of an hour. It begins when the migration has run: nothing from before is filled in, except exports.
