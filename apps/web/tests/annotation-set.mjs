// Sets: what Explore filtered or selected, annotated together across jobs. Above all, that every edit is stored in the job of its image. Needs a stack seeded by apps/api-core/bench/seed_realistic.py, such as the one of tests/stack.sh.
//
//   node tests/annotation-set.mjs --base http://localhost:28743 --api http://localhost:28753 [--only "part of a name"] [--shots folder]
//
// Each test has a label of its own in project 1, on two images of two jobs, and one of these pictures once more in a job of a new task. A filter for that label finds exactly these three.
import assert from 'node:assert/strict'
import { AnnotationPage, Api, arg, flag, launch, until, wait } from './annotation-driver.mjs'
import { PASSWORD, runAll } from './parallel.mjs'

if (flag('read-only')) process.exit(0)
const PROJECT = 1
const base = arg('base', 'http://localhost:28743')
const shots = arg('shots')
const only = arg('only', '')
const api = new Api(arg('api', 'http://localhost:28753'))
await api.login()

const tests = []
const test = (name, run, options = {}) => tests.push({ name, run, ...options })
const post = (path, body) => api.call(path, { method: 'POST', body: JSON.stringify(body) })

/** Jobs of the seed that no other script writes to. Each test takes two. */
const free = Array.from({ length: 44 }, (_, i) => 40 + i)
let made = 0

/** Everybody in the project has the same list of sets, so each test has people of its own, whose newest set is theirs. */
async function makePerson(role, name) {
  const username = `set_${name}_${Date.now().toString(36)}_${++people}`
  const password = PASSWORD
  const { user } = await post('/auth/register', { email: `${username}@example.com`, username, password, confirm_password: password, full_name: `${name} ${people}` })
  // A new account waits for an admin
  await api.call(`/admin/users/${user.id}/active`, { method: 'PATCH', body: JSON.stringify({ is_active: true }) })
  const member = await post(`/projects/${PROJECT}/members`, { user_id: user.id, role })
  return { user: `${username}@example.com`, member: member.id, name: `${name} ${people}` }
}
let people = 0

async function makeFixture() {
  const name = `repair ${++made} ${Date.now().toString(36)}`
  const label = (await post(`/projects/${PROJECT}/labels`, { name, color: '#EF4444' })).id
  const other = (await api.labels(free[0])).find(({ id }) => id !== label).id
  const [one, two] = await Promise.all([free.shift(), free.shift()].map(async job => (await api.images(job)).find(({ width }) => width === 1920)))
  const { file_path } = (await post(`/projects/${PROJECT}/sets/resolve`, { job_image_ids: [one.id] })).images[0]
  const path = file_path ?? one.s3_key
  const task = await post(`/projects/${PROJECT}/tasks/create-with-file-paths`, { name: `again ${name}`, file_paths: [path] })
  const job = (task.jobs ?? (await api.call(`/tasks/${task.task?.id ?? task.id}/jobs`)))[0].id
  const again = (await api.images(job))[0]
  const box = (labelId, x) => ({ type: 'rectangle', labelId, x, y: 300, width: 200, height: 200 })
  await api.reset(one.job_id, one, [box(label, 200), box(other, 600), box(label, 1000)])
  await api.reset(two.job_id, two, [box(other, 600), box(label, 1000)])
  await api.reset(job, again, [box(label, 200)])
  // An earlier run on the same data may have marked them as good
  await api.call(`/projects/${PROJECT}/images/review`, { method: 'PUT', body: JSON.stringify({ state: null, shared_image_ids: [one, two].map(({ shared_image_id }) => shared_image_id) }) })
  return { name, label, one, two, again, images: [one, two, again] }
}

const open = address => p => p.page.goto(`${base}${address}`, { waitUntil: 'domcontentloaded' })
const explore = open(`/dashboard/projects/${PROJECT}?tab=explore`)
const has = (p, words, what = `“${words}”`) => until(() => p.text(), text => text.includes(words), what)
const address = p => new URL(p.page.url())
/** Presses a button or a link whose text begins so, with the real pointer. */
async function press(p, words) {
  const handle = await p.page.waitForFunction(words => [...document.querySelectorAll('button, a')].find(element => element.getClientRects().length && !element.disabled && element.innerText.trim().startsWith(words)), { timeout: 15000 }, words)
    .catch(() => { throw new Error(`No control “${words}”`) })
  await handle.asElement().click()
}
const filterBy = async (p, label) => {
  await press(p, 'Filters')
  const name = `Only images with ${label}`
  await p.page.waitForFunction(name => [...document.querySelectorAll('aside *, [role=checkbox], input, button')].some(element => element.getAttribute('aria-label') === name), { timeout: 15000 }, name)
  await p.page.evaluate(name => [...document.querySelectorAll('input, button, [role=checkbox]')].find(element => element.getAttribute('aria-label') === name).click(), name)
}
/** The image of the set that is on screen, once its shapes are there. */
const shown = async (p, number, of = 3) => {
  await until(() => p.header(), h => h?.number === number && h.images === of, `image ${number} of ${of}`)
  return until(() => address(p).searchParams.get('imageId'), Boolean, 'the image in the address')
}
/** The button above the gallery, with how many images the set has. */
const openSet = (p, images) => p.page.waitForSelector(`[aria-label="Open set (${images})"]`, { timeout: 15000 }).catch(() => { throw new Error(`No set with ${images} images above the gallery`) })
/** The sets of this test in the open list, those in the archive marked. */
const rowsOf = (p, { name }) => p.page.$$eval('[aria-label="Temporary sets"] li', (items, name) => items.map(item => `${item.closest('section') ? 'archive: ' : ''}${item.querySelector('p').innerText}`).filter(row => row.includes(name)), name)
/** A question stays open until the server has answered, and the list below it stays open too. */
const answered = p => p.page.waitForFunction(() => !document.querySelector('[aria-modal="true"]'), { timeout: 15000 })
const openList = async p => {
  await answered(p)
  await (await p.page.waitForSelector('[aria-label="All temporary sets"], [aria-label="Archived sets"]')).click()
  return p.page.waitForSelector('[role=dialog][aria-label="Temporary sets"]')
}
const jobLink = p => p.page.evaluate(() => [...document.querySelectorAll('main a')].find(({ innerText }) => /Job \d+/.test(innerText))?.innerText)
const shot = async (p, name) => { if (shots) await p.page.screenshot({ path: `${shots}/${name}.png` }) }
const plural = count => `${count} ${count === 1 ? 'image' : 'images'}`
const labelled = async (image, label) => (await api.stored(image)).filter(({ labelId }) => labelId === label).length
const shapes = async image => (await api.stored(image)).length

