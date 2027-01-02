/** What the panels about the work in a project say and how they are divided, without anything of the screen. */

import { plural } from './format.ts';
import type { HistoryEntry } from './history-client';
import { daysWaited, nextStep, WEEK } from './my-work.ts';
import type { OverviewJob, OverviewTask, Pace, PersonAtWork, VersionsNow } from './overview-client';
import { isFinished, isReturned, statusLabel } from './status.ts';

/** A job with the task it is in. */
export interface JobInTask {
  job: OverviewJob;
  task: { id: number; name: string };
}

export const jobsOf = (tasks: readonly OverviewTask[]): JobInTask[] => tasks.flatMap(({ id, name, jobs }) => jobs.map((job) => ({ job, task: { id, name } })));

/** People find a job by its id: it is the number in the list of jobs, on the annotation page and in messages. */
export const jobTitle = (id: number, taskName?: string | null) => (taskName ? `Job ${id}, ${taskName}` : `Job ${id}`);

const count = (number: number) => number.toLocaleString();

// ---------------------------------------------------------------- jobs

/** In progress, but with nothing left to annotate. */
const FULL = 'full';

/** What the square of a job shows: its status, or that it came back, or that it only has to be sent. */
export function markOf(job: Pick<OverviewJob, 'status' | 'rejection_reason' | 'total_images' | 'annotated_images'>): string {
  if (isReturned(job)) return 'rejected';
  return job.status === 'in_progress' && job.total_images > 0 && job.annotated_images >= job.total_images ? FULL : job.status;
}

export const markLabel = (mark: string) => (mark === FULL ? 'All annotated, not sent' : statusLabel(mark));

const MARKS = ['approved', 'curate', 'review', 'completed', FULL, 'in_progress', 'rejected', 'assigned', 'pending'];

/** The marks there are, for the legend: from done to not begun. */
export function marksIn(jobs: readonly OverviewJob[]): string[] {
  const found = new Set(jobs.map(markOf));
  return [...MARKS.filter((mark) => found.delete(mark)), ...found];
}

/** What a square says under the pointer, below the name of its job. */
export const jobDetail = (job: OverviewJob) => [markLabel(markOf(job)), `${count(job.annotated_images)} of ${plural(job.total_images, 'image')}`, job.assignee?.name].filter(Boolean).join(', ');

export function jobsFinding(tasks: readonly OverviewTask[]): string {
  const jobs = tasks.flatMap((task) => task.jobs);
  const total = jobs.length;
  const ready = jobs.filter(({ status }) => isFinished(status)).length;
  const unsent = jobs.filter((job) => markOf(job) === FULL).length;
  const toSend = unsent === 1 ? 'has to be sent' : 'have to be sent';
  if (total === 0) return 'There are no jobs yet';
  if (total === 1) return ready ? 'The only job is done' : unsent ? 'The only job just has to be sent' : 'The only job is not done yet';
  if (ready === total) return `All ${count(total)} jobs are done`;
  if (ready === 0) return `None of the ${count(total)} jobs is done${unsent ? `, but ${count(unsent)} only ${toSend}` : ''}`;
  return `${count(ready)} of ${count(total)} jobs ${ready === 1 ? 'is' : 'are'} done${unsent ? `, and ${count(unsent)} more only ${toSend}` : ''}`;
}

/** Those with work left come first, so that a long list does not begin with what is over. */
export function unfinishedFirst(tasks: readonly OverviewTask[]): OverviewTask[] {
  const isOver = ({ jobs }: OverviewTask) => jobs.every(({ status }) => isFinished(status));
  return [...tasks.filter((task) => !isOver(task)), ...tasks.filter(isOver)];
}

/** Side of a square and the room between two, in pixels. */
export const squareSize = (jobs: number): [size: number, gap: number] => (jobs <= 30 ? [16, 4] : jobs <= 100 ? [12, 3] : [10, 2]);

// ---------------------------------------------------------------- the latest jobs

/** Those somebody annotated last. Work from before the history was kept has no time, so it comes after. */
export function latestJobs(tasks: readonly OverviewTask[], most: number): JobInTask[] {
  const at = (moment: string | null) => (moment ? Date.parse(moment) : 0);
  return jobsOf(tasks)
    .filter(({ job }) => job.worked_at || job.annotated_images > 0 || !['pending', 'assigned'].includes(job.status))
    .sort((a, b) => at(b.job.worked_at) - at(a.job.worked_at) || at(b.job.updated_at) - at(a.job.updated_at))
    .slice(0, most);
}

