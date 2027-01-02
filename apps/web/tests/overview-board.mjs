// The overview of a project against the real server: a board of one's own, a start for others, the private note, saved filters, the looks at the side, and what somebody may see of others. It writes, so it needs a disposable stack seeded by apps/api-core/bench/seed_realistic.py, such as the one of tests/stack.sh.
//
//   node tests/overview-board.mjs --base http://localhost:28743 --api http://localhost:28753 [--only "part of a name"] [--shots folder]
//
// Every test has people of its own, so each begins with a board that nobody changed. What an earlier run gave all annotators as their start stays, so no test counts on certain panels there.
import assert from 'node:assert/strict'
import { Api, arg, flag, launch, until } from './annotation-driver.mjs'
import { PASSWORD, newSession, remember, runAll } from './parallel.mjs'

if (flag('read-only')) process.exit(0)
const PROJECT = 1
const base = arg('base', 'http://localhost:28743')
const url = arg('api', 'http://localhost:28753')
const shots = arg('shots')
const only = arg('only', '')
const admin = new Api(url)
await admin.login()

const tests = []
const test = (name, run, options = {}) => tests.push({ name, run, ...options })
const send = (api, method, path, body) => api.call(path, { method, body: body && JSON.stringify(body) })
const mark = Date.now().toString(36)
let count = 0

/** Somebody with this role in the project, and a page where they are signed in. */
async function person(t, role, { width = 1440, height = 900 } = {}) {
  const name = `Nia ${mark} ${++count}`
  const username = `board_${mark}_${count}`
  const email = `${username}@example.com`
  const { user } = await send(admin, 'POST', '/auth/register', { email, username, password: PASSWORD, confirm_password: PASSWORD, full_name: name })
  await send(admin, 'PATCH', `/admin/users/${user.id}/active`, { is_active: true })
  const member = await send(admin, 'POST', `/projects/${PROJECT}/members`, { user_id: user.id, role })
  t.members.push(member.id)
  const api = new Api(url)
  await api.login(email)
  const context = await t.browser.createBrowserContext()
  t.contexts.push(context)
  const page = await context.newPage()
  t.pages.push(page)
  page.on('pageerror', error => t.problems.push(error.message))
  await page.setViewport({ width, height })
  await remember(page, base, await newSession(url, email))
  return { page, api, id: user.id, name }
}

const overview = async ({ page }) => {
  await page.goto(`${base}/dashboard/projects/${PROJECT}`, { waitUntil: 'domcontentloaded' })
  await until(() => panels(page), list => list.length > 0, 'the panels')
}
const words = page => page.evaluate(() => document.body.innerText)
const has = (page, expected) => until(() => words(page), text => text.includes(expected), `“${expected}”`)
/** The headings of the panels on the board, in their order. */
const panels = page => page.$$eval('[id^="panel-"]', headings => headings.map(({ id }) => id.replace('panel-', '')))
/** Presses what has this name or begins with these words, with the real pointer. */
async function press(page, name, inside = 'body') {
  const handle = await page.waitForFunction((name, inside) => [...document.querySelectorAll(`${inside} button, ${inside} a`)].find(element =>
    element.getClientRects().length && !element.disabled && (element.getAttribute('aria-label') === name || element.innerText.trim().startsWith(name))), { timeout: 15000 }, name, inside)
    .catch(() => { throw new Error(`No control “${name}”`) })
  await handle.asElement().click()
}
const edit = async page => {
  await press(page, 'Edit', 'header')
  await has(page, 'This is your own board.')
}
const save = async page => {
  await press(page, 'Save', 'header')
  await until(() => words(page), text => !text.includes('This is your own board.'), 'the end of editing')
}

test('a board of one’s own stays, and only its owner has it', async t => {
  const [one, other] = await Promise.all([person(t, 'annotator'), person(t, 'annotator')])
  await overview(one)
  const usual = await panels(one.page)
  await edit(one.page)
  await press(one.page, 'Add Note')
  await press(one.page, 'Take History off')
  const wanted = await panels(one.page)
  assert.ok(!wanted.includes('history') && wanted.length === usual.length, 'one came and one went')
  await save(one.page)
  await overview(one)
  assert.deepEqual(await panels(one.page), wanted, 'the same after loading it again')
  await overview(other)
  assert.deepEqual(await panels(other.page), usual, 'nobody else has it')

  await edit(one.page)
  await press(one.page, 'Back to the usual ones')
  await press(one.page, 'Back to the usual ones', '[role=dialog]')
  await until(() => panels(one.page), list => list.join() === usual.join(), 'the usual panels')
  await press(one.page, 'Cancel', 'header')
  await overview(one)
  assert.deepEqual(await panels(one.page), usual, 'and they stay')
  assert.equal((await one.api.call(`/projects/${PROJECT}/board`)).is_own, false)
})