/** A set opens in a tab of its own, and the test goes on there. Gives back the tab of Explore. */
async function toSetTab(p) {
  const explore = p.page
  const target = await p.context.waitForTarget(target => target.type() === 'page' && new URL(target.url()).pathname === '/annotation', { timeout: 15000 }).catch(() => { throw new Error('No tab with the set') })
  const page = await target.page()
  if (page !== explore && !p.tabs?.has(page)) await p.watch(page)
  else p.page = page
  p.tabs = new Set([...(p.tabs ?? []), page])
  await page.bringToFront()
  return p.explore = explore
}
/** The tab of the set closes, and Explore is there as it was. */
async function toExplore(p) {
  const tab = p.page
  await until(() => tab.isClosed(), Boolean, 'the tab of the set closes')
  p.page = p.explore
  await p.page.bringToFront()
}

async function annotateAll(p, fixture) {
  await explore(p)
  await filterBy(p, fixture.name)
  await has(p, '2 images match')
  await press(p, 'Annotate 2 images')
  await toSetTab(p)
}

test('what a filter finds is repaired in one go, in the job of each image', async ({ p, fixture }) => {
  const { label, images } = fixture
  await annotateAll(p, fixture)
  await has(p, '3 images from 3 jobs')
  const before = new Map(await Promise.all(images.map(async image => [image.id, await shapes(image)])))
  const visited = []
  for (const number of [1, 2, 3]) {
    const id = await shown(p, number)
    visited.push(id)
    const image = images.find(image => image.id === id)
    assert.ok(image, `${id} is not in the set`)
    const matches = await labelled(image, label)
    await until(() => p.selected(), n => n === matches, 'the matches are selected')
    await has(p, matches === 1 ? '1 match' : `${matches} matches`)
    assert.match(await jobLink(p), new RegExp(`Job ${image.job_id}$`))
    await shot(p, `set-image-${number}`)
    await p.key('Delete')
    await has(p, `None of ${matches} left`)
    await p.key('f')
  }
  assert.equal(new Set(visited).size, 3)
  await p.saved()
  for (const image of images) {
    assert.equal(await labelled(image, label), 0, `job ${image.job_id} still has the shapes`)
    assert.equal(await shapes(image), before.get(image.id) - (image === images[0] ? 2 : 1), 'only the matches are gone')
  }

  await p.page.reload({ waitUntil: 'domcontentloaded' })
  assert.equal(await shown(p, 3), visited[2], 'the same image after a reload')
  await has(p, '3 images from 3 jobs')
  await has(p, 'None of 1 left')

  await p.clickButton('Back to Explore')
  await toExplore(p)
  await until(() => p.page.$(`[aria-label="Remove the filter for ${fixture.name}"]`), Boolean, 'the filter')
  await openSet(p, 3)
  await has(p, '0 images', 'the gallery knows what was deleted')
  await (await openSet(p, 3)).click()
  await toSetTab(p)
  await shown(p, 1)
})

test('undo brings a match back', async ({ p, fixture }) => {
  await annotateAll(p, fixture)
  const id = await shown(p, 1)
  const image = fixture.images.find(image => image.id === id)
  const before = await shapes(image)
  await until(() => p.selected(), n => n > 0, 'the matches are selected')
  await p.key('Delete')
  await has(p, 'None of')
  await p.saved()
  await p.key('z', 'Control')
  await until(() => p.text(), text => /\b\d+ match(es)?\b/.test(text), 'the matches are back')
  await p.saved()
  assert.equal(await shapes(image), before)
})

test('a picture that is in two jobs is two images, and only one of them changes', async ({ p, fixture: { one, again, ...fixture } }) => {
  await annotateAll(p, fixture)
  await shown(p, 1)
  await p.page.goto(`${p.page.url().replace(/imageId=[^&]*/, `imageId=${again.id}`)}`, { waitUntil: 'domcontentloaded' })
  await until(() => jobLink(p), link => link?.endsWith(`Job ${again.job_id}`), 'the image of the new job')
  await until(() => p.selected(), n => n === 1, 'its match is selected')
  await p.key('Delete')
  await p.saved()
  assert.equal(await shapes(again), 0)
  assert.equal(await shapes(one), 3)
  // The page of the job has the same, and its edits are there in the set
  await p.page.evaluate(() => [...document.querySelectorAll('main a')].find(({ innerText }) => /Job \d+/.test(innerText)).click())
  await until(() => address(p).searchParams.get('jobId'), job => job?.replaceAll('"', '') === String(again.job_id), 'the page of the job')
  await until(() => p.header(), h => h?.images === 1 && h.annotations === 0, 'the image of the job')
})