/** `ago` puts a moment in words. */
export function latestDetail(job: OverviewJob, ago: (moment: string) => string): string {
  const when = job.worked_at ? [job.worked_by?.name, ago(job.worked_at)] : [`Changed ${ago(job.updated_at)}`];
  return [...when, isReturned(job) ? `returned: “${job.rejection_reason}”` : `${count(job.annotated_images)} of ${plural(job.total_images, 'image')}`].filter(Boolean).join(', ');
}

// ---------------------------------------------------------------- the jobs of the user

const OPEN = ['in_progress', 'assigned', 'pending', 'rejected'];
const urgency = (job: OverviewJob) => (isReturned(job) ? -1 : OPEN.indexOf(job.status));

/** What is with the user: returned work first, then what was begun, the last one first, then the rest. */
export const myJobs = (tasks: readonly OverviewTask[], userId: string | undefined): JobInTask[] =>
  jobsOf(tasks)
    .filter(({ job }) => !!userId && job.assignee?.id === userId && OPEN.includes(job.status))
    .sort((a, b) => urgency(a.job) - urgency(b.job) || (a.job.status === 'in_progress' ? Date.parse(b.job.updated_at) - Date.parse(a.job.updated_at) : 0));

export const myStep = (job: OverviewJob) => (markOf(job) === FULL ? 'Send to review' : nextStep(job));

export function myDetail(job: OverviewJob): string {
  const left = job.total_images - job.annotated_images;
  if (isReturned(job)) return `“${job.rejection_reason}”`;
  if (job.total_images === 0) return 'No images yet';
  return left > 0 ? `${plural(left, 'image')} left` : 'Everything is annotated';
}

export const mineFinding = (jobs: number) => (jobs === 0 ? 'No open job is with you' : `${plural(jobs, 'job')} ${jobs === 1 ? 'is' : 'are'} with you`);

// ---------------------------------------------------------------- waiting for review

export interface WaitingToReview extends JobInTask {
  /** Days of the calendar since it was completed. */
  days: number;
}

/** What was completed and not decided yet, the oldest first. */
export const jobsToReview = (tasks: readonly OverviewTask[], now: Date): WaitingToReview[] => {
  const since = ({ completed_at, updated_at }: OverviewJob) => completed_at ?? updated_at;
  return jobsOf(tasks)
    .filter(({ job }) => ['completed', 'review'].includes(job.status))
    .sort((a, b) => Date.parse(since(a.job)) - Date.parse(since(b.job)))
    .map((one) => ({ ...one, days: daysWaited({ updated_at: since(one.job) }, now) }));
};

/** In three steps that leave no day out. */
export const waitSteps = (jobs: readonly WaitingToReview[]): { name: string; jobs: WaitingToReview[] }[] => [
  { name: 'Today', jobs: jobs.filter(({ days }) => days === 0) },
  { name: `1 to ${WEEK} days`, jobs: jobs.filter(({ days }) => days > 0 && days <= WEEK) },
  { name: 'Over a week', jobs: jobs.filter(({ days }) => days > WEEK) },
];

export function waitFinding(jobs: readonly WaitingToReview[]): string {
  if (jobs.length === 0) return 'No job waits for review';
  const { days } = jobs[0];
  const waits = jobs.length === 1 ? '1 job waits for review' : `${count(jobs.length)} jobs wait for review`;
  if (days === 0) return `${waits}, ${jobs.length === 1 ? 'since' : 'all since'} today`;
  return `${waits}, ${jobs.length === 1 ? '' : 'the oldest '}for ${plural(days, 'day')}`;
}

// ---------------------------------------------------------------- people

const moment = (at: string | null) => (at ? Date.parse(at) : 0);

/** The last of these days with an object, or -1. It is known for objects that were drawn before the history began too. */
export const lastDayOf = ({ days }: PersonAtWork): number => days.reduce((last, count, day) => (count > 0 ? day : last), -1);

/** Who works now first, then who worked last. */
export const peopleInOrder = (people: readonly PersonAtWork[]): PersonAtWork[] =>
  [...people].sort((a, b) => Number(b.is_now) - Number(a.is_now) || moment(b.last_at) - moment(a.last_at) || lastDayOf(b) - lastDayOf(a) || a.name.localeCompare(b.name));

