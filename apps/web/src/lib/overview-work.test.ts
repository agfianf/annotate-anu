import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { HistoryEntry } from './history-client'
import {
  byDayOf, daysFinding, jobsFinding, jobsToReview, latestDetail, latestJobs, marksIn, markOf, mineFinding, myDetail, myJobs, myStep, paceOutlook, peopleFinding, peopleInOrder, placeOf, sentenceOf, sentenceText, unfinishedFirst, versionsFinding, versionsLegend, waitFinding, waitSteps,
} from './overview-work.ts'
import type { OverviewJob, OverviewTask, Pace, PersonAtWork } from './overview-client'

const job = (id: number, change: Partial<OverviewJob> = {}): OverviewJob => ({
  id, number: 1, status: 'in_progress', total_images: 50, annotated_images: 20, assignee: null, rejection_reason: null, completed_at: null, updated_at: '2027-01-01T00:00:00Z', worked_at: null, worked_by: null, ...change,
})
const task = (...jobs: OverviewJob[]): OverviewTask => ({ id: jobs[0]?.id ?? 99, name: 'Rain', total_images: 0, annotated_images: 0, jobs })
const ids = (found: { job: OverviewJob }[]) => found.map((one) => one.job.id)

const now = new Date(2027, 0, 2, 12)
const daysAgo = (days: number, hour = 10) => new Date(2027, 0, 2 - days, hour).toISOString()

// ---------------------------------------------------------------- jobs

const approved = job(1, { status: 'approved', annotated_images: 50 })
const full = job(2, { annotated_images: 50 })
/** As the app returns a job: it is open again at once, and keeps the reason. */
const returned = job(3, { annotated_images: 50, rejection_reason: 'The bus has two boxes' })

test('a job that came back is not one that only has to be sent', () => {
  assert.deepEqual([approved, full, returned, job(4)].map(markOf), ['approved', 'full', 'rejected', 'in_progress'])
  // An empty job has nothing to send, and only a job in progress can be sent
  assert.equal(markOf(job(5, { total_images: 0, annotated_images: 0 })), 'in_progress')
  assert.equal(markOf(job(6, { status: 'assigned', annotated_images: 50 })), 'assigned')
  // A reason stays until the job is approved
  assert.equal(markOf(job(7, { status: 'completed', rejection_reason: 'x' })), 'completed')
})

test('the legend has the marks there are, also one nobody knows', () => {
  assert.deepEqual(marksIn([job(1, { status: 'pending' }), job(2, { status: 'paused' }), full, full, approved]), ['approved', 'full', 'pending', 'paused'])
})

test('says how many jobs are done and how many only have to be sent', () => {
  const finding = (...jobs: OverviewJob[]) => jobsFinding([task(...jobs), task()])
  const done = job(8, { status: 'completed' })
  assert.equal(finding(approved, done, full, returned), '2 of 4 jobs are done, and 1 more only has to be sent')
  assert.equal(finding(approved, full, full), '1 of 3 jobs is done, and 2 more only have to be sent')
  assert.equal(finding(approved, returned), '1 of 2 jobs is done')
  assert.equal(finding(full, returned), 'None of the 2 jobs is done, but 1 only has to be sent')
  assert.equal(finding(returned, returned), 'None of the 2 jobs is done')
  assert.equal(finding(approved, done), 'All 2 jobs are done')
  assert.equal(finding(), 'There are no jobs yet')
  assert.deepEqual([approved, full, returned].map((one) => finding(one)), ['The only job is done', 'The only job just has to be sent', 'The only job is not done yet'])
})

test('tasks with work left come first and keep their order', () => {
  assert.deepEqual(unfinishedFirst([task(approved), task(full), task(), task(returned)]).map(({ id }) => id), [2, 3, 1, 99])
})

test('the latest jobs are those somebody annotated last, then those from before the history', () => {
  const tasks = [task(job(1), job(2, { updated_at: '2027-01-02T00:00:00Z' }), job(3, { worked_at: '2026-12-01T00:00:00Z' }), job(4, { worked_at: '2026-12-02T00:00:00Z' }), job(5, { status: 'pending', annotated_images: 0, updated_at: '2027-01-02T09:00:00Z' }))]
  assert.deepEqual(ids(latestJobs(tasks, 3)), [4, 3, 2])
  assert.deepEqual(ids(latestJobs(tasks, 9)), [4, 3, 2, 1])
})