test('a job that cannot be saved holds up no other, and keeps its edits', async ({ p, fixture }) => {
  const { one, two, label } = fixture
  await annotateAll(p, fixture)
  let isDown = true
  await p.page.setRequestInterception(true)
  p.page.on('request', request => {
    if (isDown && request.method() === 'POST' && request.url().includes(`/jobs/${one.job_id}/annotations/sync`)) return void request.respond({ status: 503, headers: { 'Access-Control-Allow-Origin': base, 'Access-Control-Allow-Credentials': 'true' }, contentType: 'application/json', body: '{"message":"Simulated failure"}' })
    void request.continue()
  })
  for (const number of [1, 2, 3]) {
    await shown(p, number)
    await until(() => p.selected(), n => n > 0, 'the matches are selected')
    await p.key('Delete')
    await p.key('f')
  }
  await until(() => labelled(two, label), n => n === 0, 'the other job is saved')
  await has(p, 'Save failed')
  assert.equal(await labelled(one, label), 2)
  await p.clickButton('Save failed')
  await has(p, `Job ${one.job_id}: Simulated failure`)
  await shot(p, 'set-save-failed')
  await p.key('Escape')
  await p.clickButton('Back to Explore')
  await has(p, 'Unsaved')
  await p.clickButton('Stay on Page')
  isDown = false
  await p.clickButton('Sync now')
  await p.saved()
  assert.equal(await labelled(one, label), 0)
})

test('an approved job can only be looked at, and the next image can be edited', async ({ p, fixture }) => {
  const { one, two, again, label } = fixture
  await api.call(`/jobs/${again.job_id}/start`, { method: 'POST' })
  await api.call(`/jobs/${again.job_id}/complete`, { method: 'POST' })
  await post(`/jobs/${again.job_id}/approve`, { is_approved: true })
  await annotateAll(p, fixture)
  for (const number of [1, 2, 3]) {
    const id = await shown(p, number)
    await until(() => p.selected(), n => n > 0, 'the matches are selected')
    await p.key('Delete')
    if (id === again.id) {
      await has(p, 'Approved')
      await has(p, '1 match')
      await shot(p, 'set-approved')
    } else await has(p, 'None of')
    await p.key('f')
  }
  await p.saved()
  assert.deepEqual(await Promise.all([one, two, again].map(image => labelled(image, label))), [0, 0, 1])
}, { start: { user: 'annotator1@example.com' } })

test('selected images make a set, and more can be added to it', async ({ p, fixture }) => {
  await explore(p)
  await filterBy(p, fixture.name)
  await has(p, '2 images match')
  const tile = async index => {
    const box = await (await p.page.waitForSelector(`[data-index="${index}"]`)).boundingBox()
    await p.page.mouse.click(box.x + box.width / 2, box.y + box.height / 4)
  }
  await tile(0)
  await has(p, '1 image selected')
  await shot(p, 'explore-selection')
  await press(p, 'Annotate')
  const explorer = await toSetTab(p)
  const { images } = await until(() => p.header(), h => h?.images > 0, 'the set')
  await until(() => p.selected(), n => n > 0, 'the matches are selected')
  // The tab of the set stays open meanwhile, and gets what is added
  const setTab = p.page
  p.page = explorer
  await p.page.bringToFront()
  await openSet(p, images)
  await p.page.keyboard.press('Escape')
  await tile(0)
  await has(p, '1 image selected')
  await openSet(p, images)
  await press(p, `Add to set (${images})`)
  await has(p, 'Already in the set')
  await p.page.keyboard.press('Escape')
  await tile(1)
  await has(p, '1 image selected')
  await press(p, `Add to set (${images})`)
  await has(p, `${plural(3 - images)} added, 3 in the set`)
  await shot(p, 'set-added')
  await openSet(p, 3)
  // Twice before the server answered, as with a double-click
  await p.page.evaluate(() => {
    const undo = [...document.querySelectorAll('[aria-label="Added to the set"] button')].find(({ innerText }) => innerText.trim() === 'Undo')
    undo.click()
    undo.click()
  })
  await has(p, `Taken back, ${images} in the set`)
  await wait(400)
  assert.ok(!(await p.text()).includes('Nothing was taken back'), 'the second press is no mistake')
  await openSet(p, images)
  await tile(1)
  await press(p, `Add to set (${images})`)
  await has(p, `${plural(3 - images)} added, 3 in the set`)
  await p.page.evaluate(() => [...document.querySelectorAll('[aria-label="Added to the set"] button')].find(({ innerText }) => innerText.trim() === 'Open set').click())
  await toSetTab(p)
  assert.equal(p.page, setTab, 'a second tab with the same set')
  // It goes to another address, and cannot be asked meanwhile
  await until(() => p.header().catch(() => null), h => h?.number === images + 1 && h.images === 3, 'the image that was added')
})