export function peopleFinding(people: readonly PersonAtWork[]): string {
  const now = people.filter(({ is_now }) => is_now).sort((a, b) => Number(b.is_me) - Number(a.is_me));
  const names = now.map(({ name, is_me }) => (is_me ? 'You' : name));
  if (names.length === 0) return 'Nobody is working right now';
  if (names.length === 1) return `${names[0]} ${now[0].is_me ? 'are' : 'is'} working now`;
  const last = names.length > 3 ? `${count(names.length - 2)} others` : names[names.length - 1];
  return `${names.slice(0, names.length > 3 ? 2 : -1).join(', ')} and ${last} are working now`;
}

const sumOf = (numbers: readonly number[]) => numbers.reduce((sum, number) => sum + number, 0);
export const lastWeek = (days: readonly number[]) => sumOf(days.slice(-7));

/** What the bars of some days say. */
export function daysFinding(days: readonly number[], isMine: boolean): string {
  if (sumOf(days) === 0) return `${isMine ? 'You have not drawn an object' : 'Nobody has drawn an object'} in the last ${days.length} days`;
  const objects = lastWeek(days);
  return `${isMine ? 'You' : 'The team'} drew ${objects === 0 ? 'nothing' : plural(objects, 'object')} in the last 7 days`;
}

// ---------------------------------------------------------------- pace

/** So many full weeks say how fast it goes. */
const PACE_WEEKS = 4;
const DAY = 86_400_000;

export interface PaceOutlook {
  finding: string;
  detail?: string;
  /** When all images are annotated if it goes on like this, and how many weeks from now that is. Null when nobody can say. */
  end: { date: Date; weeks: number } | null;
}

/** With the year only when it is another one and not near: nobody takes 31 December for one to come. */
export const dayAndMonth = (date: Date, now: Date, month: 'long' | 'short' = 'long') =>
  date.toLocaleDateString(undefined, { day: 'numeric', month, ...(date.getFullYear() !== now.getFullYear() && Math.abs(date.getTime() - now.getTime()) > 180 * DAY && { year: 'numeric' }) });

/** Imports come in at once and say nothing about the days to come, so only what people annotated counts. */
export function paceOutlook({ total_images: total, annotated_images: annotated, weeks }: Pace, now: Date): PaceOutlook {
  const left = total - annotated;
  if (total === 0) return { finding: 'There are no images yet', end: null };
  if (left <= 0) return { finding: total === 1 ? 'The only image is annotated' : `All ${count(total)} images are annotated`, end: null };
  const finding = `${count(annotated)} of ${plural(total, 'image')} ${annotated === 1 ? 'is' : 'are'} annotated`;
  // The last one is not over yet
  const full = weeks.slice(0, -1).slice(-PACE_WEEKS);
  const made = sumOf(full.map(({ by_people }) => by_people));
  const isKnown = full.length === PACE_WEEKS && full[0].images > 0;
  if (isKnown && made === 0 && !weeks[weeks.length - 1].by_people) return { finding, detail: `Nobody has annotated an image in the last ${PACE_WEEKS} weeks.`, end: null };
  // One good week is not a pace
  if (!isKnown || full.filter(({ by_people }) => by_people > 0).length < 2) return { finding, end: null };
  const perWeek = made / PACE_WEEKS;
  const weeksLeft = left / perWeek;
  const pace = `${perWeek < 1 ? 'fewer than 1' : count(Math.round(perWeek))} a week over the last ${PACE_WEEKS} full weeks`;
  if (weeksLeft * 7 > 365) return { finding, detail: `People annotated ${pace}.`, end: null };
  const date = new Date(now.getTime() + weeksLeft * 7 * DAY);
  return { finding: `At this pace, all images are annotated around ${dayAndMonth(date, now)}`, detail: `${plural(left, 'image')} left, ${pace}.`, end: { date, weeks: weeksLeft } };
}

// ---------------------------------------------------------------- versions

