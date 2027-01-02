/** What the overview of a project reads: the board of the user, and the figures its panels need that no other address has. */

import { queryOptions } from '@tanstack/react-query';
import apiClient from './api-client';

/** Work moves on in other tabs and by other people: cached data is shown, then checked again. */
const LIVE = 10_000;
const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const at = (projectId: number | string, path: string) => `/api/v1/projects/${projectId}/${path}`;

async function read<T>(url: string, params?: Record<string, unknown>): Promise<T> {
  const { data } = await apiClient.get<{ data: T }>(url, { params });
  return data.data;
}

export interface Person {
  id: string;
  name: string;
}

// ---------------------------------------------------------------- the board

/** A panel on a board. `span` is its width in twelfths of the sheet. */
export interface BoardPanel {
  id: string;
  span: number;
  /** Of a filter from Explore: which one. */
  filter_id?: string;
}

export interface Board {
  /** Null when neither the user nor a maintainer saved one: the app then shows what it has for the role. */
  panels: BoardPanel[] | null;
  /** The user changed it. Otherwise it follows the start of the role. */
  is_own: boolean;
}

export type SaveFor = 'me' | 'annotators' | 'maintainers' | 'viewers' | 'everybody';

export const boardKey = (projectId: number | string) => ['project', String(projectId), 'board'] as const;
export const boardQuery = (projectId: number | string) =>
  queryOptions({ queryKey: boardKey(projectId), queryFn: () => read<Board>(at(projectId, 'board')), staleTime: LIVE });

/** Saving for others takes a maintainer, leaves the boards that people changed themselves, and answers with the board of the user. */
export const saveBoard = async (projectId: number | string, panels: BoardPanel[], save_for: SaveFor) =>
  (await apiClient.put<{ data: Board }>(at(projectId, 'board'), { panels, save_for })).data.data;
/** Back to the start of the role. */
export const resetBoard = async (projectId: number | string) => (await apiClient.delete<{ data: Board }>(at(projectId, 'board'))).data.data;

export const noteKey = (projectId: number | string) => ['project', String(projectId), 'note'] as const;
export const noteQuery = (projectId: number | string) =>
  queryOptions({ queryKey: noteKey(projectId), queryFn: () => read<{ body: string }>(at(projectId, 'note')), staleTime: LIVE });
export const saveNote = async (projectId: number | string, body: string) =>
  (await apiClient.put<{ data: { body: string } }>(at(projectId, 'note'), { body })).data.data;

// ---------------------------------------------------------------- work

export interface OverviewJob {
  id: number;
  number: number;
  status: string;
  total_images: number;
  annotated_images: number;
  assignee: Person | null;
  rejection_reason: string | null;
  completed_at: string | null;
  updated_at: string;
  /** When somebody last saved annotations in it, and who. Null when nobody did since the history is kept. */
  worked_at: string | null;
  worked_by: Person | null;
}

export interface OverviewTask {
  id: number;
  name: string;
  total_images: number;
  annotated_images: number;
  jobs: OverviewJob[];
}

/** Without archived tasks and jobs, and for a member limited to some tasks or jobs only those. */
export const overviewJobsQuery = (projectId: number | string) =>
  queryOptions({ queryKey: ['project', String(projectId), 'overview', 'jobs'], queryFn: () => read<{ tasks: OverviewTask[] }>(at(projectId, 'overview/jobs')), staleTime: LIVE });

export interface PersonAtWork extends Person {
  role: string;
  is_me: boolean;
  /** Saved annotations within the last ten minutes. */
  is_now: boolean;
  last_at: string | null;
  last_job: { id: number; number: number; task_id: number; task_name: string } | null;
  /** Objects by day, the last one is today. */
  days: number[];
}

/** For maintainers only, others get 403. */
export const peopleQuery = (projectId: number | string, days = 14) =>
  queryOptions({
    queryKey: ['project', String(projectId), 'overview', 'people', days],
    queryFn: () => read<{ people: PersonAtWork[] }>(at(projectId, 'overview/people'), { days, time_zone: timeZone() }),
    staleTime: LIVE,
  });

export interface ObjectsByDay {
  /** Dates as YYYY-MM-DD in the time zone of the browser, the last one is today. */
  days: string[];
  mine: number[];
  /** Of everybody. Without numbers by person, so everybody may see it. */
  all: number[];
}
export const objectsByDayQuery = (projectId: number | string, days = 14) =>
  queryOptions({
    queryKey: ['project', String(projectId), 'overview', 'objects-by-day', days],
    queryFn: () => read<ObjectsByDay>(at(projectId, 'overview/objects-by-day'), { days, time_zone: timeZone() }),
    staleTime: LIVE,
  });