test('says who worked in a job and when', () => {
  const ago = () => '4m ago'
  const worked = { worked_at: daysAgo(0), worked_by: { id: 'u', name: 'Rina' } }
  assert.equal(latestDetail(job(1, worked), ago), 'Rina, 4m ago, 20 of 50 images')
  assert.equal(latestDetail({ ...returned, ...worked }, ago), 'Rina, 4m ago, returned: “The bus has two boxes”')
  assert.equal(latestDetail(job(1, { worked_at: daysAgo(0), total_images: 1, annotated_images: 1 }), ago), '4m ago, 1 of 1 image')
  assert.equal(latestDetail(job(1), ago), 'Changed 4m ago, 20 of 50 images')
})

test('one’s own jobs: returned first, then the one worked on last, without what is done or of others', () => {
  const mine = { assignee: { id: 'me', name: 'Rina' } }
  const tasks = [
    task(job(1, { ...mine, status: 'assigned' }), job(2, { ...mine, updated_at: daysAgo(3) }), job(3, { ...mine, updated_at: daysAgo(1) })),
    task(job(4, { ...mine, rejection_reason: 'x', updated_at: daysAgo(9) }), job(5, { ...mine, status: 'completed' }), job(6, { assignee: { id: 'you', name: 'Sam' } }), job(7)),
  ]
  assert.deepEqual(ids(myJobs(tasks, 'me')), [4, 3, 2, 1])
  assert.deepEqual(myJobs(tasks, undefined), [])
})

test('the next step of a job and why', () => {
  const steps = [returned, job(4), job(5, { status: 'assigned', annotated_images: 49 }), full, job(6, { total_images: 0, annotated_images: 0 })]
  assert.deepEqual(steps.map(myStep), ['Fix', 'Continue', 'Start', 'Send to review', 'Continue'])
  assert.deepEqual(steps.map(myDetail), ['“The bus has two boxes”', '30 images left', '1 image left', 'Everything is annotated', 'No images yet'])
  assert.deepEqual([0, 1, 3].map(mineFinding), ['No open job is with you', '1 job is with you', '3 jobs are with you'])
})

test('jobs wait for review from the day they were completed, and no day is between two steps', () => {
  const done = (id: number, days: number, change: Partial<OverviewJob> = {}) => job(id, { status: 'completed', completed_at: daysAgo(days), updated_at: daysAgo(0), ...change })
  const waiting = jobsToReview([task(done(1, 0), done(2, 1), done(3, 7), done(4, 8), approved, full), task(done(5, 20, { completed_at: null, updated_at: daysAgo(4) }))], now)
  assert.deepEqual(ids(waiting), [4, 3, 5, 2, 1])
  assert.deepEqual(waitSteps(waiting).map((step) => ids(step.jobs)), [[1], [3, 5, 2], [4]])
  assert.equal(waitFinding(waiting), '5 jobs wait for review, the oldest for 8 days')
  assert.equal(waitFinding(waiting.slice(3, 4)), '1 job waits for review, for 1 day')
  assert.equal(waitFinding(waiting.slice(4)), '1 job waits for review, since today')
  assert.equal(waitFinding([waiting[4], waiting[4]]), '2 jobs wait for review, all since today')
  assert.equal(waitFinding([]), 'No job waits for review')
})

// ---------------------------------------------------------------- people and days

const person = (name: string, change: Partial<PersonAtWork> = {}): PersonAtWork => ({ id: name, name, role: 'annotator', is_me: false, is_now: false, last_at: null, last_job: null, days: [], ...change })