test('a maintainer gives annotators a start, which leaves boards of their own alone', async t => {
  const [maintainer, fresh, settled] = await Promise.all([person(t, 'maintainer'), person(t, 'annotator'), person(t, 'annotator')])
  const before = await admin.call(`/projects/${PROJECT}/board`)
  await send(settled.api, 'PUT', `/projects/${PROJECT}/board`, { panels: [{ id: 'note', span: 12 }], save_for: 'me' })
  await overview(maintainer)
  await edit(maintainer.page)
  await press(maintainer.page, 'Take Needs a look off')
  const given = await panels(maintainer.page)
  await maintainer.page.select('select[aria-label="Save for"]', 'annotators')
  await save(maintainer.page)
  await has(maintainer.page, 'All annotators start with these panels now')
  await overview(fresh)
  // Who is working is for maintainers
  assert.deepEqual(await panels(fresh.page), given.filter(id => id !== 'people'))
  await overview(settled)
  assert.deepEqual(await panels(settled.page), ['note'])
  assert.deepEqual(await admin.call(`/projects/${PROJECT}/board`), before, 'maintainers have what they had')
}, { alone: true })

test('a note saves by itself, and nobody else can read it', async t => {
  const [one, other] = await Promise.all([person(t, 'maintainer'), person(t, 'maintainer')])
  for (const { api } of [one, other]) await send(api, 'PUT', `/projects/${PROJECT}/board`, { panels: [{ id: 'note', span: 12 }], save_for: 'me' })
  await overview(one)
  const field = await one.page.waitForSelector('[aria-label="Your note"]')
  await field.type('Ask about the night pictures')
  await has(one.page, 'Saved at')
  await overview(one)
  const text = page => page.waitForSelector('[aria-label="Your note"]').then(element => element.evaluate(({ value }) => value))
  assert.equal(await text(one.page), 'Ask about the night pictures')
  await overview(other)
  assert.equal(await text(other.page), '')
})

test('a filter that is saved in Explore can be a panel, until it is deleted', async t => {
  const one = await person(t, 'maintainer')
  const name = `Buses ${mark}`
  await one.page.goto(`${base}/dashboard/projects/${PROJECT}?tab=explore`, { waitUntil: 'domcontentloaded' })
  await one.page.waitForSelector('[data-image-id]')
  await press(one.page, 'Filters')
  await (await one.page.waitForSelector('[aria-label="Only images with bus"]')).click()
  await has(one.page, 'images match')
  await press(one.page, 'Save filter')
  await (await one.page.waitForSelector('[aria-label="Save filter"] input')).type(name)
  await press(one.page, 'Save', '[aria-label="Save filter"]')
  await has(one.page, `“${name}” is saved`)

  await overview(one)
  await edit(one.page)
  await press(one.page, 'Add A filter from Explore')
  await one.page.waitForSelector('select[aria-label="Which filter"]')
  const id = await one.page.$$eval('select[aria-label="Which filter"] option', (options, name) => options.find(({ textContent }) => textContent === name)?.value, name)
  assert.ok(id, 'the filter can be chosen')
  await one.page.select('select[aria-label="Which filter"]', id)
  await save(one.page)
  await overview(one)
  await until(() => one.page.$$eval('section[aria-labelledby="panel-saved"] image, section[aria-labelledby="panel-saved"] img', images => images.length), Boolean, 'its images')

  // Somebody deletes it: the board can still be arranged
  await send(one.api, 'DELETE', `/projects/${PROJECT}/saved-filters/${id}`)
  await overview(one)
  await edit(one.page)
  await press(one.page, 'Take Versions off')
  await save(one.page)
  await overview(one)
  const left = await panels(one.page)
  assert.ok(left.includes('saved') && !left.includes('versions'))
})