export interface Pace {
  total_images: number;
  annotated_images: number;
  /** `images` is how many were annotated in all at the end of that week, `by_people` how many of the week were not imported. The last week is this one and not over yet. */
  weeks: { start: string; images: number; by_people: number }[];
}
export const paceQuery = (projectId: number | string, weeks = 8) =>
  queryOptions({
    queryKey: ['project', String(projectId), 'overview', 'pace', weeks],
    queryFn: () => read<Pace>(at(projectId, 'overview/pace'), { weeks, time_zone: timeZone() }),
    staleTime: LIVE,
  });

export interface VersionsNow {
  /** Images that are approved now, compared with the newest version. Without a version all of them are new. */
  since: { new: number; changed: number; same: number; gone: number };
  /** Number of the newest version. */
  newest: number | null;
  /** Objects that seem drawn twice on the approved images. Null as long as nobody looked. */
  drawn_twice: number | null;
}
export const versionsNowQuery = (projectId: number | string) =>
  queryOptions({ queryKey: ['project', String(projectId), 'overview', 'versions'], queryFn: () => read<VersionsNow>(at(projectId, 'overview/versions')), staleTime: LIVE });

// ---------------------------------------------------------------- objects

export interface OverviewObjects {
  labels: {
    id: string;
    name: string;
    color: string;
    objects: number;
    /** Side of a square as large as the object, in pixels: a tenth are smaller, half are smaller, a tenth are larger. Null without objects of a known size. */
    size: { low: number; middle: number; high: number } | null;
  }[];
  /** Objects by where they came from. */
  by_source: { people: number; model: number; imported: number };
  /** How many annotated images have from `from` up to and including `to` objects. `to` is null for the last one. */
  per_image: { from: number; to: number | null; images: number }[];
  /** Images that have both labels, most first. */
  pairs: { labels: [string, string]; images: number }[];
}
export const overviewObjectsQuery = (projectId: number | string) =>
  queryOptions({ queryKey: ['project', String(projectId), 'overview', 'objects'], queryFn: () => read<OverviewObjects>(at(projectId, 'overview/objects')), staleTime: 60_000 });

// ---------------------------------------------------------------- what needs a look

export type LookKind = 'twice' | 'large' | 'speck' | 'unsure' | 'empty' | 'bad_image';

export interface LookShape {
  /** Left, top, width and height as parts of the image (0-1). */
  box: [number, number, number, number];
  label_id: string | null;
  label_name: string | null;
  color: string | null;
}

export interface LookSample {
  /** Of the image in its job. */
  image_id: string;
  shared_image_id: string | null;
  width: number | null;
  height: number | null;
  job: { id: number; number: number; task_id: number; task_name: string };
  /** Two for `twice`, one for the others about objects, none about an image. */
  shapes: LookShape[];
  /** `twice`: how much they overlap (0-1). `large` and `speck`: times the usual size of the label. `unsure`: how sure the model was (0-1). */
  value: number | null;
  /** `bad_image`: blurred, dark, bright or duplicate. */
  detail: string | null;
}

export interface Look {
  /** `never`: nobody looked yet and it has been asked for. `running`: what is here is from before. */
  state: 'never' | 'running' | 'ready' | 'failed';
  looked_at: string | null;
  kinds: { kind: LookKind; objects: number; images: number; samples: LookSample[] }[];
}

/** An annotator gets what is in their own jobs, a maintainer everything. It asks for a new look by itself when the annotations changed. */
export const lookQuery = (projectId: number | string) =>
  queryOptions({
    queryKey: ['project', String(projectId), 'overview', 'look'],
    queryFn: () => read<Look>(at(projectId, 'overview/look')),
    staleTime: LIVE,
    refetchInterval: ({ state }) => (state.data && ['never', 'running'].includes(state.data.state) ? 3000 : false),
  });

/** All images of one kind, to open them in Explore or to make a temporary set of them. `approved` leaves only those that the next version would take. */
export const readLookImages = (projectId: number | string, kind: LookKind, approved = false) =>
  read<{ job_image_ids: string[]; shared_image_ids: string[]; matches: Record<string, string[]> }>(at(projectId, `overview/look/${kind}`), approved ? { approved } : undefined);