test('names who is working now', () => {
  const [rina, sam, dewi, tom] = ['Rina', 'Sam', 'Dewi', 'Tom'].map((name) => person(name, { is_now: true }))
  const me = person('Alex', { is_now: true, is_me: true })
  assert.equal(peopleFinding([person('Rina')]), 'Nobody is working right now')
  assert.equal(peopleFinding([rina, person('Sam')]), 'Rina is working now')
  assert.equal(peopleFinding([me]), 'You are working now')
  assert.equal(peopleFinding([rina, me]), 'You and Rina are working now')
  assert.equal(peopleFinding([rina, sam, dewi]), 'Rina, Sam and Dewi are working now')
  assert.equal(peopleFinding([rina, sam, dewi, tom]), 'Rina, Sam and 2 others are working now')
})

test('people who work now come first, those who never did last', () => {
  const people = [person('Zoe'), person('Ana'), person('Tom', { last_at: daysAgo(1) }), person('Sam', { last_at: daysAgo(0) }), person('Rina', { is_now: true, last_at: daysAgo(0, 9) })]
  assert.deepEqual(peopleInOrder(people).map(({ name }) => name), ['Rina', 'Sam', 'Tom', 'Ana', 'Zoe'])
  // Drawn before the history began, so only the day is known
  assert.deepEqual(peopleInOrder([person('Ana', { days: [0, 0] }), person('Ben', { days: [4, 0] }), person('Zoe', { days: [0, 3] })]).map(({ name }) => name), ['Zoe', 'Ben', 'Ana'])
})

test('the objects of the last seven days', () => {
  const days = [...Array<number>(7).fill(100), 0, 0, 0, 0, 0, 0, 1]
  assert.equal(daysFinding(days, true), 'You drew 1 object in the last 7 days')
  assert.equal(daysFinding([...days.slice(0, 13), 40], false), 'The team drew 40 objects in the last 7 days')
  assert.equal(daysFinding([...days.slice(0, 13), 0], false), 'The team drew nothing in the last 7 days')
  assert.equal(daysFinding(Array<number>(14).fill(0), true), 'You have not drawn an object in the last 14 days')
  assert.equal(daysFinding(Array<number>(14).fill(0), false), 'Nobody has drawn an object in the last 14 days')
})

// ---------------------------------------------------------------- pace

/** Eight weeks of which people annotated so many; the last one is this week. */
const pace = (total: number, annotated: number, people: number[], before = 100): Pace => ({
  total_images: total, annotated_images: annotated, weeks: people.map((by_people, index) => ({ start: `2026-12-0${index + 1}`, images: index < people.length - 5 ? 0 : before, by_people })),
})

test('when all are annotated, at the pace of the last four full weeks', () => {
  const found = paceOutlook(pace(1000, 720, [0, 0, 900, 100, 50, 150, 100, 5]), now)
  // 280 left at 100 a week, without the week before those four and the one that is not over
  assert.equal(found.detail, '280 images left, 100 a week over the last 4 full weeks.')
  assert.ok(found.end && Math.abs(found.end.weeks - 2.8) < 1e-9)
  assert.match(found.finding, /^At this pace, all images are annotated around .*2[12]/)
})

test('no date when nobody can tell', () => {
  const nothing = (given: Pace, detail?: string) => {
    const { end, finding, detail: said } = paceOutlook(given, now)
    assert.equal(end, null)
    assert.equal(finding, `${given.annotated_images} of ${given.total_images} images ${given.annotated_images === 1 ? 'is' : 'are'} annotated`)
    assert.equal(said, detail)
  }
  // One week of work, a project of three weeks, and too few weeks in the answer
  nothing(pace(900, 1, [0, 0, 0, 0, 0, 0, 90, 5]))
  nothing(pace(900, 100, [0, 0, 0, 0, 30, 30, 30, 5], 0))
  nothing(pace(900, 100, [30, 30, 5]))
  // Nothing moves. Work of this week alone is too little to go by
  nothing(pace(900, 100, [9, 9, 9, 0, 0, 0, 0, 0]), 'Nobody has annotated an image in the last 4 weeks.')
  nothing(pace(900, 100, [9, 9, 9, 0, 0, 0, 0, 7]))
  // 800 left at 15 a week is 53 weeks, at 16 a week 50
  nothing(pace(900, 100, [0, 0, 0, 15, 15, 15, 15, 0]), 'People annotated 15 a week over the last 4 full weeks.')
  assert.ok(paceOutlook(pace(900, 100, [0, 0, 0, 16, 16, 16, 16, 0]), now).end)
  nothing(pace(900, 100, [0, 0, 0, 1, 1, 0, 0, 0]), 'People annotated fewer than 1 a week over the last 4 full weeks.')
})