test('what was added is said once, and undo leaves the set in the archive', async ({ p, fixture }) => {
  await explore(p)
  await filterBy(p, fixture.name)
  await has(p, '2 images match')
  const tile = async index => {
    const box = await (await p.page.waitForSelector(`[data-index="${index}"]`)).boundingBox()
    await p.page.mouse.click(box.x + box.width / 2, box.y + box.height / 4)
    await has(p, '1 image selected')
  }
  const report = () => p.page.$('[aria-label="Added to the set"]')
  await tile(0)
  await press(p, 'Annotate')
  const explorer = await toSetTab(p)
  const { images } = await until(() => p.header(), h => h?.images > 0, 'the set')
  const setTab = p.page
  p.page = explorer
  await p.page.bringToFront()
  await openSet(p, images)
  await p.page.keyboard.press('Escape')
  await tile(1)
  await press(p, `Add to set (${images})`)
  await has(p, 'added, 3 in the set')
  await tile(0)
  await p.page.keyboard.press('Escape')
  await until(() => p.page.$('[aria-label="Selected images"]'), bar => !bar, 'nothing is selected')
  assert.equal(await report(), null, 'the old report is back')

  // The tab of the set went to another site, which hides its address
  await Promise.all([setTab.waitForNavigation(), setTab.evaluate(url => { location.href = url }, `${api.url}/health`)])
  await p.page.bringToFront()
  await (await openSet(p, 3)).click()
  await until(() => setTab.url(), url => url.includes('/annotation'), 'the tab is at the set again')
  await setTab.close()
  await p.page.bringToFront()

  // A new set takes the other image, goes to the archive, and stays there when the image is taken back
  await tile(0)
  await press(p, 'Annotate')
  await openSet(p, images)
  const other = await until(async () => (await p.context.pages()).find(page => page !== explorer && page.url().includes('/annotation')), Boolean, 'the tab of the new set')
  await other.close()
  await p.page.bringToFront()
  await p.page.keyboard.press('Escape')
  await tile(1)
  await press(p, `Add to set (${images})`)
  await has(p, 'added, 3 in the set')
  await p.page.click('[aria-label="All temporary sets"]')
  const own = `of ${fixture.name}`
  await until(() => rowsOf(p, fixture), ({ length }) => length === 2, 'both sets')
  await p.page.evaluate(own => [...document.querySelectorAll('[aria-label="Temporary sets"] button')].find(({ ariaLabel }) => ariaLabel?.startsWith('Archive ') && ariaLabel.includes(own)).click(), own)
  await until(() => rowsOf(p, fixture), rows => rows.some(row => row.startsWith('archive')), 'one in the archive')
  await p.page.evaluate(() => [...document.querySelectorAll('[aria-label="Added to the set"] button')].find(({ innerText }) => innerText.trim() === 'Undo').click())
  await has(p, `Taken back, ${images} in the set`)
  assert.ok((await rowsOf(p, fixture)).some(row => row.startsWith('archive')), 'the set is still in the archive')
})

test('each Annotate makes a set of its own, which the list opens, archives, brings back and deletes', async ({ p, fixture }) => {
  await annotateAll(p, fixture)
  await shown(p, 1)
  const first = p.page
  p.page = p.explore
  await p.page.bringToFront()
  await p.page.click('[data-index="0"]')
  await p.page.keyboard.press('Escape')
  const box = await (await p.page.waitForSelector('[data-index="0"]')).boundingBox()
  await p.page.mouse.click(box.x + box.width / 2, box.y + box.height / 4)
  await has(p, '1 image selected')
  await press(p, 'Annotate')
  const name = '1 selected image of'
  const second = await until(async () => (await p.context.pages()).find(page => page !== first && page !== p.explore && page.url().includes('/annotation')), Boolean, 'a second tab')
  await p.page.bringToFront()
  const list = () => openList(p), rows = () => rowsOf(p, fixture)
  await list()
  await until(rows, now => now.length === 2 && now[0].startsWith(name) && !now[1].startsWith('archive'), 'both sets, the newest first')
  await shot(p, 'set-list')
  const act = action => p.page.evaluate((action, name) => [...document.querySelectorAll('[aria-label="Temporary sets"] button')].find(button => button.ariaLabel?.startsWith(`${action} ${name}`)).click(), action, `${name} ${fixture.name}`)
  await act('Archive')
  await until(rows, now => now.length === 2 && now[1].startsWith(`archive: ${name}`), 'the second one in the archive')
  await shot(p, 'set-list-archive')
  await act('Bring')
  await until(rows, now => now[0].startsWith(name), 'it is back')
  await act('Delete')
  await has(p, 'Only this list goes, for everybody in the project')
  await shot(p, 'set-delete')
  await press(p, 'Delete the list')
  await until(rows, now => now.length === 1, 'one set is left')
  await answered(p)
  await p.page.keyboard.press('Escape')
  await second.close()
  // The other one is as it was
  p.page = first
  await p.page.bringToFront()
  await p.page.reload({ waitUntil: 'domcontentloaded' })
  await shown(p, 1)
})

test('a set says that it is temporary', async ({ p, fixture }) => {
  await annotateAll(p, fixture)
  await has(p, 'Temporary set')
  await has(p, '14 days left')
  await until(() => p.page.title(), title => title.startsWith('Temporary set (3)'), 'the name of the tab')
  await shown(p, 1)
})