/** How the approved images differ from the newest version, or how many could go into the first one. */
export function versionsFinding({ since, newest }: Pick<VersionsNow, 'since' | 'newest'>): string {
  const images = (number: number) => `${count(number)} approved ${number === 1 ? 'image' : 'images'}`;
  if (newest === null) return since.new === 0 ? 'No image is approved yet' : `${images(since.new)} could go into the first version`;
  const differ = since.new + since.changed;
  const are = differ === 1 ? 'is' : 'are';
  if (differ > 0) return `${images(differ)} ${since.changed === 0 ? `${are} new` : since.new === 0 ? `${differ === 1 ? 'has' : 'have'} changed` : `${are} new or changed`} since version ${newest}`;
  if (since.gone > 0) return `${plural(since.gone, 'image')} of version ${newest} ${since.gone === 1 ? 'is' : 'are'} not approved any more`;
  return `Nothing has changed since version ${newest}`;
}

/** The numbers below its bar. One that is in the finding already is left out. */
export function versionsLegend({ new: added, changed, same, gone }: VersionsNow['since']): { name: string; number: number }[] {
  const has = { new: added > 0 && changed > 0, changed: added > 0 && changed > 0, same: same > 0, gone: gone > 0 && added + changed > 0 };
  return (['new', 'changed', 'same', 'gone'] as const).filter((name) => has[name]).map((name) => ({ name, number: { new: added, changed, same, gone }[name] }));
}

// ---------------------------------------------------------------- history

export interface Sentence {
  actor: string;
  /** Between the actor and the thing. */
  before: string;
  /** The name of what it is about, which can be a link. */
  thing: string | null;
  /** Begins with its own space or comma. */
  after: string;
}

type Entity = HistoryEntry['entity'];

const NOUNS: Record<Entity, { the: string; one: string }> = {
  task: { the: 'the task', one: 'a task' },
  // A job and a version are named by what they are
  job: { the: '', one: 'a job' },
  version: { the: '', one: 'a version' },
  member: { the: '', one: 'a member' },
  label: { the: 'the label', one: 'a label' },
  images: { the: 'images', one: 'images' },
  set: { the: 'the temporary set', one: 'a temporary set' },
  project: { the: 'the project', one: 'the project' },
  export: { the: 'the export', one: 'an export' },
  import: { the: 'the import', one: 'an import' },
};

const MADE: Partial<Record<Entity, string>> = { set: 'made', version: 'created', project: 'created', export: 'made', import: 'started' };
const ROLES: Record<string, string> = { owner: 'an owner', maintainer: 'a maintainer', annotator: 'an annotator', viewer: 'a viewer' };
const roleOf = (role: string) => ROLES[role] ?? role;

const words = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');