test('says so when all are annotated, or when there are none', () => {
  assert.deepEqual(paceOutlook(pace(900, 900, [9, 9, 9, 9, 9, 9, 9, 9]), now), { finding: 'All 900 images are annotated', end: null })
  assert.deepEqual(paceOutlook(pace(1, 1, []), now), { finding: 'The only image is annotated', end: null })
  assert.deepEqual(paceOutlook(pace(0, 0, []), now), { finding: 'There are no images yet', end: null })
})

// ---------------------------------------------------------------- versions

test('how the approved images differ from the newest version, each number once', () => {
  const say = (added: number, changed: number, same: number, gone: number, newest: number | null = 3) => {
    const since = { new: added, changed, same, gone }
    return [versionsFinding({ since, newest }), versionsLegend(since).map(({ name, number }) => `${number} ${name}`).join(', ')]
  }
  assert.deepEqual(say(200, 38, 462, 2), ['238 approved images are new or changed since version 3', '200 new, 38 changed, 462 same, 2 gone'])
  assert.deepEqual(say(1, 0, 462, 0), ['1 approved image is new since version 3', '462 same'])
  assert.deepEqual(say(0, 1, 0, 0), ['1 approved image has changed since version 3', ''])
  assert.deepEqual(say(0, 2, 0, 0), ['2 approved images have changed since version 3', ''])
  assert.deepEqual(say(0, 0, 9, 1), ['1 image of version 3 is not approved any more', '9 same'])
  assert.deepEqual(say(0, 0, 9, 0), ['Nothing has changed since version 3', '9 same'])
  assert.equal(say(1, 0, 0, 0, null)[0], '1 approved image could go into the first version')
  assert.equal(say(0, 0, 0, 0, null)[0], 'No image is approved yet')
})

// ---------------------------------------------------------------- history

const entry = (change: Partial<HistoryEntry>): HistoryEntry => ({
  id: '1', at: daysAgo(0), kind: 'work', actor: { id: 'a', name: 'Alex' }, is_me: false, entity: 'job', action: 'approved', name: 'Rain', task_id: 5, job: null, exists: true, detail: {}, work: null, ...change,
})
const say = (change: Partial<HistoryEntry>) => sentenceText(sentenceOf(entry(change)))
const inJob = { job: { id: 24, number: 3 } }
const drew = (created: number, changed: number, deleted: number) => say({ ...inJob, action: 'annotated', work: { created, changed, deleted } })

test('history: work on annotations, with numbers only where they may be seen', () => {
  assert.equal(say({ ...inJob, action: 'annotated' }), 'Alex annotated in job 24, Rain')
  assert.equal(drew(48, 12, 0), 'Alex drew 48 objects and changed 12 in job 24, Rain')
  assert.equal(drew(1, 2, 3), 'Alex drew 1 object, changed 2 and deleted 3 in job 24, Rain')
  assert.equal(drew(0, 1, 0), 'Alex changed 1 object in job 24, Rain')
  assert.equal(drew(0, 0, 4), 'Alex deleted 4 objects in job 24, Rain')
  assert.equal(drew(0, 0, 0), 'Alex annotated in job 24, Rain')
  assert.equal(drew(2000, 0, 0), `Alex drew ${(2000).toLocaleString()} objects in job 24, Rain`)
})

test('history: jobs', () => {
  const one = (action: string, detail = {}) => say({ ...inJob, action, detail })
  assert.equal(one('created'), 'Alex added job 24, Rain')
  assert.equal(one('assigned', { to: 'Tom' }), 'Alex gave job 24, Rain to Tom')
  assert.equal(one('assigned', { to: 'Alex' }), 'Alex took job 24, Rain')
  assert.equal(one('unassigned', { from: 'Tom' }), 'Alex took job 24, Rain from Tom')
  assert.equal(one('unassigned'), 'Alex unassigned job 24, Rain')
  assert.equal(one('started'), 'Alex started job 24, Rain')
  assert.equal(one('sent'), 'Alex sent job 24, Rain to review')
  assert.equal(one('approved'), 'Alex approved job 24, Rain')
  assert.equal(one('returned', { reason: ' The bus has two boxes ' }), 'Alex returned job 24, Rain: “The bus has two boxes”')
  assert.equal(one('returned'), 'Alex returned job 24, Rain')
  assert.equal(one('deleted'), 'Alex deleted job 24, Rain')
  assert.equal(say({ ...inJob, name: null }), 'Alex approved job 24')
})