test('a set is finished only after a yes, which can mark its images as good', async ({ p, fixture }) => {
  const verdicts = async () => (await api.call(`/projects/${PROJECT}/explore?labels=${fixture.label}&page_size=10`)).images.map(({ review_state }) => review_state ?? null)
  await annotateAll(p, fixture)
  await shown(p, 1)
  await until(() => p.selected(), n => n > 0, 'the matches are selected')
  await p.clickButton('Finish set')
  await has(p, 'You opened 1 of 3 images.')
  await shot(p, 'set-finish-early')
  await press(p, 'Open the next one')
  await shown(p, 2)
  await p.key('f')
  await shown(p, 3)
  await until(() => p.selected(), n => n > 0, 'the matches are selected')
  await p.key('f')
  await has(p, 'That was the last image')
  await has(p, 'You opened all 3 images.')
  await has(p, 'Mark 2 images as good')
  assert.deepEqual(await verdicts(), [null, null], 'nothing happens before the yes')
  await shot(p, 'set-finish')
  await p.page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find(({ innerText }) => innerText.trim() === 'Finish set').click())
  await has(p, 'The set is finished')
  await has(p, '2 images are marked as good.')
  await shot(p, 'set-finished')
  assert.deepEqual(await verdicts(), ['good', 'good'])
  // It closes this tab, sometimes before the pointer is let go
  await press(p, 'Back to Explore').catch(error => { if (!/Target closed|Session closed/.test(error.message)) throw error })
  await toExplore(p)
  await until(() => p.text(), text => text.includes('2 images match'), 'Explore')
  await openList(p)
  await until(() => rowsOf(p, fixture), rows => rows.length === 1 && rows[0].startsWith('archive'), 'the set is in the archive')
})

test('selected objects make a set of their images', async ({ p, fixture }) => {
  await open(`/dashboard/projects/${PROJECT}?tab=explore&show=objects`)(p)
  await filterBy(p, fixture.name)
  await has(p, '4 objects in 2 images')
  await p.page.waitForSelector('[data-object="3"]')
  const box = async index => {
    const tile = await p.page.$(`[data-index="${index}"] [data-picture]`)
    return tile.boundingBox()
  }
  const first = await box(0), last = await box(3)
  await p.page.mouse.click(first.x + first.width / 2, first.y + first.height / 4)
  await has(p, '1 object selected')
  await p.page.mouse.click(first.x + first.width / 2, first.y + first.height / 4)
  await until(() => p.page.$('[aria-label="Selected objects"]'), bar => !bar, 'a second press lets go')
  await p.page.mouse.move(first.x + first.width / 2, first.y + first.height / 4)
  await p.page.mouse.down()
  await p.page.mouse.move(last.x + last.width / 2, last.y + last.height / 4, { steps: 8 })
  await has(p, '4 objects selected')
  await p.page.mouse.up()
  await shot(p, 'objects-selected')
  await p.page.keyboard.press('Escape')
  await until(() => p.page.$('[aria-label="Selected objects"]'), bar => !bar, 'Escape lets go')
  await p.page.focus('[data-select-object="0"]')
  await p.page.keyboard.press('Space')
  await has(p, '1 object selected')
  await p.page.keyboard.down('Control')
  await p.page.keyboard.press('a')
  await p.page.keyboard.up('Control')
  await has(p, '4 objects selected')
  await press(p, 'Annotate')
  await toSetTab(p)
  await shown(p, 1)
  await until(() => p.selected(), n => n > 0, 'the chosen objects are selected')
  await p.clickButton('Back to Explore')
  await toExplore(p)
  await p.page.keyboard.press('Escape')
  await until(() => address(p).searchParams.get('show'), show => show === 'objects', 'the objects')
  // The lower half opens
  await p.page.waitForSelector('[data-object="0"] img, [data-index="0"] img')
  const again = await box(0)
  await p.page.mouse.click(again.x + again.width / 2, again.y + again.height * 0.75)
  await p.page.waitForSelector('[role=dialog]')
})

test('the next image zooms to its matches, when that is wanted', async ({ p, fixture }) => {
  await annotateAll(p, fixture)
  await shown(p, 1)
  const zoom = async () => +(await p.text()).match(/(\d+)%/)[1]
  await until(() => p.selected(), n => n > 0, 'the matches are selected')
  const fitted = await zoom()
  await p.page.click('#zoom-to-matches')
  await until(zoom, now => now > fitted, 'the canvas comes closer')
  await shot(p, 'set-zoomed')
  await p.clickButton('Zoom to fit').catch(() => p.key('0'))
  await p.key('f')
  await shown(p, 2)
  await until(() => p.selected(), n => n > 0, 'the matches are selected')
  await until(zoom, now => now > fitted, 'the canvas comes closer on the next image')
  await shot(p, 'set-zoomed-next')
  await p.page.click('#zoom-to-matches')
  await until(zoom, now => now === fitted, 'the whole image is back')
})