/** "drew 48 objects and changed 12". Only the first number says of what. */
function workDone({ created, changed, deleted }: NonNullable<HistoryEntry['work']>): string {
  const parts = ([['drew', created], ['changed', changed], ['deleted', deleted]] as const)
    .filter(([, number]) => number > 0)
    .map(([verb, number], index) => `${verb} ${index === 0 ? plural(number, 'object') : count(number)}`);
  return parts.length < 2 ? (parts[0] ?? 'annotated') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

function nameOf({ entity, name, job }: HistoryEntry): string | null {
  if (entity === 'project') return null;
  if (job && (entity === 'job' || entity === 'images')) return `job ${job.id}${name ? `, ${name}` : ''}`;
  if (entity === 'version' && name) return /^\d+$/.test(name) ? `version ${name}` : name.replace(/^Version /, 'version ');
  return name;
}

/** One entry as a sentence in simple English. */
export function sentenceOf(entry: HistoryEntry): Sentence {
  const { entity, action, detail, work } = entry;
  const actor = entry.actor?.name || 'Somebody';
  const thing = nameOf(entry);
  const { from, to } = detail;
  const reason = detail.reason?.trim();
  const images = detail.count == null ? null : plural(detail.count, 'image');
  /** Several jobs of a task in one go. */
  const jobs = entity === 'job' && !entry.job ? (detail.count ?? detail.jobs ?? null) : entity === 'task' && ['assigned', 'unassigned'].includes(action) ? (detail.jobs ?? detail.count ?? null) : null;
  // Then the name is that of the task
  const some = jobs !== null ? plural(jobs, 'job') : entity === 'job' && !entry.job ? 'a job' : null;
  const noun = some ?? (thing ? NOUNS[entity].the : NOUNS[entity].one);
  /** `link` stands between jobs and their task. */
  const say = (verb: string, after = '', link = 'of'): Sentence => ({ actor, before: words(verb, noun, some && thing && link), thing, after });

  if (action === 'annotated') return { actor, before: words(work ? workDone(work) : 'annotated', thing && 'in'), thing, after: '' };

  if (entity === 'images' || (entity === 'set' && ['added', 'removed'].includes(action))) {
    const verb = { created: 'added', added: 'added', deleted: 'removed', removed: 'removed' }[action];
    const place = entity === 'set' ? noun : entry.job ? '' : thing && entry.task_id !== null ? 'the task' : 'the project';
    const isNamed = entity === 'set' || !!entry.job || place === 'the task';
    return { actor, before: words(verb ?? action.replaceAll('_', ' '), images ?? 'images', { added: 'to', removed: 'from' }[verb ?? ''] ?? 'in', place), thing: isNamed ? thing : null, after: '' };
  }

  // Several at once, which have no name together
  if (entity === 'set' && !thing && detail.count != null && detail.count > 1 && action !== 'created') return { actor, before: words(action.replaceAll('_', ' '), plural(detail.count, 'temporary set')), thing: null, after: '' };

  if (entity === 'member') {
    if (action === 'added' || action === 'created') return say('added', to ? ` as ${roleOf(to)}` : ' to the project');
    if (action === 'removed' || action === 'deleted') return say('removed', ' from the project');
    if (action === 'changed' && to) return say('made', ` ${roleOf(to)}`);
  }

  switch (action) {
    case 'created':
    case 'added': {
      const size = entity === 'task' && detail.jobs != null ? words(plural(detail.jobs, 'job'), images && `with ${images}`) : some === null ? images : null;
      return say(MADE[entity] ?? 'added', size ? `, ${size}` : '', 'to');
    }
    case 'renamed':
      return to ? { actor, before: words('renamed', NOUNS[entity].the, from, 'to'), thing: to, after: '' } : say('renamed');
    case 'assigned':
      // Somebody who takes a job for themselves
      if (to && to === entry.actor?.name) return say('took');
      return to ? say('gave', ` to ${to}`) : say('assigned');
    case 'unassigned':
      return from ? say('took', ` from ${from}`) : say('unassigned');
    case 'sent':
      return say('sent', ' to review');
    case 'returned':
      return say('returned', reason ? `: “${reason}”` : '');
    case 'completed':
      return entity === 'export' || entity === 'import' ? say('finished', images ? `, ${images}` : '') : say('finished');
    case 'failed':
      return say('started', ', but it failed');
    default:
      return say(action.replaceAll('_', ' '));
  }
}

export const sentenceText = ({ actor, before, thing, after }: Sentence) => `${words(actor, before, thing)}${after}`;

export type HistoryPlace =
  | { to: 'job'; id: number }
  | { to: 'task'; id: number }
  | { to: 'tab'; search: { tab: 'configuration'; part: 'labels' | 'members' } | { tab: 'versions'; list?: 'exports' } };

/** Where the name in a sentence leads, as long as it is there. A set has its own address, which the history does not know. */
export function placeOf({ entity, exists, job, task_id }: HistoryEntry): HistoryPlace | null {
  if (!exists) return null;
  if (job) return { to: 'job', id: job.id };
  if (['task', 'job', 'images', 'import'].includes(entity)) return task_id === null ? null : { to: 'task', id: task_id };
  if (entity === 'label') return { to: 'tab', search: { tab: 'configuration', part: 'labels' } };
  if (entity === 'member') return { to: 'tab', search: { tab: 'configuration', part: 'members' } };
  if (entity === 'version') return { to: 'tab', search: { tab: 'versions' } };
  if (entity === 'export') return { to: 'tab', search: { tab: 'versions', list: 'exports' } };
  return null;
}

/** Entries of one day of the calendar, as they come. */
export function byDayOf(entries: readonly HistoryEntry[], now: Date): { title: string; entries: HistoryEntry[] }[] {
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const days: { title: string; entries: HistoryEntry[] }[] = [];
  for (const entry of entries) {
    const date = new Date(entry.at);
    const day = date.toDateString();
    const title = day === now.toDateString() ? 'Today' : day === yesterday.toDateString() ? 'Yesterday' : dayAndMonth(date, now);
    if (days[days.length - 1]?.title === title) days[days.length - 1].entries.push(entry);
    else days.push({ title, entries: [entry] });
  }
  return days;
}