test('history: several jobs of a task', () => {
  assert.equal(say({ action: 'assigned', detail: { to: 'Tom', count: 3 } }), 'Alex gave 3 jobs of Rain to Tom')
  assert.equal(say({ action: 'assigned', detail: { to: 'Tom', count: 1 } }), 'Alex gave 1 job of Rain to Tom')
  assert.equal(say({ action: 'created', detail: { count: 2 } }), 'Alex added 2 jobs to Rain')
  assert.equal(say({ action: 'unassigned', detail: { from: 'Tom', count: 2 } }), 'Alex took 2 jobs of Rain from Tom')
  assert.equal(say({ action: 'deleted' }), 'Alex deleted a job of Rain')
  assert.equal(say({ action: 'deleted', name: null }), 'Alex deleted a job')
  assert.equal(say({ entity: 'task', action: 'assigned', detail: { to: 'Tom', jobs: 3 } }), 'Alex gave 3 jobs of Rain to Tom')
})

test('history: tasks', () => {
  const one = (action: string, detail = {}) => say({ entity: 'task', action, detail })
  assert.equal(one('created', { jobs: 10, count: 500 }), 'Alex added the task Rain, 10 jobs with 500 images')
  assert.equal(one('created', { jobs: 1, count: 1 }), 'Alex added the task Rain, 1 job with 1 image')
  assert.equal(one('created', { count: 7 }), 'Alex added the task Rain, 7 images')
  assert.equal(one('created'), 'Alex added the task Rain')
  assert.equal(one('renamed', { from: 'Rian', to: 'Rain' }), 'Alex renamed the task Rian to Rain')
  assert.equal(one('renamed'), 'Alex renamed the task Rain')
  assert.equal(one('assigned', { to: 'Tom' }), 'Alex gave the task Rain to Tom')
  assert.equal(one('archived'), 'Alex archived the task Rain')
  assert.equal(one('restored'), 'Alex restored the task Rain')
  assert.equal(one('deleted'), 'Alex deleted the task Rain')
})