test('the arrow keys go through the set, and move a shape only after somebody took hold of it', async ({ p, fixture: { one, ...fixture } }) => {
  await annotateAll(p, fixture)
  await shown(p, 1)
  await until(() => p.selected(), n => n > 0, 'the matches are selected')
  const places = async () => JSON.stringify((await api.stored(one)).map(({ x, y }) => [x, y]).sort())
  const before = await places()
  // Moving the picture is not taking hold of a shape
  const { x, y } = await p.page.$eval('[role="application"]', element => { const box = element.getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2 } })
  await p.page.mouse.move(x, y)
  await p.page.keyboard.down('Space')
  await p.page.mouse.down()
  await p.page.mouse.move(x + 60, y + 40, { steps: 4 })
  await p.page.mouse.up()
  await p.page.keyboard.up('Space')
  await p.page.mouse.click(x, y, { button: 'middle' })
  assert.ok(await p.selected() > 0, 'the matches are still selected')
  await p.key('ArrowDown')
  await p.key('ArrowRight')
  await shown(p, 2)
  await p.key('ArrowLeft')
  await shown(p, 1)
  await until(() => p.selected(), n => n > 0, 'the matches are selected again')
  // Nor is it to let the bar select the matches again
  p.image = one
  await p.click(8, 8)
  await until(() => p.selected(), n => n === 0, 'nothing is selected')
  await press(p, '2 matches')
  await until(() => p.selected(), n => n > 0, 'the bar selected the matches')
  await p.key('ArrowRight')
  await shown(p, 2)
  await p.key('ArrowLeft')
  await shown(p, 1)
  await wait(1500)
  assert.equal(await places(), before, 'no key moved a shape')
  await p.key('0')
  p.image = one
  await p.click(300, 400)
  await until(() => p.selected(), n => n === 1, 'the one that was clicked is selected')
  await p.key('ArrowRight')
  await shown(p, 1)
  await until(places, now => now !== before, 'the clicked shape moved')
})

test('an arrow key does not throw away a shape that is being drawn', async ({ p, fixture: { one, ...fixture } }) => {
  await annotateAll(p, fixture)
  await shown(p, 1)
  await until(() => p.selected(), n => n > 0, 'the matches are selected')
  const before = (await api.stored(one)).length
  p.image = one
  await p.key('p')
  for (const [x, y] of [[20, 20], [80, 20], [80, 80]]) await p.click(x, y)
  await p.key('ArrowRight')
  await wait(300)
  await shown(p, 1)
  await p.key('Enter')
  await until(async () => (await api.stored(one)).length, count => count === before + 1, 'the polygon is stored')
  await p.key('ArrowDown')
  await shown(p, 1)
})

test('the polygons of a set are simplified in every job, and get their points back', async ({ p, fixture }) => {
  const { label, images } = fixture
  const circle = Array.from({ length: 200 }, (_, i) => [900 + 300 * Math.cos(i * Math.PI / 100), 500 + 300 * Math.sin(i * Math.PI / 100)])
  for (const image of images) await api.reset(image.job_id, image, [{ type: 'polygon', labelId: label, points: circle }])
  const points = () => Promise.all(images.map(async image => (await api.stored(image))[0].points.length))
  await annotateAll(p, fixture)
  await shown(p, 1)
  await until(() => p.header(), header => header?.annotations === 1, 'the polygon of the first image')
  await p.clickButton('Take points out')
  await has(p, 'This set')
  await p.page.evaluate(() => [...document.querySelectorAll('[role=dialog] [role=radio]')].find(({ innerText }) => innerText.trim() === 'This set').click())
  await has(p, '600 points in 3 polygons on 3 images')
  await shot(p, 'set-simplify')
  await p.clickButton('Simplify 3 polygons', '[role=dialog]')
  await has(p, 'Polygons simplified')
  assert.ok((await points()).every(n => n > 8 && n < 60), `${await points()} points`)
  await p.clickButton('Undo', '[role=dialog]')
  await has(p, 'The points are back')
  assert.deepEqual(await points(), [200, 200, 200])
})

/** Somebody else in the project, in a browser of their own. */
async function colleague(p, role, name = 'Budi') {
  const person = await makePerson(role, name)
  p.colleagues = [...(p.colleagues ?? []), person]
  const other = new AnnotationPage(p.browser, base, api)
  await other.start({ user: person.user })
  p.others = [...(p.others ?? []), other]
  return Object.assign(other, { person })
}

test('a colleague sees the set, adds to it and works in it, and only who made it ends it', async ({ p, fixture }) => {
  await annotateAll(p, fixture)
  await shown(p, 1)
  const explorer = p.explore
  const other = await colleague(p, 'annotator')
  await explore(other)
  await openList(other)
  await until(() => rowsOf(other, fixture), rows => rows.length === 1, 'the set of the other person')
  await has(other, `Made by ${p.person.name}`)
  assert.equal(await other.page.evaluate(name => [...document.querySelectorAll('[aria-label="Temporary sets"] button')].filter(({ ariaLabel }) => /^(Archive|Delete) /.test(ariaLabel ?? '') && ariaLabel.includes(name)).length, fixture.name), 0, 'it is not theirs to end')
  await shot(other, 'set-list-colleague')
  await other.page.evaluate(name => [...document.querySelectorAll('[aria-label="Temporary sets"] button')].find(({ ariaLabel }) => ariaLabel === `Open ${name}`).click(), fixture.name)
  await toSetTab(other)
  await shown(other, 1)
  assert.equal(await other.page.$('[aria-label="Finish set"]'), null, 'nor to finish')
  await shot(other, 'set-colleague')
  for (const number of [2, 3]) {
    await other.key('f')
    await shown(other, number)
  }
  await other.key('f')
  await has(other, 'That was the last image')

  // What each opened is their own
  p.page = explorer
  await p.page.bringToFront()
  await openList(p)
  await until(() => p.text(), text => /3 images, you opened 1/.test(text), 'only what this person opened')
  await p.page.keyboard.press('Escape')
})