test('the README and a job open at the side, and the job is not started', async t => {
  const one = await person(t, 'annotator')
  const jobs = (await admin.call(`/projects/${PROJECT}/overview/jobs`)).tasks.flatMap(({ jobs }) => jobs)
  const job = jobs.find(({ status }) => status === 'pending') ?? jobs.find(({ status }) => status === 'assigned')
  assert.ok(job, 'the data has a job that nobody started')
  await overview(one)
  await (await one.page.waitForSelector('button[title="Read the README"]')).click()
  await one.page.waitForSelector('[role=dialog]')
  await one.page.keyboard.press('Escape')
  await one.page.waitForSelector('[role=dialog]', { hidden: true })
  await press(one.page, 'Last job', 'header')
  await has(one.page, 'Looking does not start the job or change it.')
  await until(() => one.page.$$eval('[role=dialog] image, [role=dialog] img', images => images.length), found => found > 1, 'its pictures')
  // Through the jobs, past one that nobody started
  const title = () => one.page.$eval('[role=dialog]', element => element.innerText)
  for (let turn = 0; turn < 3; turn++) {
    const now = await title()
    await press(one.page, 'Next job', '[role=dialog]')
    await until(title, text => text !== now, 'another job')
  }
  assert.ok(one.page.url().includes(`/dashboard/projects/${PROJECT}`), 'the page stays')
  const after = (await admin.call(`/projects/${PROJECT}/overview/jobs`)).tasks.flatMap(({ jobs }) => jobs)
  assert.equal(after.find(({ id }) => id === job.id).status, job.status)
})

test('numbers of other people are only for maintainers, everybody has their own', async t => {
  const [annotator, maintainer, viewer] = await Promise.all([person(t, 'annotator'), person(t, 'maintainer'), person(t, 'viewer')])
  const image = (await admin.images(84))[0]
  const label = (await admin.labels(84))[0].id
  const box = { type: 'rectangle', labelId: label, x: 100, y: 100, width: 150, height: 120 }
  await annotator.api.reset(84, image, [box, { ...box, x: 400 }])
  await Promise.all([overview(annotator), overview(maintainer), overview(viewer)])
  const line = ({ page }) => until(() => page.$$eval('section[aria-labelledby="panel-history"] li', (rows, name) => rows.map(({ innerText }) => innerText.replace(/\s+/g, ' ')).find(text => text.includes(name) && text.includes('job 84')), annotator.name), Boolean, 'the work in the history')
  assert.match(await line(annotator), /drew 2 objects/)
  assert.match(await line(maintainer), /drew 2 objects/)
  const seen = await line(viewer)
  assert.ok(/annotated/.test(seen) && !/\d+ objects?/.test(seen), `a viewer reads “${seen}”`)
  await until(() => words(maintainer.page), text => text.includes('WHO IS WORKING') && text.includes(annotator.name), 'who is working')
  assert.ok(!(await words(viewer.page)).includes('WHO IS WORKING'))
  await admin.reset(84, image, [])
}, { alone: true })

test('on a phone a board is arranged with buttons', async t => {
  const one = await person(t, 'annotator', { width: 390, height: 844 })
  await overview(one)
  const before = await panels(one.page)
  await edit(one.page)
  await (await one.page.$$('button[data-action=earlier]'))[1].click()
  await press(one.page, 'Add a panel')
  await press(one.page, 'Add Note', '[role=dialog]')
  await one.page.keyboard.press('Escape')
  await one.page.waitForSelector('[role=dialog]', { hidden: true })
  if (shots) await one.page.screenshot({ path: `${shots}/phone-edit.png` })
  await save(one.page)
  await overview(one)
  const after = await panels(one.page)
  // A new panel comes first, where it is seen
  assert.deepEqual(after.slice(0, 3), ['note', before[1], before[0]])
  assert.equal(await one.page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, 'nothing is wider than the phone')
})

async function run({ name, run }, browser) {
  const t = { browser, members: [], contexts: [], pages: [], problems: [] }
  try {
    await run(t)
    assert.deepEqual(t.problems, [], 'the page threw')
    console.log(`PASS ${name}`)
    return true
  } catch (error) {
    if (shots) await Promise.all(t.pages.map((page, index) => page.screenshot({ path: `${shots}/failed-${name.slice(0, 30).replace(/\W+/g, '-')}-${index}.png` }).catch(() => {})))
    console.log(`FAIL ${name}\n     ${error.message}`)
    return false
  } finally {
    await Promise.all(t.contexts.map(context => context.close().catch(() => {})))
    for (const member of t.members) await send(admin, 'DELETE', `/projects/${PROJECT}/members/${member}`).catch(() => {})
  }
}

const wanted = tests.filter(({ name }) => name.includes(only))
const failed = await runAll(wanted, { workers: +arg('workers', '4'), launch, run })
console.log(`${wanted.length - failed} of ${wanted.length} passed`)
process.exit(failed ? 1 : 0)