test('history: labels, images, sets, versions, members and the rest', () => {
  const one = (entity: HistoryEntry['entity'], action: string, name: string | null, detail = {}, more = {}) => say({ entity, action, name, detail, task_id: null, ...more })
  assert.equal(one('label', 'created', 'Bus'), 'Alex added the label Bus')
  assert.equal(one('label', 'renamed', 'Truck', { from: 'Lorry', to: 'Truck' }), 'Alex renamed the label Lorry to Truck')
  assert.equal(one('label', 'changed', 'Bus'), 'Alex changed the label Bus')
  assert.equal(one('label', 'deleted', 'Bus'), 'Alex deleted the label Bus')
  assert.equal(one('images', 'added', 'Rain', { count: 120 }, { task_id: 5 }), 'Alex added 120 images to the task Rain')
  assert.equal(one('images', 'removed', 'Rain', { count: 1 }, { task_id: 5 }), 'Alex removed 1 image from the task Rain')
  assert.equal(one('images', 'added', null, { count: 1 }), 'Alex added 1 image to the project')
  assert.equal(one('images', 'deleted', 'Rain', {}, inJob), 'Alex removed images from job 24, Rain')
  assert.equal(one('set', 'created', 'Large cars', { count: 24 }), 'Alex made the temporary set Large cars, 24 images')
  assert.equal(one('set', 'added', 'Large cars', { count: 1 }), 'Alex added 1 image to the temporary set Large cars')
  assert.equal(one('set', 'removed', 'Large cars', { count: 2 }), 'Alex removed 2 images from the temporary set Large cars')
  assert.equal(one('set', 'deleted', 'Large cars'), 'Alex deleted the temporary set Large cars')
  assert.equal(one('set', 'deleted', null, { count: 12 }), 'Alex deleted 12 temporary sets')
  assert.equal(one('set', 'deleted', null, { count: 1 }), 'Alex deleted a temporary set')
  assert.equal(one('version', 'created', '3', { count: 500 }), 'Alex created version 3, 500 images')
  assert.equal(one('version', 'created', 'Version 3'), 'Alex created version 3')
  assert.equal(one('version', 'deleted', '3'), 'Alex deleted version 3')
  assert.equal(one('version', 'failed', '3'), 'Alex started version 3, but it failed')
  assert.equal(one('member', 'added', 'Tom', { to: 'annotator' }), 'Alex added Tom as an annotator')
  assert.equal(one('member', 'changed', 'Tom', { from: 'annotator', to: 'maintainer' }), 'Alex made Tom a maintainer')
  assert.equal(one('member', 'removed', 'Tom'), 'Alex removed Tom from the project')
  assert.equal(one('project', 'renamed', 'Streets', { from: 'Roads', to: 'Streets' }), 'Alex renamed the project Roads to Streets')
  assert.equal(one('project', 'changed', 'Streets'), 'Alex changed the project')
  assert.equal(one('export', 'created', null, { count: 500 }), 'Alex made an export, 500 images')
  assert.equal(one('export', 'failed', null), 'Alex started an export, but it failed')
  assert.equal(one('import', 'completed', 'rain.zip', { count: 1 }), 'Alex finished the import rain.zip, 1 image')
})

test('history: every action of every entity is a sentence, also with nothing known and with an action from a newer server', () => {
  const entities = ['task', 'job', 'label', 'images', 'set', 'version', 'member', 'project', 'export', 'import'] as const
  const actions = ['created', 'renamed', 'changed', 'deleted', 'archived', 'restored', 'assigned', 'unassigned', 'started', 'sent', 'approved', 'returned', 'added', 'removed', 'annotated', 'completed', 'failed', 'moved_up']
  for (const entity of entities) for (const action of actions) for (const name of ['Rain', null]) for (const given of [null, inJob.job]) for (const detail of [{}, { from: null, to: null, reason: '', count: 0, jobs: null }, { from: 'One', to: 'Two', reason: 'Why', count: 1, jobs: 1 }]) {
    const said = say({ entity, action, name, job: given, detail, actor: null })
    assert.match(said, /^Somebody [a-z][^_]*$/, said)
    assert.doesNotMatch(said, /null|undefined|NaN| {2}| ,| :|\b1 (jobs|images|objects)\b|\b(of|to|in|from|the)$/, `${entity} ${action}: ${said}`)
  }
})

test('history: a name leads to what is still there', () => {
  assert.deepEqual(placeOf(entry(inJob)), { to: 'job', id: 24 })
  assert.equal(placeOf(entry({ ...inJob, exists: false })), null)
  assert.deepEqual(placeOf(entry({})), { to: 'task', id: 5 })
  assert.equal(placeOf(entry({ entity: 'task', task_id: null })), null)
  assert.deepEqual(placeOf(entry({ entity: 'member', task_id: null })), { to: 'tab', search: { tab: 'configuration', part: 'members' } })
  assert.equal(placeOf(entry({ entity: 'set', task_id: null })), null)
})

test('history: days of the calendar of whoever looks, not spans of 24 hours', () => {
  const at = (...moment: [number, number, number, number, number]) => entry({ at: new Date(...moment).toISOString() })
  const days = byDayOf([at(2027, 0, 2, 0, 5), at(2027, 0, 1, 23, 55), at(2027, 0, 1, 0, 0), at(2026, 11, 31, 23, 59), at(2026, 1, 3, 9, 0)], now)
  assert.deepEqual(days.map(({ title, entries }) => [title, entries.length]).slice(0, 2), [['Today', 1], ['Yesterday', 2]])
  // The year only when it is not clear from the day
  assert.ok(!days[2].title.includes('2026') && days[2].title.includes('31'))
  assert.match(days[3].title, /2026/)
})