test('two people on one image keep the changes of both', async ({ p, fixture }) => {
  await annotateAll(p, fixture)
  const id = await shown(p, 1)
  const image = fixture.images.find(image => image.id === id)
  await until(() => p.selected(), n => n > 0, 'the matches are selected')
  const other = await colleague(p, 'annotator')
  await other.page.goto(p.page.url(), { waitUntil: 'domcontentloaded' })
  await shown(other, 1)
  await until(() => other.selected(), n => n > 0, 'the matches are selected')
  const before = await shapes(image)
  other.image = image
  await other.key('p')
  for (const [x, y] of [[20, 20], [80, 20], [80, 80]]) await other.click(x, y)
  await other.key('Enter')
  await until(() => shapes(image), count => count === before + 1, 'the new shape of one')
  await p.page.bringToFront()
  await p.key('Delete')
  await p.saved()
  assert.equal(await labelled(image, fixture.label), 0, 'what the other one deleted')
  assert.ok(await shapes(image) >= 1, 'and the new shape is still there')
})

test('somebody who may only look sees the sets and can change none', async ({ p, fixture }) => {
  await annotateAll(p, fixture)
  await shown(p, 1)
  const other = await colleague(p, 'viewer', 'Vera')
  await explore(other)
  await filterBy(other, fixture.name)
  await has(other, '2 images match')
  await openList(other)
  await until(() => rowsOf(other, fixture), rows => rows.length === 1, 'the set')
  assert.ok(!(await other.text()).includes('Annotate 2 images'))
  await other.page.evaluate(name => [...document.querySelectorAll('[aria-label="Temporary sets"] button')].find(({ ariaLabel }) => ariaLabel === `Open ${name}`).click(), fixture.name)
  await toSetTab(other)
  await shown(other, 1)
  await has(other, 'Read only')
})

test('a page of a set that nobody looks at loads what somebody added', async ({ p, fixture }) => {
  await explore(p)
  await filterBy(p, fixture.name)
  await has(p, '2 images match')
  const box = async index => (await p.page.waitForSelector(`[data-index="${index}"]`)).boundingBox()
  const first = await box(0), second = await box(1)
  await p.page.mouse.click(first.x + first.width / 2, first.y + first.height / 4)
  await press(p, 'Annotate')
  const explorer = await toSetTab(p)
  const { images } = await until(() => p.header(), h => h?.images > 0, 'the set')
  const setTab = p.page
  p.page = explorer
  await p.page.bringToFront()
  await openSet(p, images)
  await p.page.keyboard.press('Escape')
  await p.page.mouse.click(second.x + second.width / 2, second.y + second.height / 4)
  await press(p, `Add to set (${images})`)
  await has(p, 'added, 3 in the set')
  p.page = setTab
  await until(() => p.header().catch(() => null).then(async header => header?.images === 3 || (await p.text().catch(() => '')).includes('Somebody changed the images')), Boolean, 'the images that were added, or word of them')
})

test('sets that were only in this browser move to the project', async ({ p, fixture: { one, two, name } }) => {
  const now = Date.now()
  await p.page.evaluate((key, value, openedKey, opened) => { localStorage.setItem(key, value); localStorage.setItem(openedKey, opened) }, `annotate-set:p${PROJECT}-old`, JSON.stringify({
    id: `p${PROJECT}-old`, projectId: String(PROJECT), name: `old ${name}`, why: 'small', createdAt: now, added: 0, explore: { tab: 'explore' }, leftOut: { withoutJob: 0, overLimit: 0 },
    entries: [{ jobImageId: two.id, matches: [] }, { jobImageId: one.id, matches: [(await api.stored(one))[0].id] }],
  }), `annotate-set-opened:p${PROJECT}-old`, JSON.stringify([one.id]))
  // All of its images are deleted, which must not hold up the one after it
  await p.page.evaluate((key, value) => localStorage.setItem(key, value), `annotate-set:p${PROJECT}-empty`, JSON.stringify({
    id: `p${PROJECT}-empty`, projectId: String(PROJECT), name: `empty ${name}`, why: '', createdAt: now - 1000, added: 0, explore: {}, leftOut: { withoutJob: 0, overLimit: 0 },
    entries: [{ jobImageId: '00000000-0000-4000-8000-000000000000', matches: [] }],
  }))
  await explore(p)
  await openList(p)
  await has(p, '2 sets from before are only in this browser')
  await shot(p, 'set-move')
  await press(p, 'Move to the project')
  await until(() => rowsOf(p, { name: `old ${name}` }), rows => rows.length === 1, 'the set in the list of the project')
  await has(p, '2 images, you opened 1')
  assert.deepEqual(await p.page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('annotate-set'))), [`annotate-set:p${PROJECT}-empty`], 'only the one without images is left')
  await has(p, `“empty ${name}” was not moved completely`)
})

test('a set that is gone says so and leads back', async ({ p }) => {
  await open('/annotation?setId=p1-gone')(p)
  await has(p, 'This set could not be opened')
  await shot(p, 'set-gone')
  await press(p, 'Back to Explore')
  await until(() => address(p).pathname, path => path === `/dashboard/projects/${PROJECT}`, 'Explore')
}, { noFixture: true })

/** The circle in the list: ticks that are filled, and the words beside it. */
const roomOf = p => p.page.$eval('[aria-label="Temporary sets"] [title^="Temporary sets of this project"]', room => ({ ticks: room.querySelectorAll('line:not(.text-track)').length, words: room.innerText.replace(/\s+/g, ' ').trim() }))
const setsNow = () => api.call(`/projects/${PROJECT}/sets`)

// Every other test makes sets too, so nobody may be stopped by a low limit
test('the list says how full it is, and a maintainer changes the limit, and archives and deletes several', async ({ p, fixture }) => {
  const make = (name, image) => post(`/projects/${PROJECT}/sets`, { name: `${name} ${fixture.name}`, request: { job_image_ids: [image.id] } })
  const sets = []
  for (const name of ['first', 'second', 'third']) sets.push(await make(name, fixture.one))
  await api.call(`/projects/${PROJECT}/sets/${sets[0].id}`, { method: 'PATCH', body: JSON.stringify({ is_archived: true }) })
  const count = (await setsNow()).sets.length
  const type = async words => {
    await p.page.$eval('[aria-label="Temporary sets"] form input', field => { field.focus(); field.select() })
    await p.page.keyboard.type(words)
  }
  try {
    await explore(p)
    await openList(p)
    await until(() => roomOf(p), ({ ticks, words }) => words === `${count} / 200` && ticks === Math.max(1, Math.floor(count / 200 * 24)), 'the circle with the numbers')
    await shot(p, 'sets-room')

    await press(p, 'Change the limit')
    await type('1001')
    await has(p, 'Enter a number from 1 to 1,000')
    await type('600')
    await has(p, 'with 600 sets 3 times as much as with 200')
    await shot(p, 'sets-limit-high')
    await type(String(count))
    await has(p, `until there are fewer than ${count}`)
    await shot(p, 'sets-limit-low')
    await press(p, 'Save')
    await until(() => roomOf(p), ({ ticks, words }) => ticks === 24 && words === `${count} / ${count} Full`, 'the full circle')
    await shot(p, 'sets-full')
    await assert.rejects(make('one more', fixture.two), /full/)

    const tick = name => p.page.evaluate(name => document.querySelector(`[aria-label="Choose ${name}"]`).click(), name)
    await tick(`first ${fixture.name}`)
    await tick(`second ${fixture.name}`)
    await has(p, '2 chosen')
    await shot(p, 'sets-choose')
    await press(p, 'Delete 2')
    await has(p, '1 of them is not in the archive')
    await has(p, '2 were made by other people')
    await shot(p, 'sets-delete-several')
    await press(p, 'Delete 2 lists')
    await until(setsNow, ({ sets }) => sets.length === count - 2, 'two fewer')
    await until(() => rowsOf(p, fixture), rows => rows.join() === `third ${fixture.name}`, 'the one that is left, in the list that stayed open')
    // There is room again
    sets.push(await make('one more', fixture.two))
    await answered(p)
    // For a moment after the question is gone, Escape still belongs to it
    await until(async () => {
      await p.page.keyboard.press('Escape')
      return p.page.$('[aria-label="Temporary sets"]')
    }, menu => menu === null, 'the list closed')
    await openList(p)
    await until(() => rowsOf(p, fixture), rows => rows.length === 2, 'the new one')
    await tick(`third ${fixture.name}`)
    await tick(`one more ${fixture.name}`)
    await press(p, 'Archive')
    await until(() => rowsOf(p, fixture), rows => rows.length === 2 && rows.every(row => row.startsWith('archive')), 'both in the archive')
    assert.ok(!(await p.text()).includes(' chosen'), 'nothing is chosen any more')

    const other = await colleague(p, 'annotator')
    await explore(other)
    await openList(other)
    await until(() => rowsOf(other, fixture), rows => rows.length === 2, 'the list of an annotator')
    const text = await other.text()
    assert.ok(!text.includes('Change the limit') && !text.includes('Delete whole archive') && !text.includes('Delete all of yours'), 'nothing of theirs to delete, and no limit to change')
    assert.equal(await other.page.$('[aria-label="Temporary sets"] input[type=checkbox]'), null, 'nothing to choose either')
  } finally {
    await api.call(`/projects/${PROJECT}/sets/limit`, { method: 'PUT', body: JSON.stringify({ limit: 200 }) })
    await post(`/projects/${PROJECT}/sets/delete`, { set_ids: sets.map(({ id }) => id) })
  }
}, { alone: true })

async function run({ name, run, start, noFixture }, browser) {
  const p = new AnnotationPage(browser, base, api)
  let fixture = null
  try {
    if (!noFixture) fixture = await makeFixture()
    p.person = start?.user ? null : await makePerson('maintainer', 'Mara')
    await p.start(p.person ? { ...start, user: p.person.user } : start)
    await run({ p, fixture })
    assert.deepEqual(p.problems, [])
    console.log(`PASS ${name}`)
    return true
  } catch (error) {
    if (shots) await p.page?.screenshot({ path: `${shots}/failed-${name.slice(0, 30).replace(/\W+/g, '-')}.png` }).catch(() => {})
    console.log(`FAIL ${name}\n     ${error.message}\n     ${p.notes.slice(-6).join('\n     ')}`)
    return false
  } finally {
    for (const other of p.others ?? []) await other.close().catch(() => {})
    await p.close().catch(() => {})
    for (const person of [p.person, ...(p.colleagues ?? [])]) if (person) await api.call(`/projects/${PROJECT}/members/${person.member}`, { method: 'DELETE' }).catch(() => {})
    // The other scripts count the labels of the project
    if (fixture) await api.call(`/projects/${PROJECT}/labels/${fixture.label}`, { method: 'DELETE' }).catch(() => {})
  }
}

const wanted = tests.filter(({ name }) => name.includes(only))
const failed = await runAll(wanted, { workers: +arg('workers', '4'), launch, run })
console.log(`${wanted.length - failed} of ${wanted.length} passed`)
process.exit(failed ? 1 : 0)
