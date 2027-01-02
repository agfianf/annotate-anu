// Checks the pages around the canvas in a real browser, against a stack seeded by apps/api-core/bench/seed_realistic.py, such as the one of tests/stack.sh. It writes nothing, so the checks run several at a time: states that need a fresh install or a failing server are made by answering the browser's own requests.
//
//   node tests/page-journeys.mjs --base http://localhost:28743 --api http://localhost:28753 [--only "part of a name"] [--workers 8]
import { readFileSync } from 'node:fs'
import { choose, offered } from './choose.mjs'
import { arg, launch, wait } from './annotation-driver.mjs'
import { PASSWORD, newSession, remember, runAll } from './parallel.mjs'

const base = arg('base', 'http://localhost:28743')
const api = arg('api', 'http://localhost:28753')
const only = arg('only', '')
const checks = []

const assert = (condition, message) => { if (!condition) throw new Error(message) }
const until = (page, condition, message, ...args) =>
  page.waitForFunction(condition, { timeout: 15000 }, ...args).catch(() => { throw new Error(message) })
const text = (page, expected) => until(page, value => document.body.innerText.includes(value), `"${expected}" did not appear`, expected)
const click = async (page, name) => {
  const handle = await page.waitForFunction(value => [...document.querySelectorAll('button, a')].find(element =>
    element.getClientRects().length && (element.innerText.trim().startsWith(value) || element.getAttribute('aria-label') === value)), { timeout: 15000 }, name)
    .catch(() => { throw new Error(`No control named "${name}"`) })
  await handle.asElement().click()
}

/** Answer the requests whose address contains one of the keys: with a status, with { status, body }, or never while that is 'waiting'. */
async function answer(page, replies) {
  page.removeAllListeners('request')
  await page.setRequestInterception(true)
  page.on('request', request => {
    const key = Object.keys(replies).find(part => request.url().includes(part))
    if (!key || request.method() === 'OPTIONS') return request.continue()
    const reply = replies[key]
    if (reply === 'unreachable') return request.abort('connectionrefused')
    if (reply === 'waiting') return undefined
    return request.respond({
      status: reply.status ?? reply,
      headers: { 'Access-Control-Allow-Origin': base, 'Access-Control-Allow-Credentials': 'true' },
      contentType: 'application/json',
      body: JSON.stringify(reply.body ?? { success: false, message: 'Simulated failure', data: null }),
    })
  })
}

/** A check runs in a session of its own, signed in as the given account or as nobody, and starts on the dashboard. */
const check = (name, { as, width = 1440, height = 900 }, body) => checks.push({ name, as, width, height, body })

async function run({ name, as, width, height, body }, browser) {
  const context = await browser.createBrowserContext()
  const page = await context.newPage()
  const crashes = []
  page.on('pageerror', error => crashes.push(error.message))
  await page.setViewport({ width, height })
  try {
    if (as) {
      await remember(page, base, await newSession(api, as))
      await page.goto(`${base}/dashboard`, { waitUntil: 'domcontentloaded' })
      await until(page, () => document.querySelector('main'), `${as} is not signed in`)
    }
    await body(page)
    assert(crashes.length === 0, `The page threw: ${crashes[0]}`)
    console.log(`PASS ${name}`)
    return true
  } catch (error) {
    console.log(`FAIL ${name}\n     ${error.message}`)
    return false
  } finally {
    await context.close()
  }
}

const ADMIN = { as: 'admin@example.com' }
const ANNOTATOR = { as: 'annotator1@example.com' }
const NOBODY = {}
const EXPLORE = `${base}/dashboard/projects/1?tab=explore`

check('a browser tab is named after its page', ADMIN, async page => {
  const named = (pattern, what) => until(page, source => new RegExp(source).test(document.title), `The tab of ${what} has another name`, pattern)
  await named('^Home$', 'Home')
  for (const [path, title] of [['projects', 'Projects'], ['files', 'Files'], ['storage', 'Buckets'], ['qc', 'Quality'], ['models', 'Models'], ['admin', 'Users'], ['profile', 'Profile'], ['import-cvat', 'Import from CVAT']]) {
    await page.goto(`${base}/dashboard/${path}`, { waitUntil: 'domcontentloaded' })
    await named(`^${title}$`, title)
  }
  await page.goto(`${base}/dashboard/projects/1?tab=tasks`, { waitUntil: 'domcontentloaded' })
  await named('^Tasks · .+', 'the tasks')
  // Without loading the page again
  await click(page, 'Versions')
  await named('^Versions · .+', 'the versions')
  await page.goto(`${base}/dashboard/projects/1/tasks/1`, { waitUntil: 'domcontentloaded' })
  await named('^Jobs · .+', 'the jobs')
  await page.goto(`${base}/annotation?jobId=1`, { waitUntil: 'domcontentloaded' })
  await named('^Job 1 · .+', 'a job')
  await page.goto(`${base}/annotation`, { waitUntil: 'domcontentloaded' })
  await named('^Annotate$', 'the images of this browser')
  await page.goto(`${base}/no-such-page`, { waitUntil: 'domcontentloaded' })
  await named('^Page not found$', 'a wrong address')
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' })
  await named('^AnnotateANU$', 'the front page')
})

check('a new install leads from sign-in to the first account', NOBODY, async page => {
  await answer(page, { 'first-user-check': { status: 200, body: { success: true, message: 'ok', data: { is_first_user: true } } } })
  await page.goto(`${base}/login`)
  await until(page, () => location.pathname === '/register', 'The sign-in page did not lead to the first account')
})

check('signing in works while the check for a new install fails', NOBODY, async page => {
  await answer(page, { 'first-user-check': 500 })
  await page.goto(`${base}/login`, { waitUntil: 'networkidle2' })
  await page.type('#email', ADMIN.as)
  await page.type('#password', PASSWORD)
  await page.keyboard.press('Enter')
  await until(page, () => location.pathname === '/dashboard', 'Could not sign in')
})

check('a wrong password is explained and keeps what was typed', NOBODY, async page => {
  await page.goto(`${base}/login`, { waitUntil: 'networkidle2' })
  await page.type('#email', ADMIN.as)
  await page.type('#password', 'not-the-password')
  await page.keyboard.press('Enter')
  await page.waitForSelector('[role=alert]', { timeout: 5000 })
  await wait(700)
  assert(await page.$('[role=alert]'), 'The message went away by itself')
  assert(await page.$eval('#email', input => input.value) === ADMIN.as, 'The email was lost')
})

check('an admin can open the users page by its address', ADMIN, async page => {
  await page.goto(`${base}/dashboard/admin`)
  await text(page, 'annotator1@example.com')
  assert(new URL(page.url()).pathname === '/dashboard/admin', 'The admin was sent away')
})

check('an annotator is kept out of the users page', ANNOTATOR, async page => {
  await page.goto(`${base}/dashboard/admin`)
  await until(page, () => location.pathname === '/dashboard', 'The annotator stayed')
})

check('a session outlives an API that is down, and the page offers a retry', ADMIN, async page => {
  await answer(page, { '/api/v1/': 'unreachable' })
  await page.goto(`${base}/dashboard/projects`)
  await text(page, 'Try again')
  assert(new URL(page.url()).pathname === '/dashboard/projects', 'The person was signed out')
  await answer(page, {})
  await click(page, 'Try again')
  await text(page, 'Project 20')
})

check('the overview has no empty figures', ADMIN, async page => {
  await text(page, 'PROGRESS')
  await page.waitForNetworkIdle()
  const dashes = await page.$$eval('main *', elements => elements.filter(e => !e.children.length && ['-', '–'].includes(e.textContent.trim())).length)
  assert(dashes === 0, `${dashes} figures show only a dash`)
})

check('the overview finds open jobs in an old project', ANNOTATOR, async page => {
  // Opening the job would start it, so its link is enough.
  await until(page, () => document.querySelector('main a[href^="/annotation?jobId="]'), 'No job is offered')
})

check('? opens the list of shortcuts', ADMIN, async page => {
  await page.goto(`${base}/annotation?jobId=1`)
  await page.waitForSelector('canvas', { timeout: 30000 })
  await wait(1000)
  await page.keyboard.down('Shift')
  await page.keyboard.press('?')
  await page.keyboard.up('Shift')
  await until(page, () => /shortcuts/i.test(document.querySelector('[role=dialog]')?.innerText ?? ''), 'No list of shortcuts opened')
})

check('messages still come and go after a visit to the canvas', ADMIN, async page => {
  await page.goto(EXPLORE)
  await click(page, 'Copy link')
  await until(page, () => document.querySelector('[role=status][aria-live]')?.innerText, 'No message before the visit')
  await page.evaluate(() => { history.pushState({}, '', '/annotation?jobId=1'); dispatchEvent(new PopStateEvent('popstate')) })
  await page.waitForSelector('canvas', { timeout: 30000 })
  await page.goBack()
  await click(page, 'Copy link')
  const messages = () => [...document.querySelectorAll('[role=status][aria-live]')].filter(e => /link|copy/i.test(e.innerText)).length
  await until(page, `(${messages})() > 0`, 'No message after the visit')
  await until(page, `(${messages})() === 0`, 'The message stayed on the screen')
})

check('a project opens on its overview and greets who looks', ADMIN, async page => {
  await page.goto(`${base}/dashboard/projects/1`)
  await text(page, 'Hi ')
  await page.waitForSelector('section[data-panel]', { timeout: 15000 })
  assert(await page.$$eval('main a[aria-current=page]', tabs => tabs.some(tab => /overview/i.test(tab.innerText))), 'Another tab is open')
})

for (const path of ['', '/projects', '/projects/1?tab=tasks', '/projects/1/tasks/1', '/models', '/admin', '/profile']) check(`the lines of /dashboard${path} can be seen`, ADMIN, async page => {
  await page.goto(`${base}/dashboard${path}`, { waitUntil: 'networkidle2' })
  await page.waitForSelector('main .border-rule', { timeout: 15000 }).catch(() => { throw new Error(`/dashboard${path} has no line`) })
  const lines = await page.$$eval('main .border-rule', elements => elements.map(element => {
    const style = getComputedStyle(element)
    return ['Top', 'Right', 'Bottom', 'Left'].some(side => parseFloat(style[`border${side}Width`]) >= 1 && style[`border${side}Color`] !== getComputedStyle(document.body).backgroundColor && !/, 0\)$/.test(style[`border${side}Color`]))
  }))
  assert(lines.some(Boolean), 'None of the lines has a width and a colour of its own')
})

for (const width of [1280, 1440]) {
  check(`the Explore toolbar is one row without overlaps at ${width} px`, { ...ADMIN, width }, async page => {
    await page.goto(EXPLORE)
    await page.waitForSelector('[data-image-id]')
    const { rows, overlaps, search } = await page.evaluate(() => {
      const row = document.querySelector('input[type=search]').closest('.flex-wrap')
      const boxes = [...row.querySelectorAll('button, select, input')].map(e => e.getBoundingClientRect()).filter(box => box.width > 0)
      const isApart = (a, b) => a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1
      const contains = (a, b) => a.left <= b.left && a.right >= b.right
      const hintSpace = input => {
        const style = getComputedStyle(input)
        const canvas = document.createElement('canvas').getContext('2d')
        canvas.font = style.font
        return Math.round(input.getBoundingClientRect().width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - canvas.measureText(input.placeholder).width)
      }
      return {
        rows: Math.max(...boxes.map(box => box.top)) - Math.min(...boxes.map(box => box.bottom)),
        overlaps: boxes.flatMap((a, i) => boxes.slice(i + 1).filter(b => !isApart(a, b) && !contains(a, b) && !contains(b, a))).length,
        search: hintSpace(document.querySelector('input[type=search]')),
      }
    })
    assert(rows < 0, 'The controls are on several rows')
    assert(overlaps === 0, `${overlaps} controls overlap`)
    assert(search >= 0, `The hint in the search field is cut off by ${-search} px`)
  })
}

check('file names on the tiles stay clear of the checkbox', ADMIN, async page => {
  await page.evaluate(() => localStorage.setItem('explore-visibility-1', JSON.stringify({ version: 3, metadata: { filename: { visible: true } } })))
  await page.goto(EXPLORE)
  // The two halves say the name too, as a tooltip
  await page.waitForSelector('[data-image-id] [title*="."]:not([data-tile-control])')
  const { names, covered } = await page.$$eval('[data-image-id]', tiles => {
    const pairs = tiles.flatMap(tile => {
      const name = tile.querySelector('[title*="."]:not([data-tile-control])')?.getBoundingClientRect()
      const box = tile.querySelector('[data-tile-control=select] ~ span[aria-hidden]')?.getBoundingClientRect()
      return name && box ? [{ name, box }] : []
    })
    return { names: pairs.length, covered: pairs.filter(({ name, box }) => name.left < box.right && name.right > box.left && name.top < box.bottom && name.bottom > box.top).length }
  })
  assert(names > 0, 'No tile shows a name beside a checkbox')
  assert(covered === 0, `${covered} names are covered`)
})

/** The middle of the upper or the lower half of a tile. */
const half = (page, index, which) => page.$eval(`[data-index="${index}"]`, (tile, share) => {
  const box = tile.getBoundingClientRect()
  return [box.left + box.width / 2, box.top + box.height * share]
}, which === 'upper' ? 0.25 : 0.75)
const drag = async (page, from, to) => {
  await page.mouse.move(...await half(page, from, 'upper'))
  await page.mouse.down()
  await page.mouse.move(...await half(page, to, 'upper'), { steps: 6 })
  await page.mouse.up()
}

check('only the half of a tile below the pointer gets colour', ADMIN, async page => {
  await page.goto(EXPLORE)
  await page.waitForSelector('[data-image-id] img')
  const [top, bottom] = [await half(page, 1, 'upper'), await half(page, 1, 'lower')]
  const colours = () => page.$eval('[data-index="1"]', tile => ['select', 'open'].map(half => Number(getComputedStyle(tile.querySelector(`.tile-half-${half}`)).opacity)))
  for (const [point, expected] of [[top, '1,0'], [bottom, '0,1'], [[5, 5], '0,0']]) {
    await page.mouse.move(...point)
    await wait(300)
    assert(`${await colours()}` === expected, `The halves are at ${await colours()} instead of ${expected}`)
  }
  assert(!(await page.$eval('[data-index="1"]', tile => tile.innerText)).includes('Drag to'), 'The tile has words on its picture')
})

check('an old link with a width and a file size still filters, and its chips take that back', ADMIN, async page => {
  const view = Buffer.from(JSON.stringify({ v: 1, filters: { width_min: 1900, width_max: 2000, file_size_min: 1024 } })).toString('base64url')
  await page.goto(`${EXPLORE}&view=${view}`)
  await text(page, 'Width 1,900 to 2,000 px')
  await click(page, 'Remove the filter Width')
  await click(page, 'Remove the filter File size')
  await until(page, () => !document.querySelector('[aria-label="Active filters"]'), 'A filter stayed')
})

check('in Explore a drag selects images, the upper half of a tile selects and the lower half opens', ADMIN, async page => {
  await page.goto(EXPLORE)
  await page.waitForSelector('[data-index="6"]')
  await drag(page, 1, 6)
  await text(page, '6 images selected')
  await page.mouse.click(...await half(page, 2, 'upper'))
  await text(page, '5 images selected')
  await drag(page, 3, 4)
  await text(page, '3 images selected')
  await page.keyboard.press('Escape')
  await until(page, () => !document.querySelector('[aria-label="Selected images"]'), 'Escape did not clear the selection')
  // In the first two images the button that takes a tag off appears in the middle of the lower half
  for (const index of [0, 2]) {
    await page.mouse.move(5, 5)
    await page.mouse.click(...await half(page, index, 'lower'), { delay: 60 })
    await until(page, place => document.querySelector('[role=dialog]')?.innerText.startsWith(`${place} of`), 'The lower half did not open the image', index + 1)
    if (index === 0) await page.keyboard.press('Escape')
  }
  await page.keyboard.press('Escape')
  await until(page, () => !document.querySelector('[role=dialog]') && document.activeElement.closest('[data-index="2"]'), 'The focus did not go back to the image')
})

check('a review in Explore marks images by a drag, approves the others that were seen and can be undone', ADMIN, async page => {
  await answer(page, { 'images/review': { status: 200, body: { data: { images_affected: 1, images_changed: 1 } } } })
  const sent = []
  page.on('request', request => { if (request.url().includes('images/review') && request.method() === 'PUT') sent.push(JSON.parse(request.postData())) })
  const arrived = async (count, message) => { for (let tries = 0; sent.length < count; tries++) { assert(tries < 50, message); await wait(100) } }
  await page.goto(EXPLORE)
  await page.waitForSelector('[data-index="6"]')
  await click(page, 'Review')
  await text(page, 'Drag over the images that need a fix')
  await drag(page, 1, 3)
  await arrived(1, 'The marks were not sent')
  assert(sent[0].state === 'needs_fix' && sent[0].shared_image_ids.length === 3, `The marks were sent as ${JSON.stringify(sent[0])}`)
  await text(page, '3 marked to fix')
  await until(page, () => /Approve the other [1-9]/.test(document.body.innerText), 'Nothing counts as seen')
  await wait(600)
  const rest = Number(await page.evaluate(() => document.body.innerText.match(/Approve the other (\d+)/)[1]))
  await click(page, 'Approve the other')
  await arrived(2, 'The approval was not sent')
  assert(sent[1].state === 'good' && sent[1].shared_image_ids.length === rest, `${sent[1].shared_image_ids.length} images were approved, not ${rest}`)
  assert(!sent[1].shared_image_ids.some(id => sent[0].shared_image_ids.includes(id)), 'A marked image was approved')
  await page.keyboard.press('z')
  await arrived(3, 'The undo was not sent')
  assert(sent[2].state === null && sent[2].shared_image_ids.length === rest, 'The undo did not take the approval back')
  await page.mouse.click(...await half(page, 5, 'lower'))
  await until(page, () => document.querySelector('[role=dialog]')?.innerText.startsWith('6 of'), 'The image did not open')
  await page.keyboard.press('2')
  await until(page, () => document.querySelector('[role=dialog]').innerText.startsWith('7 of'), 'The verdict did not lead to the next image')
  await arrived(4, 'The verdict of the large view was not sent')
})

check('a new tag goes on the selected images at once and shows on them', ADMIN, async page => {
  const name = `fresh-${Date.now() % 1e6}`, { access_token } = await newSession(api, ADMIN.as), headers = { Authorization: `Bearer ${access_token}` }
  const withTag = () => page.evaluate(tag => [...document.querySelectorAll('[data-image-id]')].filter(tile => tile.innerText.includes(tag) || tile.querySelector(`[title="${tag}"]`)).map(tile => tile.dataset.index).join(), name)
  await page.goto(EXPLORE)
  await page.waitForSelector('[data-index="6"]')
  await drag(page, 1, 3)
  await text(page, '3 images selected')
  await click(page, 'Add tags')
  await click(page, 'New tag')
  await page.waitForSelector('#new-tag-name')
  await page.type('#new-tag-name', name)
  await click(page, 'Create and add')
  await until(page, () => !document.querySelector('[role="dialog"]'), 'The dialog stayed open')
  await until(page, tag => [...document.querySelectorAll('[data-image-id]')].filter(tile => tile.innerText.includes(tag) || tile.querySelector(`[title="${tag}"]`)).length === 3, 'The tag is not on the three images', name)
  assert(await withTag() === '1,2,3', `The tag is on the images ${await withTag()}`)
  await page.reload()
  await page.waitForSelector('[data-index="6"]')
  await until(page, tag => [...document.querySelectorAll('[data-image-id]')].filter(tile => tile.innerText.includes(tag) || tile.querySelector(`[title="${tag}"]`)).length === 3, 'The tag was not saved', name)
  // The other checks look at these images too
  const { data: tags } = await (await fetch(`${api}/api/v1/projects/1/tags`, { headers })).json()
  const removed = await fetch(`${api}/api/v1/projects/1/tags/${tags.find(tag => tag.name === name).id}`, { method: 'DELETE', headers })
  assert(removed.ok, `The tag could not be taken away again: ${removed.status}`)
})

check('the highlight is one click or key away, in the gallery and in the large view', ADMIN, async page => {
  const isDark = (root, wanted) => until(page, (selector, want) => !!document.querySelector(`${selector} svg mask`) === want, `The surroundings are ${wanted ? 'not ' : ''}dark in ${root}`, root, wanted)
  await page.goto(EXPLORE)
  await page.waitForSelector('[data-index="6"]')
  await isDark('[data-index="1"]', false)
  await click(page, 'Highlight')
  await isDark('[data-index="1"]', true)
  await page.mouse.click(...await half(page, 1, 'lower'))
  await page.waitForSelector('[role="dialog"]')
  await isDark('[role="dialog"]', true)
  await page.keyboard.press('h')
  await isDark('[role="dialog"]', false)
  await page.keyboard.press('Escape')
  await until(page, () => !document.querySelector('[role="dialog"]'), 'The large view stayed open')
  await page.keyboard.press('h')
  await isDark('[data-index="1"]', true)
})

check('how dark the rest gets is chosen at the highlight button, and turns it on', ADMIN, async page => {
  const darkness = (root, wanted) => until(page, (selector, value) => Number(document.querySelector(`${selector} path[mask]`)?.getAttribute('fill-opacity') ?? 0) === value, `The surroundings are not ${wanted} dark in ${root}`, root, wanted)
  const areLevelsOpen = wanted => until(page, want => !!document.querySelector('[aria-label="Very strong"]') === want, `The levels are ${wanted ? 'closed' : 'open'}`, wanted)
  await page.goto(EXPLORE)
  await page.waitForSelector('[data-index="6"]')
  await darkness('[data-index="1"]', 0)
  await click(page, 'How dark the rest is')
  await click(page, 'Very strong')
  await darkness('[data-index="1"]', 0.85)
  await click(page, 'Light')
  await darkness('[data-index="1"]', 0.2)
  await page.keyboard.press('Escape')
  await areLevelsOpen(false)
  await page.mouse.click(...await half(page, 1, 'lower'))
  await page.waitForSelector('[role="dialog"]')
  await darkness('[role="dialog"]', 0.2)
  await page.evaluate(() => document.querySelector('[role="dialog"] [aria-label="How dark the rest is"]').click())
  await page.evaluate(() => document.querySelector('[data-popover] [aria-label="Strong"]').click())
  await darkness('[role="dialog"]', 0.7)
  // Escape closes the levels first, and not the large view with them
  await page.keyboard.press('Escape')
  await areLevelsOpen(false)
  assert(await page.$('[role="dialog"]'), 'Escape closed the large view too')
})

/** A gallery that keeps verdicts and removed tags like the server does. `beforeReview` and `beforeUntag` can hold an answer back or make it fail. */
const OBJECTS = /\/projects\/1\/explore\/objects/
async function keepVerdicts(page, count, verdictOf = () => null) {
  const gallery = {
    sent: [], reads: 0, beforeReview: async () => 200, beforeRead: async () => {}, beforeUntag: async () => 200,
    images: Array.from({ length: count }, (_, index) => ({
      id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, filename: `frame_${index}.jpg`, file_path: `frame_${index}.jpg`, width: 400, height: 300, file_size_bytes: 1, mime_type: 'image/jpeg', thumbnail_url: null, tags: [], review_state: verdictOf(index),
    })),
  }
  await page.setRequestInterception(true)
  page.on('request', async request => {
    const url = new URL(request.url())
    const respond = (status, data) => request.respond({ status, headers: { 'Access-Control-Allow-Origin': base, 'Access-Control-Allow-Credentials': 'true' }, contentType: 'application/json', body: JSON.stringify(status < 400 ? { data } : { message: 'Simulated failure' }) }).catch(() => {})
    if (request.method() === 'GET' && url.pathname.endsWith('/projects/1/explore')) {
      const wanted = url.searchParams.getAll('review')
      const [number, size] = ['page', 'page_size'].map(name => Number(url.searchParams.get(name)))
      const [tagIds, ids] = ['tag_ids', 'image_uids'].map(name => url.searchParams.getAll(name))
      const found = gallery.images.filter(({ id, review_state, tags }) =>
        (wanted.length === 0 || wanted.includes(review_state ?? 'unreviewed')) && (tagIds.length === 0 || tags.some(tag => tagIds.includes(tag.id))) && (ids.length === 0 || ids.includes(id)))
      gallery.reads++
      await gallery.beforeRead(ids)
      return respond(200, { images: found.slice((number - 1) * size, number * size), total: found.length, page: number, page_size: size, filters_applied: {} })
    }
    if (gallery.objects && request.method() === 'GET' && OBJECTS.test(url.href)) return respond(200, gallery.objects)
    if (request.method() === 'PUT' && url.pathname.endsWith('/images/review')) {
      const wish = JSON.parse(request.postData())
      gallery.sent.push(wish)
      const status = await gallery.beforeReview(wish)
      const meant = gallery.images.filter(({ id }) => wish.scope ? !wish.scope.excluded_image_ids?.includes(id) : wish.shared_image_ids.includes(id))
      if (status < 400) for (const image of meant) image.review_state = wish.state
      return respond(status, { images_affected: meant.length, images_changed: meant.length })
    }
    const [, imageId, tagId] = url.pathname.match(/\/images\/([^/]+)\/tags\/([^/]+)$/) ?? []
    if (request.method() === 'DELETE' && imageId) {
      const status = await gallery.beforeUntag()
      const image = gallery.images.find(({ id }) => id === imageId)
      if (status < 400) image.tags = image.tags.filter(({ id }) => id !== tagId)
      return respond(status, image.tags)
    }
    return request.continue()
  })
  return gallery
}
const holds = async (condition, message) => { for (let tries = 0; !condition(); tries++) { assert(tries < 100, message); await wait(100) } }
const NOT_REVIEWED = `${EXPLORE}&mode=review&view=${Buffer.from(JSON.stringify({ v: 1, filters: { review: ['unreviewed'] } })).toString('base64url')}`
/** The keys work once the page knows that the person may review, and so does this button. */
const mayReview = page => until(page, () => [...document.querySelectorAll('button')].some(button => button.innerText.trim().startsWith('Review')), 'There is no button for the review')
const shown = page => page.evaluate(() => [...document.querySelectorAll('[data-image-id]')].map(({ dataset }) => dataset.imageId))

check('a sweep that loads the next page keeps the verdicts on it', ADMIN, async page => {
  const gallery = await keepVerdicts(page, 250, index => (index >= 100 && index % 10 === 0 ? 'needs_fix' : null))
  await page.goto(`${EXPLORE}&mode=review`)
  await page.waitForSelector('[data-index="6"]')
  await text(page, 'Drag over the images that need a fix')
  const readsBefore = gallery.reads
  const [x, y] = await half(page, 0, 'upper')
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 40, 895, { steps: 4 })
  await holds(() => gallery.reads > readsBefore, 'The drag did not reach the next page')
  await wait(300)
  await page.mouse.move(x + 40, 450, { steps: 4 })
  await wait(200)
  await page.mouse.up()
  await holds(() => gallery.sent.length > 0, 'The sweep was not sent')
  await wait(500)
  assert(!gallery.sent.some(({ state }) => state === null), `The sweep took ${gallery.sent.find(({ state }) => state === null)?.shared_image_ids.length} verdicts away`)
  assert(gallery.images.every(({ review_state }, index) => index < 100 || index % 10 !== 0 || review_state === 'needs_fix'), 'A verdict of the next page is gone')
})

check('a sweep keeps its first image when reviewed ones leave the list meanwhile', ADMIN, async page => {
  const gallery = await keepVerdicts(page, 250)
  await page.goto(NOT_REVIEWED)
  await page.waitForSelector('[data-index="6"]')
  await text(page, 'Drag over the images that need a fix')
  await drag(page, 0, 5)
  await holds(() => gallery.sent.length === 1, 'The first sweep was not sent')
  await wait(300)
  const first = await page.$eval('[data-index="8"]', ({ dataset }) => dataset.imageId)
  const [x] = await half(page, 8, 'upper')
  await page.mouse.move(...await half(page, 8, 'upper'))
  await page.mouse.down()
  const readsBefore = gallery.reads
  await page.mouse.move(x + 40, 895, { steps: 4 })
  await holds(() => gallery.reads > readsBefore, 'The list was not read again')
  await wait(500)
  await page.mouse.move(x + 40, 450, { steps: 4 })
  await wait(200)
  await page.mouse.up()
  await holds(() => gallery.sent.length === 2, 'The second sweep was not sent')
  const ids = new Set(gallery.sent[1].shared_image_ids)
  const places = gallery.images.flatMap(({ id }, index) => (ids.has(id) ? [index] : []))
  assert(gallery.images[places[0]].id === first, `The sweep began at image ${places[0]}, not at ${gallery.images.findIndex(({ id }) => id === first)}`)
  assert(places.every((place, index) => place === places[0] + index), 'The sweep left images out')
})

check('images whose approval is undone come back to the list of those not reviewed', ADMIN, async page => {
  const gallery = await keepVerdicts(page, 8)
  await page.goto(NOT_REVIEWED)
  await text(page, 'Approve 8 seen')
  await click(page, 'Approve 8 seen')
  await until(page, () => !document.querySelector('[data-image-id]'), 'The approved images did not leave the list')
  await click(page, 'Undo')
  await until(page, () => document.querySelectorAll('[data-image-id]').length === 8, 'The images did not come back')
  assert(gallery.images.every(({ review_state }) => review_state === null), 'The undo did not arrive')
})

check('no image is left out when the next page is due while a verdict is on its way', ADMIN, async page => {
  const gallery = await keepVerdicts(page, 130)
  await page.goto(NOT_REVIEWED)
  await page.waitForSelector('[data-index="6"]')
  await text(page, 'Drag over the images that need a fix')
  const answers = []
  gallery.beforeReview = () => new Promise(resolve => answers.push(() => resolve(200)))
  await page.mouse.click(...await half(page, 0, 'upper'))
  await holds(() => answers.length === 1, 'The verdict was not sent')
  const readsBefore = gallery.reads
  await page.$eval('[aria-label="Image gallery"]', view => view.scrollTo(0, view.scrollHeight))
  await wait(700)
  assert(gallery.reads === readsBefore, 'The list was read before the verdict had arrived')
  answers[0]()
  const seen = new Set()
  for (let tries = 0; !seen.has(gallery.images.at(-1).id); tries++) {
    assert(tries < 60, 'The end of the list was not reached')
    await page.$eval('[aria-label="Image gallery"]', view => view.scrollBy(0, 400))
    await wait(100)
    for (const id of await shown(page)) seen.add(id)
  }
  const around = gallery.images.slice(92, 110).filter(({ id }) => !seen.has(id)).map(({ filename }) => filename)
  assert(around.length === 0, `${around.join(', ')} never appeared`)
})

const inExplore = filters => `${EXPLORE}&view=${Buffer.from(JSON.stringify({ v: 1, filters })).toString('base64url')}`
const idOf = index => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`
const isGone = (page, id) => until(page, wanted => !document.querySelector(`[data-image-id="${wanted}"]`), 'The image stayed in the list', id)

check('an image leaves the list with its verdict at once, before the server answers, and its key goes on with the next one', ADMIN, async page => {
  const gallery = await keepVerdicts(page, 90)
  await page.goto(inExplore({ review: ['unreviewed'] }))
  await page.waitForSelector('[data-index="6"]')
  await mayReview(page)
  await text(page, '90 images match')
  const answers = []
  gallery.beforeReview = () => new Promise(resolve => answers.push(() => resolve(200)))
  const reads = gallery.reads
  await page.mouse.move(...await half(page, 1, 'upper'))
  // Until the frame after the key
  const ms = await page.evaluate(id => new Promise(resolve => {
    const start = performance.now()
    const look = () => (document.querySelector(`[data-image-id="${id}"]`) ? requestAnimationFrame(look) : resolve(performance.now() - start))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true, cancelable: true }))
    look()
  }), idOf(1))
  assert(ms < 250, `The image left after ${Math.round(ms)} ms`)
  await text(page, '89 images match')
  // The pointer did not move, and the next image is below it now
  await wait(300)
  await page.keyboard.press('2')
  await isGone(page, idOf(2))
  await text(page, '88 images match')
  assert((await shown(page))[1] === idOf(3), 'The next image did not take the place')
  assert(gallery.reads === reads, 'The list was read again')
  answers[0]()
  await holds(() => answers.length === 2, 'The second verdict was not sent')
  answers[1]()
  await wait(900)
  assert(gallery.images[1].review_state === 'good' && gallery.images[2].review_state === 'needs_fix', 'The verdicts are on other images')
  await page.keyboard.press('z')
  await text(page, '89 images match')
  assert((await shown(page))[1] === idOf(2), 'The image did not come back to its place')
  // With the focus instead of the pointer
  await page.mouse.move(5, 5)
  await page.focus('[data-index="4"] [data-tile-control="open"]')
  const focused = () => page.evaluate(() => document.activeElement.closest('[data-image-id]')?.dataset.imageId)
  const [first, second] = [await focused(), (await shown(page))[5]]
  await page.keyboard.press('1')
  await isGone(page, first)
  await wait(200)
  assert(await focused() === second, 'The focus did not go to the image that took the place')
})

check('the large view gives the focus to the image that took the place when its own has left the list', ADMIN, async page => {
  await keepVerdicts(page, 7)
  await page.goto(inExplore({ review: ['unreviewed'] }))
  await page.waitForSelector('[data-index="6"]')
  await mayReview(page)
  // After the last one there is no next image to go to, so the large view stays on it
  await page.focus('[data-index="6"] [data-tile-control="open"]')
  await page.keyboard.press('Enter')
  await page.waitForSelector('[role="dialog"]')
  await page.keyboard.press('1')
  await text(page, '6 images match')
  await page.keyboard.press('Escape')
  await until(page, () => !document.querySelector('[role="dialog"]'), 'The large view stayed open')
  await until(page, wanted => document.activeElement.closest('[data-image-id]')?.dataset.imageId === wanted, 'The focus is not on the image that took the place', idOf(5))
})

check('undo gives an image its old verdict back while the next object is loading', ADMIN, async page => {
  const gallery = await keepVerdicts(page, 2, () => 'needs_fix')
  // The objects of the sample data, with each on an image of its own
  const answer = page.waitForResponse(response => response.request().method() === 'GET' && OBJECTS.test(response.url()) && response.ok())
  await page.goto(`${EXPLORE}&show=objects`)
  const { data } = await (await answer).json()
  const objects = data.objects.slice(0, 2).map((object, place) => ({ ...object, image_id: idOf(place) }))
  gallery.objects = { ...data, objects, total: 2, image_total: 2 }
  await page.reload()
  await until(page, () => document.querySelectorAll('[data-object-id]').length === 2, 'The two objects are not there')
  await mayReview(page)
  const ids = [idOf(0), idOf(1)]
  gallery.beforeRead = asked => (asked.includes(ids[1]) ? new Promise(() => {}) : undefined)
  await page.click('[data-object="0"]')
  await page.waitForSelector('[role="dialog"]')
  await page.keyboard.press('ArrowRight')
  await wait(200)
  await page.keyboard.press('1')
  await holds(() => gallery.sent.length === 1, 'The verdict was not sent')
  await wait(200)
  await page.keyboard.press('z')
  await holds(() => gallery.sent.length === 2, 'The undo was not sent')
  assert(gallery.sent[0].shared_image_ids[0] === ids[0] && gallery.sent[1].state === 'needs_fix', `Undo sent ${JSON.stringify(gallery.sent[1])}`)
})

check('a filter that is changed right after a verdict shows the image in its new list', ADMIN, async page => {
  const gallery = await keepVerdicts(page, 30, index => (index === 0 ? 'good' : null))
  const go = async (state, count) => {
    await page.evaluate(address => { history.pushState(null, '', address) }, inExplore({ review: [state] }))
    await text(page, count)
  }
  await page.goto(inExplore({ review: ['good'] }))
  await text(page, '1 image matches')
  await mayReview(page)
  await go('unreviewed', '29 images match')
  await page.waitForSelector('[data-index="6"]')
  // Long enough that the other list is on the screen before the verdict is saved
  let save
  gallery.beforeReview = () => new Promise(resolve => { save = () => resolve(200) })
  await page.mouse.move(...await half(page, 2, 'upper'))
  await page.keyboard.press('1')
  await text(page, '28 images match')
  await go('good', '1 image matches')
  await until(page, wanted => document.querySelectorAll('[data-image-id]').length === 1 && document.querySelector(`[data-image-id="${wanted}"]`), 'The list of good ones is not there', idOf(0))
  save()
  await until(page, wanted => document.querySelector(`[data-image-id="${wanted}"]`), 'The image is missing from the list of good ones', idOf(3))
})

check('an image whose verdict cannot be saved comes back to its place in the list', ADMIN, async page => {
  const gallery = await keepVerdicts(page, 30)
  await page.goto(inExplore({ review: ['unreviewed'] }))
  await page.waitForSelector('[data-index="6"]')
  await mayReview(page)
  gallery.beforeReview = async () => { await wait(400); return 500 }
  await page.mouse.move(...await half(page, 2, 'upper'))
  await page.keyboard.press('1')
  await text(page, '29 images match')
  await text(page, 'Simulated failure')
  await text(page, '30 images match')
  assert((await shown(page))[2] === idOf(2), 'The image is in another place')
})

check('when every loaded image has its verdict, the next ones come without an empty list between', ADMIN, async page => {
  const gallery = await keepVerdicts(page, 130)
  gallery.beforeReview = async () => { await wait(400); return 200 }
  await page.goto(inExplore({ review: ['unreviewed'] }))
  await page.waitForSelector('[data-index="6"]')
  await mayReview(page)
  await page.evaluate(() => {
    window.wasEmpty = false
    new MutationObserver(() => { window.wasEmpty ||= document.body.innerText.includes('No image matches') }).observe(document.body, { childList: true, subtree: true })
  })
  await page.keyboard.down('Control')
  await page.keyboard.press('a')
  await page.keyboard.up('Control')
  await text(page, '100 images selected')
  await page.keyboard.press('1')
  await until(page, id => document.querySelector('[data-index="0"]')?.dataset.imageId === id, 'The next images did not come', idOf(100))
  await text(page, '30 images match')
  assert(!(await page.evaluate(() => window.wasEmpty)), 'The list said that nothing matches')
})

check('the large view goes on over the end of the loaded images while each verdict takes one out', ADMIN, async page => {
  const gallery = await keepVerdicts(page, 104)
  gallery.beforeReview = async () => { await wait(300); return 200 }
  await page.goto(inExplore({ review: ['unreviewed'] }))
  await page.waitForSelector('[data-index="6"]')
  await mayReview(page)
  await page.mouse.click(...await half(page, 0, 'lower'))
  await page.waitForSelector('[role=dialog]')
  const name = () => page.$eval('#image-detail-title h2', title => title.innerText)
  for (let index = 0; index < 104; index++) {
    await until(page, wanted => document.querySelector('#image-detail-title h2')?.innerText === wanted, `After ${index} verdicts, frame_${index}.jpg is not open`, `frame_${index}.jpg`)
    await page.keyboard.press(index % 2 ? '1' : '2')
  }
  await text(page, 'Does not match the filters any more')
  assert(await name() === 'frame_103.jpg', 'The last image did not stay open')
  await holds(() => gallery.images.every(({ review_state }, index) => review_state === (index % 2 ? 'good' : 'needs_fix')), 'Some verdicts are missing or on another image')
})

check('a selected image has a thin edge in the colour of its verdict, and no file name lies on it', ADMIN, async page => {
  await keepVerdicts(page, 8, index => [null, 'good', 'needs_fix'][index] ?? null)
  await page.goto(EXPLORE)
  await page.waitForSelector('[data-index="6"]')
  await mayReview(page)
  for (const index of [0, 1, 2]) await page.mouse.click(...await half(page, index, 'upper'))
  await page.mouse.move(5, 5)
  await text(page, '3 images selected')
  const edges = await page.evaluate(() => [0, 1, 2, 3].map(index => {
    const tile = document.querySelector(`[data-index="${index}"]`)
    const colorOf = name => {
      const probe = Object.assign(document.createElement('i'), { style: `color: var(--color-${name})` })
      document.body.append(probe)
      const { color } = getComputedStyle(probe)
      probe.remove()
      return color
    }
    const { boxShadow, borderRadius } = getComputedStyle(tile)
    return { width: Math.max(...[...boxShadow.matchAll(/0px 0px 0px ([\d.]+)px/g)].map(([, width]) => Number(width))), corner: borderRadius, color: ['brand-500', 'success-600', 'red-600'].find(name => boxShadow.includes(colorOf(name))) ?? null }
  }))
  assert(edges.map(({ color }) => color).join() === 'brand-500,success-600,red-600,', `The edges are ${JSON.stringify(edges)}`)
  assert(edges.slice(0, 3).every(({ width, corner }) => width <= 1.5 && corner === '0px'), `The edges are not thin and square: ${JSON.stringify(edges)}`)
  assert(!await page.$eval('[aria-label="Image gallery"]', gallery => gallery.innerText.includes('frame_')), 'A file name lies on an image')
})

check('an image leaves a list by tags as soon as its tag is taken off, and comes back when that fails', ADMIN, async page => {
  const tag = { id: '00000000-0000-4000-9000-000000000001', project_id: 1, category_id: null, name: 'unripe', description: null, color: '#F97316', created_by: null, created_at: '2026-01-01T00:00:00Z' }
  const gallery = await keepVerdicts(page, 20)
  for (const image of gallery.images) image.tags = [tag]
  let answerRemoval
  gallery.beforeUntag = () => new Promise(resolve => { answerRemoval = resolve })
  await page.goto(inExplore({ tag_ids: [tag.id] }))
  await page.waitForSelector('[data-index="6"]')
  await text(page, '20 images match')
  const takeOff = async () => {
    await page.mouse.move(5, 5)
    await page.mouse.move(...await half(page, 1, 'lower'))
    await (await page.waitForSelector('[data-index="1"] [data-tile-control="remove-tag"]')).evaluate(button => button.click())
  }
  await takeOff()
  await isGone(page, idOf(1))
  await text(page, '19 images match')
  await holds(() => !!answerRemoval, 'The removal was not sent')
  answerRemoval(500)
  await text(page, 'Simulated failure')
  await text(page, '20 images match')
  assert((await shown(page))[1] === idOf(1), 'The image did not come back to its place')
  answerRemoval = undefined
  await takeOff()
  await isGone(page, idOf(1))
  await holds(() => !!answerRemoval, 'The removal was not sent again')
  answerRemoval(200)
  await text(page, 'Tag removed')
  await wait(900)
  assert(!(await shown(page)).includes(idOf(1)), 'The image came back after its tag was gone')
  await text(page, '19 images match')
})

check('a verdict on all matching images stands, and a failed one keeps the selection', ADMIN, async page => {
  const gallery = await keepVerdicts(page, 130)
  const isMarked = verdict => until(page, word => document.querySelector('[data-index="1"]').getAttribute('aria-label').includes(word), `The image is not shown as "${verdict}"`, verdict)
  await page.goto(EXPLORE)
  await page.waitForSelector('[data-index="6"]')
  await mayReview(page)
  await page.mouse.move(...await half(page, 1, 'upper'))
  await page.keyboard.press('2')
  await isMarked('needs a fix')
  await holds(() => gallery.sent.length === 1, 'The single verdict was not sent')
  await page.keyboard.press('1')
  await holds(() => gallery.sent.length === 2, 'The second verdict was not sent')
  await page.keyboard.press('2')
  await holds(() => gallery.sent.length === 3, 'The third verdict was not sent')
  await click(page, 'Select all 130')
  await text(page, 'All 130 matching images')
  gallery.beforeReview = async () => 500
  await click(page, 'Good')
  await text(page, 'Simulated failure')
  await wait(300)
  await text(page, 'All 130 matching images')
  gallery.beforeReview = async () => 200
  await click(page, 'Good')
  await until(page, () => !document.body.innerText.includes('All 130 matching images'), 'The selection stayed')
  await wait(700)
  await isMarked('reviewed as good')
})

check('two quick verdicts that both fail leave the image as the server has it', ADMIN, async page => {
  const gallery = await keepVerdicts(page, 12)
  gallery.beforeReview = async () => { await wait(300); return 500 }
  await page.goto(EXPLORE)
  await page.waitForSelector('[data-index="3"]')
  await mayReview(page)
  await page.mouse.move(...await half(page, 1, 'upper'))
  await page.keyboard.press('1')
  await page.keyboard.press('2')
  await holds(() => gallery.sent.length === 2, 'The verdicts were not sent')
  await text(page, 'Simulated failure')
  await wait(300)
  const name = await page.$eval('[data-index="1"]', tile => tile.getAttribute('aria-label'))
  assert(name === 'frame_1.jpg', `The image is shown as "${name}"`)
})

check('the keyboard selects at once after a drag that ended outside of the gallery', ADMIN, async page => {
  await keepVerdicts(page, 30)
  await page.goto(EXPLORE)
  await page.waitForSelector('[data-index="6"]')
  await page.mouse.move(...await half(page, 1, 'upper'))
  await page.mouse.down()
  await page.mouse.move(...await half(page, 3, 'upper'), { steps: 5 })
  await page.mouse.move(700, 30, { steps: 5 })
  await page.mouse.up()
  const count = () => page.evaluate(() => Number(document.body.innerText.match(/(\d+) images? selected/)?.[1] ?? 0))
  const before = await count()
  assert(before > 0, 'The drag selected nothing')
  await page.focus('[data-index="5"] [data-tile-control="select"]')
  await page.keyboard.press('Space')
  await wait(300)
  assert(await count() === before + 1, `Space led to ${await count()} selected images, not ${before + 1}`)
})

check('a verdict that cannot be saved is taken back and explained', ADMIN, async page => {
  await answer(page, { 'images/review': 500 })
  await page.goto(`${EXPLORE}&mode=review`)
  await page.waitForSelector('[data-index="2"]')
  await text(page, 'Drag over the images that need a fix')
  await page.mouse.click(...await half(page, 1, 'upper'))
  await text(page, 'Simulated failure')
  await text(page, 'Drag over the images that need a fix')
})

check('the folder filter asks for the folders only when opened, explains a failure and retries', ADMIN, async page => {
  let reads = 0
  // Of this project only: Home, where a check starts, loads the images of the next job ahead
  page.on('response', response => { if (/projects\/1\/images(\/(directories|names)|.*page_size=200)/.test(response.url())) reads++ })
  await page.goto(EXPLORE)
  await page.waitForSelector('[data-image-id]')
  await click(page, 'Filters')
  await text(page, 'Any folder')
  await wait(1500)
  assert(reads === 0, 'The folders were read before the filter was opened')
  await answer(page, { 'images/directories': 500 })
  await click(page, 'Any folder')
  await text(page, 'Could not load the folders')
  await answer(page, { 'images/directories': { status: 200, body: { data: ['', 'street', 'street/night'] } } })
  await click(page, 'Try again')
  await text(page, 'street/night')
  await text(page, 'Not in a folder')
})

check('the image filter finds images by name in a list that is asked for once', ADMIN, async page => {
  let reads = 0
  page.on('response', response => { if (response.url().includes('images/names') && response.request().method() === 'GET') reads++ })
  await answer(page, { 'images/names': { status: 200, body: { data: Array.from({ length: 3000 }, (_, index) => ({ id: `0000${index}`, filename: `frame_${index}.jpg`, thumbnail_url: null })) } } })
  await page.goto(EXPLORE)
  await page.waitForSelector('[data-image-id]')
  await click(page, 'Filters')
  await click(page, 'Any image')
  await text(page, 'frame_3.jpg')
  await page.type('input[aria-label="File name or image ID"]', 'frame_2999')
  await text(page, 'frame_2999.jpg')
  assert(reads === 1, `The list was asked for ${reads} times`)
})

check('leaving a range field untouched adds no filter', ADMIN, async page => {
  await page.goto(EXPLORE)
  await page.waitForSelector('[data-image-id]')
  await click(page, 'Open Analytics')
  const field = await page.waitForSelector('input[inputmode=decimal]', { timeout: 10000 })
  await field.focus()
  await page.keyboard.press('Tab')
  await wait(600)
  assert(!(await page.evaluate(() => document.body.innerText.includes('Clear filters'))), 'A filter was added')
})

check('a review can be opened for a project by its address', ADMIN, async page => {
  await page.goto(`${base}/dashboard/qc?projectId=1`)
  await until(page, () => /New review|Start a review/.test(document.body.innerText), 'The page did not open')
})

const review = { id: '11111111-1111-4111-8111-111111111111', project_id: 1, name: 'A review', mode: 'instance', job_id: null, config: {}, created_by: null, created_at: '2026-01-01T00:00:00Z', total_items: 1, stats: { by_verdict: {}, reviewed: 0, settled: 0, disputed: 0, avg_agreement: 0 } }
const asRole = role => ({
  '/queue?': { status: 200, body: { data: { items: [{ item_key: 'a', image_id: review.id, job_id: null, filename: 'a.jpg', s3_key: 'a.jpg', width: 100, height: 100, shapes: [] }], remaining: 1, mode: 'instance' } } },
  [`/qc/sessions/${review.id}`]: { status: 200, body: { data: review } },
  '/qc/sessions': { status: 200, body: { data: [review] } },
  '/api/v1/projects/1': { status: 200, body: { data: { id: 1, name: 'Street scenes', labels: [], user_role: role } } },
})
/** One list of results as the API gives it: the images with any of the verdicts asked for, and the reasons among them. */
const results = (...items) => ({ status: 200, body: { data: { items, total: items.length, reasons: items.filter(({ tag }) => tag).map(({ tag }) => ({ tag, count: 1 })) } } })
const NEEDS_WORK = 'items?verdict=refine&verdict=bad&verdict=disputed'
const opens = name => `main a[aria-label="Open ${name} in Annotation"]`
const selects = name => `main button[aria-label="Select ${name}"]`
check('a viewer can look through a review but not judge, publish or delete it', ANNOTATOR, async page => {
  const buttons = () => page.evaluate(() => [...document.querySelectorAll('main button')].map(button => button.innerText || button.getAttribute('aria-label')).join())
  await answer(page, asRole('viewer'))
  await page.goto(`${base}/dashboard/qc`)
  await click(page, 'A review')
  await page.waitForSelector('[aria-label="Details of A review"]')
  await page.waitForSelector('a[aria-label="Look: A review"]')
  assert(!/More for|Publish|Delete/.test(await buttons()), 'The list offers a viewer what the API refuses')
  await click(page, 'Look: A review')
  await text(page, 'you can look, but not judge')
  assert(!/Good|Refine|Bad|Publish|Undo/.test(await buttons()), 'A viewer gets buttons that the API refuses')
  await answer(page, asRole('maintainer'))
  await page.goto(`${base}/dashboard/qc`)
  await click(page, 'More for A review')
  await until(page, () => ['Publish the verdicts', 'Delete review'].every(name => [...document.querySelectorAll('[role=menuitem]')].some(item => item.innerText.trim() === name)), 'A maintainer cannot publish or delete')
  await page.keyboard.press('Escape')
  await click(page, 'Start: A review')
  await page.waitForSelector('[role=group][aria-label="Your verdict"]')
  const offered = await buttons()
  for (const name of ['Good', 'Refine', 'Bad', 'Publish', 'Undo']) assert(offered.includes(name), `A maintainer has no button "${name}"`)
})

check('deleting a person who owns projects needs their name typed out', ADMIN, async page => {
  const sent = []
  await answer(page, { '/api/v1/admin/users/': { status: 409, body: { message: 'This user owns 2 project(s): Birds, Cars. Deleting the user would delete them and everything in them; repeat the request with delete_projects=true to do that.' } } })
  page.on('request', request => { if (request.method() === 'DELETE') sent.push(request.url()) })
  await page.goto(`${base}/dashboard/admin`)
  await click(page, 'Actions for Annotator 2')
  await click(page, 'Delete user')
  await page.waitForSelector('[role=dialog]')
  await click(page, 'Delete user')
  await text(page, 'Annotator 2 owns 2 projects')
  await text(page, 'Birds, Cars')
  const isRefused = () => page.evaluate(() => document.querySelector('[role=dialog] button[type=submit]').disabled)
  assert(await isRefused(), 'The projects can be deleted without typing the name')
  await until(page, () => document.activeElement?.matches('[role=dialog] input'), 'The name field did not get the focus')
  await page.keyboard.type('annotator2')
  assert(!(await isRefused()), 'The typed name was not accepted')
  await click(page, 'Delete user and 2 projects')
  await until(page, () => !document.querySelector('[role=dialog] [aria-busy=true]'), 'The dialog hangs')
  await click(page, 'Cancel')
  await answer(page, { '/api/v1/admin/users/': { status: 409, body: { message: 'Worded in another way' } } })
  await click(page, 'Actions for Annotator 2')
  await click(page, 'Delete user')
  await page.waitForSelector('[role=dialog]')
  await click(page, 'Delete user')
  await text(page, 'Worded in another way')
  await page.waitForSelector('[role=dialog] input')
  assert(sent.length >= 2 && !sent[0].includes('delete_projects') && sent[1].includes('delete_projects=true'), `Sent: ${sent.join(', ')}`)
})

for (const [name, account, isOffered] of [['an admin is', ADMIN, true], ['a member is not', ANNOTATOR, false]]) check(`${name} offered to archive a project`, account, async page => {
  await page.goto(`${base}/dashboard/projects`, { waitUntil: 'networkidle2' })
  await text(page, 'Street scenes')
  await page.waitForFunction(() => !document.querySelector('main .skeleton'))
  const menu = await page.$('button[aria-label="Actions for Street scenes"]')
  // Scrolling closes a menu, so that comes first
  await menu?.scrollIntoView()
  await wait(300)
  await menu?.click()
  const items = await page.$$eval('[role=menuitem]', all => all.map(item => item.innerText.trim()))
  assert(items.includes('Archive') === isOffered, `The menu offers: ${items.join() || 'nothing'}`)
})

check('one refused file does not stop the others, and has its reason next to it', ADMIN, async page => {
  let calls = 0
  await page.setRequestInterception(true)
  page.on('request', request => {
    if (!request.url().includes('/share/upload') || request.method() === 'OPTIONS') return request.continue()
    // The browser hands no file contents to an interceptor, so the answers go by order: all three together, then one by one.
    const names = [[], ['good-1.png'], [], ['good-2.png']][calls++] ?? []
    const isBad = names.length === 0
    void request.respond({
      status: isBad ? 400 : 200,
      headers: { 'Access-Control-Allow-Origin': base, 'Access-Control-Allow-Credentials': 'true' },
      contentType: 'application/json',
      body: JSON.stringify(isBad ? { message: "Invalid filename 'bad.png'" } : { data: { uploaded: names, failed: [], total_uploaded: names.length, total_failed: 0 } }),
    })
  })
  await page.goto(`${base}/dashboard/files`, { waitUntil: 'networkidle2' })
  await click(page, 'Upload')
  await page.waitForSelector('[role=dialog] input[type=file]')
  await page.evaluate(() => {
    const data = new DataTransfer()
    for (const name of ['good-1.png', 'bad.png', 'good-2.png']) data.items.add(new File(['x'], name, { type: 'image/png' }))
    const input = document.querySelector('[role=dialog] input[type=file]')
    input.files = data.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await text(page, "Invalid filename 'bad.png'")
  await text(page, 'Uploaded 2 images')
  await text(page, '1 image could not be uploaded')
})

check('a dialog closes on Escape and gives the focus back', ADMIN, async page => {
  await page.goto(`${base}/dashboard/projects`)
  await text(page, 'Project 20')
  await click(page, 'New project')
  await page.waitForSelector('[role=dialog]')
  assert(await page.evaluate(() => document.querySelector('[role=dialog]').contains(document.activeElement)), 'The focus stayed behind the dialog')
  await page.keyboard.press('Escape')
  await until(page, () => !document.querySelector('[role=dialog]'), 'The dialog stayed open')
  await until(page, () => /new project/i.test(document.activeElement?.innerText ?? ''), 'The focus was lost')
})

for (const width of [1024, 1280]) check(`tables show their last column at ${width} px`, { ...ADMIN, width }, async page => {
  for (const path of ['/projects/1/tasks/1', '/admin']) {
    await page.goto(`${base}/dashboard${path}`, { waitUntil: 'networkidle2' })
    await page.waitForSelector('table, ul[aria-label=Jobs]')
    const hidden = await page.evaluate(() => Math.max(...[...document.querySelectorAll('table, ul[aria-label=Jobs]')].map(table => table.scrollWidth - table.parentElement.clientWidth)))
    assert(hidden <= 0, `${hidden} px of a list on /dashboard${path} are out of sight`)
  }
})

check('a phone shows every button of a job', { ...ADMIN, width: 390, height: 844 }, async page => {
  await page.goto(`${base}/dashboard/projects/1/tasks/1`)
  await text(page, 'Job #1')
  const { count, cut } = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll('main ul[aria-label=Jobs] :is(a, button, span)')].filter(button => /^(Review|Open|Start|Continue|Fix)$/.test(button.innerText.trim()) || button.getAttribute('aria-label')?.startsWith('Actions for'))
    const isCut = button => { const { left, right } = button.getBoundingClientRect(); return left < 0 || right > innerWidth }
    return { count: buttons.length, cut: buttons.filter(isCut).length }
  })
  assert(count >= 3 && cut === 0, `${cut} of ${count} buttons are out of sight`)
})

check('the filters open beside the gallery and only the full view takes the title away', ADMIN, async page => {
  const layout = () => page.evaluate(() => ({ title: document.querySelector('h1')?.getBoundingClientRect().top, menu: document.querySelector('aside, nav')?.getBoundingClientRect().width }))
  const isFull = () => page.evaluate(() => location.search.includes('fullview'))
  const label = '[aria-label="Only images with bus"]'
  await page.goto(EXPLORE)
  await page.waitForSelector('[data-image-id]')
  const before = await layout()
  await click(page, 'Filters')
  await page.waitForSelector(label)
  await wait(500)
  assert(JSON.stringify(await layout()) === JSON.stringify(before), 'The title or the menu moved')
  await click(page, 'Full view')
  await until(page, () => !document.querySelector('h1'), 'The full view kept the title')
  await page.keyboard.press('Escape')
  await until(page, selector => !document.querySelector(selector), 'Escape did not close the filters', label)
  assert(await isFull(), 'Escape closed the filters and the full view at once')
  await page.keyboard.press('Escape')
  await until(page, () => document.querySelector('h1'), 'Escape did not leave the full view')
})

check('a label filters the images, with a confidence, in the link and in the export', ADMIN, async page => {
  const found = async () => Number(await page.evaluate(() => document.body.innerText.match(/([\d,]+) images match/)?.[1].replace(/\D/g, '')))
  const matches = () => until(page, () => / images match/.test(document.body.innerText), 'Nothing was filtered')
  await page.goto(EXPLORE)
  await page.waitForSelector('[data-image-id]')
  await click(page, 'Filters')
  const row = await page.waitForSelector('[aria-label="Only images with bus"]')
  await until(page, () => /\d/.test(document.querySelector('[aria-label="Only images with bus"]').innerText), 'The label has no count')
  const announced = Number((await row.evaluate(element => element.innerText)).replace(/\D/g, ''))
  await row.click()
  await matches()
  await until(page, count => document.body.innerText.includes(`${count.toLocaleString('en-US')} images match`), `The filter does not find the ${announced} images it announced`, announced)

  await (await page.waitForSelector('[aria-label="Confidence of bus"] input, [aria-label="Confidence of bus"] [role=slider]')).focus()
  let asked = 0
  page.on('request', request => { if (request.method() === 'GET' && request.url().includes('/projects/1/explore?')) asked++ })
  for (let step = 0; step < 60; step++) await page.keyboard.press('ArrowRight')
  await until(page, count => { const now = document.body.innerText.match(/([\d,]+) images match/); return now && Number(now[1].replace(/\D/g, '')) < count }, 'The confidence changed nothing', announced)
  await wait(1200)
  assert(asked <= 3, `Moving the confidence asked for the images ${asked} times`)
  const narrowed = await found()

  const requests = []
  page.on('request', request => requests.push(request.postData() ?? ''))
  await click(page, 'Export')
  await page.waitForSelector('[role=dialog]')
  await until(page, count => document.querySelector('[role=dialog]').innerText.includes(count.toLocaleString('en-US')), `The export does not offer the ${narrowed} images on screen`, narrowed)
  assert(requests.some(body => /"labels":\["[0-9a-f-]{36}:0\.\d+:1"\]/.test(body)), 'The export was not asked for with the label')

  await page.goto(page.url())
  await matches()
  await until(page, count => document.body.innerText.includes(`${count.toLocaleString('en-US')} images match`), 'The link lost the filter', narrowed)
  await click(page, 'Clear filters')
  await until(page, () => !/ images match/.test(document.body.innerText), 'The filter could not be removed')
})

check('each verdict opens its images, and the end of a review lists what needs work', ADMIN, async page => {
  const item = (name, verdict, tag = null) => ({ item_key: name, verdict, tag, image_id: review.id, job_id: 7, filename: `${name}.jpg`, s3_key: `${name}.jpg`, crop_url: null, picture: null })
  const done = { ...review, total_items: 3, stats: { ...review.stats, by_verdict: { good: 1, bad: 1, refine: 1 }, reviewed: 3, settled: 3 } }
  const shows = async (...names) => {
    for (const name of names) await page.waitForSelector(opens(name), { timeout: 15000 }).catch(() => { throw new Error(`${name} is not in the list`) })
    const count = await page.$$eval('main a[aria-label$=" in Annotation"]', links => links.length)
    assert(count === names.length, `${count} images are shown instead of ${names.join(', ')}`)
  }
  await answer(page, {
    [NEEDS_WORK]: results(item('loose', 'refine', 'Loose outline'), item('wrong', 'bad')),
    'items?verdict=good': results(item('fine', 'good')),
    'items?verdict=bad': results(item('wrong', 'bad')),
    'items?verdict=refine': results(item('loose', 'refine', 'Loose outline')),
    ...asRole('maintainer'),
    '/queue?': { status: 200, body: { data: { items: [], remaining: 0, mode: 'instance' } } },
    [`/qc/sessions/${review.id}`]: { status: 200, body: { data: done } },
  })
  await page.goto(`${base}/dashboard/qc?sessionId=${review.id}`)
  await text(page, 'All 3 images are judged')
  await text(page, '2 of them need work')
  await shows('loose.jpg', 'wrong.jpg')
  await text(page, 'Refine: loose outline')
  const links = await page.$$eval('main a[aria-label$=" in Annotation"]', all => all.map(link => link.getAttribute('href')))
  assert(links.every(href => href.includes('jobId=') && href.includes('7') && href.includes(review.id)), `The links lead to ${links.join(', ')}`)
  for (const [verdict, name] of [['Good', 'fine.jpg'], ['Refine', 'loose.jpg'], ['Bad', 'wrong.jpg']]) {
    await click(page, verdict)
    await until(page, value => document.querySelector('[aria-label=Show] [aria-pressed=true]')?.innerText.startsWith(value), `The list "${verdict}" did not open`, verdict)
    await shows(name)
  }
  await click(page, 'Publish')
  await text(page, 'Download the file')
})

check('a verdict can be taken back from its list, and that image comes next', ANNOTATOR, async page => {
  const queued = name => ({ item_key: name, image_id: review.id, job_id: 7, filename: `${name}.jpg`, s3_key: `${name}.jpg`, width: 100, height: 100, shapes: [], thumbnail_url: null })
  const listed = { item_key: 'wrong', verdict: 'bad', tag: null, image_id: review.id, job_id: 7, filename: 'wrong.jpg', s3_key: 'wrong.jpg', crop_url: null, picture: null }
  const stats = bad => ({ ...review.stats, by_verdict: { bad }, reviewed: bad, settled: bad })
  const replies = (role, items) => ({
    '/undo': { status: 200, body: { data: { stats: stats(0) } } },
    'items?verdict=': results(listed),
    // The annotation page opens without the job, so nobody starts it.
    '/api/v1/jobs/7': 404,
    ...asRole(role),
    '/queue?': { status: 200, body: { data: { items, remaining: items.length, mode: 'instance' } } },
    [`/qc/sessions/${review.id}`]: { status: 200, body: { data: { ...review, total_items: 2, stats: stats(1) } } },
  })
  await answer(page, replies('viewer', [queued('other')]))
  await page.goto(`${base}/dashboard/qc?sessionId=${review.id}`)
  await text(page, 'you can look, but not judge')
  await click(page, '1 of 2 judged')
  await page.waitForSelector(opens('wrong.jpg'))
  assert(!(await page.$(selects('wrong.jpg'))), 'A viewer is offered to judge again')

  await answer(page, replies('annotator', [queued('other')]))
  await page.goto(`${base}/dashboard/qc?sessionId=${review.id}`)
  await click(page, '1 of 2 judged')
  await click(page, 'Bad')
  await page.waitForSelector(opens('wrong.jpg'))
  const href = decodeURIComponent(await page.$eval(opens('wrong.jpg'), link => link.getAttribute('href')))
  assert(href.includes('from=qc') && href.includes(`session=${review.id}`), `The link does not name the review: ${href}`)
  await click(page, 'Open wrong.jpg in Annotation')
  await until(page, () => location.pathname === '/annotation', 'The image did not open')
  await click(page, 'Back to the review')
  await until(page, () => document.querySelector('[aria-label=Show] [aria-pressed=true]')?.innerText.startsWith('Bad'), 'The list is not open again after coming back')

  await answer(page, replies('annotator', [queued('other'), queued('wrong')]))
  const undone = []
  page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/undo')) undone.push(request.postData()) })
  await click(page, 'Select wrong.jpg')
  await click(page, 'Judge again')
  await until(page, () => document.querySelector('[aria-label="This image"] h2')?.innerText === 'wrong.jpg', 'The image does not come next')
  assert(!(await page.$('[aria-label=Show]')), 'The list stayed open')
  assert(undone.length === 1 && undone[0].includes('"wrong"'), `Taken back: ${undone.join(', ')}`)
})

for (const width of [1024, 390]) check(`jobs say how far they are, and the menu has what a reviewer may do, at ${width} px`, { ...ADMIN, width }, async page => {
  const job = (id, status) => ({ id, name: null, status, is_archived: false, assignee_id: null, assignee: null, task_id: 1, total_images: 3, annotated_images: 1, rejection_reason: null, version: 1, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' })
  await answer(page, { '/tasks/1/jobs': { status: 200, body: { data: [job(901, 'approved'), job(902, 'in_progress'), job(903, 'completed')] } } })
  await page.goto(`${base}/dashboard/projects/1/tasks/1`)
  await text(page, 'Review')
  const [approved, open, completed] = await page.evaluate(() => [901, 902, 903].map(id =>
    [...document.querySelectorAll('main tr, main li')].find(row => row.innerText.includes(`#${id}`)).innerText.replace(/\s+/g, ' ')))
  for (const row of [approved, open, completed]) assert(/1 \/ 3/.test(row) && !row.includes('%'), `A job reads "${row}"`)
  assert(completed.includes('Review') && !approved.includes('Review'), `The jobs read "${completed}" and "${approved}"`)
  const inMenu = async id => {
    await click(page, `Actions for job #${id}`)
    await page.waitForSelector('[role=menu]')
    const names = await page.$$eval('[role=menuitem]', items => items.map(item => item.innerText.trim()))
    await page.keyboard.press('Escape')
    return names
  }
  const [ofApproved, ofCompleted] = [await inMenu(901), await inMenu(903)]
  assert(ofApproved.includes('Return') && !ofApproved.includes('Accept'), `An approved job offers ${ofApproved.join(', ')}`)
  assert(ofCompleted.includes('Return') && ofCompleted.includes('Accept'), `A job to review offers ${ofCompleted.join(', ')}`)
  assert((await inMenu(902)).includes('Mark as done'), 'An open job cannot be marked as done')
})

check('the assignee picker leads to the members, but a filter does not', ADMIN, async page => {
  await page.goto(`${base}/dashboard/projects/1?tab=tasks&task=1`)
  await page.waitForSelector('button[aria-label^="Assignee of "]')
  await until(page, () => !document.querySelector('main .skeleton'), 'The task list keeps loading')
  await page.click('button[aria-label^="Assignee of "]')
  await until(page, () => [...document.querySelectorAll('[role=option]')].at(-1)?.innerText.includes('Add someone to the project'), 'The last row does not lead to the members')
  await (await page.$$('[role=option]')).at(-1).click()
  await until(page, () => location.search.includes('configuration') && location.hash === '#members', 'The members did not open')
  await text(page, 'Add member')
  await page.goto(`${base}/dashboard/projects/1/tasks/1`)
  await click(page, 'Filter')
  await page.waitForSelector('[role=dialog][aria-label=Filter] [role=combobox]')
  assert(!(await page.evaluate(() => document.body.innerText.includes('Add someone to the project'))), 'A filter offers to add members')
})

check('a task opens its jobs, and its menu opens the details', ADMIN, async page => {
  const tasks = `${base}/dashboard/projects/1?tab=tasks`
  await page.goto(tasks)
  const row = await page.waitForSelector('li:has(> div a[data-task="1"])')
  await row.click({ offset: { x: 300, y: 12 } })
  await until(page, () => location.pathname.endsWith('/projects/1/tasks/1'), 'A press on the row does not open the jobs')
  await page.goto(tasks)
  await click(page, 'More for Task 1')
  await click(page, 'Details and assignee')
  await page.waitForSelector('aside #task-details')
  await until(page, () => document.activeElement?.id === 'task-details', 'The details did not take the focus')
  assert(await page.evaluate(() => location.search.includes('task=1')), 'The address does not name the task')
  await page.keyboard.press('Escape')
  await until(page, () => !document.querySelector('#task-details'), 'The details stayed open')
  await until(page, () => document.activeElement?.dataset.task === '1', 'The focus was lost')
  await page.keyboard.press('ArrowUp')
  assert(await page.evaluate(() => document.activeElement.dataset.task === '2'), 'The arrow does not go to the next task')
})

check('a card on the board opens its jobs, but not after a drag', ADMIN, async page => {
  await page.goto(`${base}/dashboard/projects/1?tab=tasks`)
  await page.waitForSelector('a[data-task="1"]')
  await choose(page, '[role=combobox][aria-label=View]', 'kanban')
  const card = await page.waitForSelector('[data-split] a[data-task="1"]')
  const { x, y, width } = await card.boundingBox()
  await page.mouse.move(x + width / 2, y + 5)
  await page.mouse.down()
  await page.mouse.move(x + width / 2 + 30, y + 20, { steps: 4 })
  await page.mouse.up()
  await wait(300)
  assert(await page.evaluate(() => !location.pathname.includes('/tasks/')), 'A drag opened the jobs')
  await card.click()
  await until(page, () => location.pathname.endsWith('/projects/1/tasks/1'), 'A press on the card does not open the jobs')
})

check('projects are filtered by tags, and their labels show when asked for', ADMIN, async page => {
  const project = (id, tags) => ({ id, name: `Set ${id}`, description: null, readme: null, owner_id: 'u', is_archived: false, tags, created_at: '2026-01-01T00:00:00Z', updated_at: `2026-01-0${id}T00:00:00Z` })
  // The third has nothing at all, and is as high as the others
  const numbers = id => ({ project_id: id, task_count: 1, total_images: id === 3 ? 0 : 10, annotated_images: 0, labels: id === 3 ? [] : [{ id: 'l', name: 'giraffe', color: '#f00' }], member_count: 0, members: [], can_manage: id === 1 })
  const saved = []
  await answer(page, {
    '/projects/overview': { status: 200, body: { data: [1, 2, 3].map(numbers) } },
    // Somebody else added Urgent after the list was loaded
    '/projects/1': { status: 200, body: { data: project(1, ['Night', 'Rain', 'Urgent']) } },
    '/api/v1/projects': { status: 200, body: { data: [project(1, ['Night', 'Rain']), project(2, ['Night']), project(3, ['Snow'])] } },
  })
  page.on('request', request => { if (request.method() === 'PATCH') saved.push(JSON.parse(request.postData())) })
  const names = () => page.$$eval('main h2 a', links => links.map(link => link.innerText).join())
  await page.goto(`${base}/dashboard/projects`)
  await text(page, 'Set 3')
  await until(page, () => !document.querySelector('main .skeleton'), 'The numbers keep loading')
  const sizes = await page.$$eval('main li:has(h2)', cards => cards.map(card => card.getBoundingClientRect().height))
  assert(sizes.length === 3 && new Set(sizes).size === 1, `The cards are ${sizes.join(', ')} px high`)
  await click(page, 'Night')
  await until(page, () => document.querySelectorAll('main h2 a').length === 2, 'The tag does not filter')
  await click(page, 'Rain')
  await until(page, () => document.querySelectorAll('main h2 a').length === 1, 'Two tags do not narrow the list')
  assert(await names() === 'Set 1', `Left: ${await names()}`)
  await page.reload()
  await text(page, 'Set 1')
  assert(await names() === 'Set 1', 'The tags are not in the address')

  assert(!(await page.evaluate(() => document.body.innerText.includes('giraffe'))), 'The labels are open at first')
  const heights = () => page.$$eval('main li:has(h2)', cards => cards.map(card => card.getBoundingClientRect().height).join())
  const before = await heights()
  await click(page, '1 label of Set 1')
  await text(page, 'giraffe')
  assert(await heights() === before, 'The open labels changed the height of a card')
  assert(await page.evaluate(() => location.pathname.endsWith('/projects')), 'The labels opened the project')

  await click(page, 'Actions for Set 1')
  await click(page, 'Edit tags')
  await page.waitForSelector('[role=dialog] input')
  await page.type('[role=dialog] input', 'Sn')
  // The only suggestion is Snow, and what was typed of it is not a tag
  await (await page.waitForSelector('[role=dialog] ul button')).click()
  await page.type('[role=dialog] input', 'Fog')
  await page.keyboard.press('Enter')
  // Only this project has it, so its capitals are free to change
  await click(page, 'Remove Rain')
  await page.type('[role=dialog] input', 'RAIN')
  await page.keyboard.press('Enter')
  await click(page, 'Save tags')
  await until(page, () => !document.querySelector('[role=dialog]'), 'The dialog stayed open')
  assert(JSON.stringify(saved) === JSON.stringify([{ tags: ['Night', 'RAIN', 'Urgent', 'Snow', 'Fog'] }]), `Sent: ${JSON.stringify(saved)}`)
})

check('many tags do not cover the projects', { ...ADMIN, width: 1440, height: 800 }, async page => {
  const tags = id => Array.from({ length: 10 }, (_, index) => `Tag number ${id}-${index}`)
  const project = id => ({ id, name: `Set ${id}`, description: null, readme: null, owner_id: 'u', is_archived: false, tags: tags(id), created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' })
  await answer(page, {
    '/projects/overview': { status: 200, body: { data: [] } },
    '/api/v1/projects': { status: 200, body: { data: Array.from({ length: 30 }, (_, index) => project(index + 1)) } },
  })
  await page.goto(`${base}/dashboard/projects`)
  await click(page, 'Filter')
  await click(page, '288 more')
  const bar = await page.$eval('[role=group][aria-label="Filter by tag"]', element => ({ height: element.getBoundingClientRect().height, scrolls: element.scrollHeight > element.clientHeight }))
  assert(bar.height < 200 && bar.scrolls, `The tags take ${bar.height} px`)
  const title = await page.$eval('main h2 a', link => link.title)
  assert(/Tags: Tag number \d+-0, .*-9$/.test(title), `The title of a card reads "${title}"`)
})

const FINDER = {
  id: 'a-finder', name: 'Fruit finder', endpoint_url: 'http://models.invalid', api_format: 'standard', description: 'Finds fruit', is_active: true, is_healthy: true, last_health_check: null, created_at: '', updated_at: '',
  capabilities: { supports_text_prompt: false, supports_bbox_prompt: false, supports_auto_detect: true, supports_class_filter: false, supports_classification: false, output_types: ['bbox', 'polygon'], classes: ['ripe', 'unripe'] },
}
const WITH_FINDER = { '/api/v1/models': { status: 200, body: { success: true, data: { models: [FINDER], total: 1 } } } }

check('what a model does in a project is set once, in its configuration', ADMIN, async page => {
  await answer(page, WITH_FINDER)
  await page.goto(`${base}/dashboard/projects/2?tab=configuration&part=models`)
  await text(page, 'No class has a label yet')
  await click(page, 'Fruit finder')
  await page.waitForSelector('aside[aria-label="Fruit finder"]')
  const tick = name => page.$$eval('aside[aria-label="Fruit finder"] label', (all, name) => all.find(label => label.innerText.trim() === name).click(), name)
  await text(page, 'Each tool has its own start: 50% on the annotation page and 80% for auto-label')
  await tick('unripe')
  await click(page, 'Save')
  await text(page, 'Choose a label for unripe, or untick it.')
  await click(page, 'Label for unripe')
  await (await page.waitForSelector('[role=option]')).click()
  await tick('Boxes')
  await page.focus('aside[aria-label="Fruit finder"] input[type=range]')
  await page.keyboard.press('ArrowRight')
  await click(page, 'Save')
  await text(page, 'Fruit finder is set up')
  await text(page, '1 of 2 classes has a label, from 51%, draws boxes')
  await page.reload()
  await text(page, '1 of 2 classes has a label, from 51%, draws boxes')
  await click(page, 'Reset')
  await text(page, 'No class has a label yet')
})

check('a model that sorts images answers a tag category, which is made from its classes', ADMIN, async page => {
  const SORTER = { ...FINDER, id: 'a-sorter', name: 'Fruit sorter', capabilities: { ...FINDER.capabilities, supports_auto_detect: false, supports_classification: true } }
  await answer(page, { '/api/v1/models': { status: 200, body: { success: true, data: { models: [SORTER], total: 1 } } } })
  await page.goto(`${base}/dashboard/projects/5?tab=configuration&part=models&item=a-sorter`)
  await text(page, 'Answers are not kept yet')
  const pick = async name => {
    await (await page.waitForSelector('aside[aria-label="Fruit sorter"] form [role=combobox]:enabled')).click()
    await page.waitForSelector('[role=option]')
    await page.$$eval('[role=option]', (all, name) => all.find(option => option.innerText.startsWith(name)).click(), name)
  }
  await pick('New category from its classes')
  await click(page, 'Create the category')
  await text(page, 'Give it a name, such as Quality.')
  const name = `Ripeness ${Date.now()}`
  await page.type('aside[aria-label="Fruit sorter"] input[placeholder=Quality]', name)
  await click(page, 'Create the category')
  await text(page, 'What becomes a tag?')
  await click(page, 'Save')
  await text(page, 'Fruit sorter is set up')
  await text(page, `Answers ${name}`)
  // One class that is left out
  await page.$$eval('aside[aria-label="Fruit sorter"] label', all => all.find(label => label.innerText.trim() === 'unripe').click())
  // Leaving before it is stored would ask about unsaved changes
  await Promise.all([page.waitForResponse(response => response.request().method() === 'PATCH' && response.ok()), click(page, 'Save')])
  await wait(500)
  await page.reload()
  await text(page, 'What becomes a tag?')
  const ticks = await page.$$eval('aside[aria-label="Fruit sorter"] li input[type=checkbox]', all => all.map(box => box.checked))
  assert(ticks.join() === 'true,false', `Ticked: ${ticks}`)
  await pick('Nothing that is kept')
  await click(page, 'Save')
  await text(page, 'Answers are not kept yet')
})

check('models are ticked for a project, and one has to stay', ADMIN, async page => {
  await answer(page, WITH_FINDER)
  const box = name => page.waitForSelector(`input[aria-label="People may use ${name}"]:enabled`)
  await page.goto(`${base}/dashboard/projects/4?tab=configuration&part=models`)
  await text(page, 'People can use every model, and new ones too.')
  await (await box('SAM3')).click()
  await text(page, 'A new one has to be ticked here first.')
  await page.waitForSelector('input[aria-label="People may use Fruit finder"]:disabled')
  await (await box('SAM3')).click()
  await text(page, 'People can use every model, and new ones too.')
})

check('a project can be renamed, but not to nothing', ADMIN, async page => {
  const sent = []
  await page.goto(`${base}/dashboard/projects/1?tab=configuration`)
  await click(page, 'Settings')
  const field = await page.waitForSelector('#project-name')
  await page.setRequestInterception(true)
  page.on('request', request => {
    if (request.method() !== 'PATCH') return request.continue()
    sent.push(JSON.parse(request.postData()))
    return request.respond({ status: 200, headers: { 'Access-Control-Allow-Origin': base, 'Access-Control-Allow-Credentials': 'true' }, contentType: 'application/json', body: JSON.stringify({ success: true, data: {} }) })
  })
  await field.click({ count: 3 })
  await page.keyboard.press('Backspace')
  await click(page, 'Save')
  await text(page, 'A project needs a name.')
  await wait(300)
  assert(sent.length === 0, 'An empty name was sent')
  await field.type('Night streets')
  await click(page, 'Save')
  // Not just "saved": that word is in "You have changes that are not saved" too.
  await text(page, 'Settings saved')
  assert(sent[0]?.name === 'Night streets' && !('annotation_types' in sent[0]), `Sent: ${JSON.stringify(sent)}`)
})

check('jobs are loaded ahead without starting them, and open with their small picture', ADMIN, async page => {
  const written = [], asked = []
  await page.setRequestInterception(true)
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (!['GET', 'OPTIONS'].includes(request.method())) {
      written.push(pathname)
      return request.respond({ status: 503, headers: { 'Access-Control-Allow-Origin': base, 'Access-Control-Allow-Credentials': 'true' }, body: '' })
    }
    asked.push(pathname)
    // The image itself stays on its way
    if (!/\/images\/[^/]+\/file$/.test(pathname)) return request.continue()
  })
  await page.goto(`${base}/dashboard/projects/1/tasks/1`)
  const link = await page.waitForSelector('main a[href^="/annotation?jobId="]')
  await link.hover()
  for (let tries = 0; !asked.some(path => /^\/api\/v1\/jobs\/\d+\/images\/[^/]+\/thumbnail$/.test(path)); tries++) {
    assert(tries < 100, 'No job was loaded ahead')
    await wait(100)
  }
  assert(written.length === 0, `Loading ahead wrote to ${written}`)
  await link.click()
  await until(page, () => [...document.querySelectorAll('canvas')].some(canvas => {
    if (canvas.width < 300 || canvas.height < 300) return false
    const { data } = canvas.getContext('2d').getImageData(canvas.width / 2 - 20, canvas.height / 2 - 20, 40, 40)
    return data.some((value, i) => i % 4 === 3 && value > 0)
  }), 'The small picture does not stand in for the image')
  await text(page, 'Loading image...')
})

check('a job that is known already says so when it cannot be opened', ADMIN, async page => {
  const jobs = `${base}/dashboard/projects/1/tasks/1`, link = 'main a[href^="/annotation?jobId="]'
  // The job is not to be started: other checks look at it too
  await answer(page, { '/start': 500 })
  await page.goto(jobs)
  await (await page.waitForSelector(link)).click()
  await page.waitForSelector('[role=application]')
  await page.goBack()
  await page.waitForSelector(link)
  await answer(page, { '/api/v1/jobs/': 'unreachable', '/start': 500 })
  await page.click(link)
  await text(page, 'This job could not be opened')
  await answer(page, { '/start': 500 })
  await click(page, 'Try again')
  await page.waitForSelector('[role=application]')
})

/** Opens Explore with the charts beside the gallery, and this board in front. */
async function openCharts(page, type, address = EXPLORE) {
  const [, project] = /projects\/(\d+)/.exec(address)
  await page.evaluate((key, panels) => localStorage.setItem(key, panels), `explore-analytics-panels-${project}`, JSON.stringify([{ id: 'panel', type }]))
  await page.goto(address)
  await page.waitForSelector('[aria-label="Analytics"]')
}
const finds = (page, count, what) => until(page, count => new RegExp(`(^|\\D)${count} images? match`).test(document.body.innerText), `The gallery does not find the ${count} images of ${what}`, count)
const findsAll = page => until(page, () => !/ images? match/.test(document.body.innerText), 'The filter was not taken away')
/** The chart itself, at rest in the middle of the panel. */
async function chartOf(page, name) {
  const chart = await page.waitForSelector(`[role=slider][aria-label="${name}"]`)
  await chart.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }))
  return { chart, ...await chart.boundingBox() }
}
const tooltip = page => page.evaluate(() => document.querySelector('.fixed.bg-chip')?.innerText ?? '')
/** The number of images in "… 12 images" or "… 30 boxes in 12 images". */
const imagesIn = said => /([\d,]+) images?$/m.exec(said)?.[1]

for (const [board, charts] of [
  ['dataset-stats', ['Red', 'Brightness', 'Colorfulness', 'Overall quality', 'Width', 'Height', 'Aspect ratio', 'File size']],
  ['object-stats', ['Red', 'Brightness', 'Sharpness', 'Contrast', 'Colorfulness', 'Object size']],
  ['annotation-analysis', ['Box size', 'Polygon size', 'Box shape', 'Polygon points', 'Polygon fill', 'Objects in an image']],
]) check(`every bar of ${board} finds the images it counts`, ADMIN, async page => {
  await openCharts(page, board)
  const opened = new Set()
  for (const name of charts) {
    const { x, y, width, height } = await chartOf(page, name)
    // The first and the last bar also have what is outside of the scale
    for (const place of [0.001, 0.45, 0.999]) {
      await page.mouse.move(x + width * place, y + height / 2)
      await until(page, name => document.querySelector('.fixed.bg-chip')?.innerText.startsWith(name), `${name} says nothing about its bar`, name)
      const said = await tooltip(page), count = imagesIn(said)
      assert(count, `${name} says "${said}"`)
      if (count === '0') continue
      opened.add(`${name} ${place}`)
      await page.mouse.click(x + width * place, y + height / 2)
      await finds(page, count, `"${said}"`)
      await page.mouse.click(x + width * place, y + height / 2)
      await findsAll(page)
    }
  }
  // A bar without images has nothing to find, but those at the open ends must not all be such
  for (const place of ['0.001', '0.999']) assert([...opened].some(bar => bar.endsWith(` ${place}`)), `No bar at ${place} was tried`)
})

check('an area of a chart finds the images in it, and a second chart narrows them down', ADMIN, async page => {
  await openCharts(page, 'dataset-stats')
  const drag = async (name, from, to) => {
    const { x, y, width, height } = await chartOf(page, name)
    await page.mouse.move(x + width * from[0], y + height * from[1])
    await page.mouse.down()
    await page.mouse.move(x + width * to[0], y + height * to[1], { steps: 4 })
    const said = await tooltip(page)
    await page.mouse.up()
    return said
  }
  const size = await drag('Image size', [0.001, 0.999], [0.5, 0.01])
  await finds(page, imagesIn(size), `"${size}"`)
  await drag('Color of each image', [0.6, 0.1], [0.9, 0.9])
  await text(page, 'Red minus blue')
  await click(page, 'Annotations')
  await drag('Where the boxes are', [0.1, 0.1], [0.3, 0.3])
  await text(page, 'A box in the chosen area')
  // Every image with a box in the area is annotated, so the board counts all that the gallery finds
  await until(page, () => {
    const [, inBoard] = /With annotations\s+([\d,]+)/.exec(document.querySelector('[aria-label="Analytics"] .overflow-y-auto:not([inert]) [aria-label="At a glance"]').innerText) ?? []
    return inBoard && new RegExp(`(^|\\D)${inBoard} images? match`).test(document.body.innerText)
  }, 'The board does not count what the gallery finds')
  await click(page, 'Clear filters')
  await findsAll(page)
  const boxes = await drag('Box width and height', [0.22, 0.72], [0.38, 0.88])
  assert(/Width 20 to \d+%, height \d+ to \d+% of the image: [\d,]+ boxes/.test(boxes), `It says "${boxes}"`)
  await text(page, 'Box width')
  await text(page, 'Box height')
})

check('labels, and two labels together, find the images the charts count', ADMIN, async page => {
  await openCharts(page, 'annotation-analysis')
  for (const name of [/^\S.*: [\d,]+ boxes and [\d,]+ polygons in ([\d,]+) images$/, /^\S+.* with .*: ([\d,]+) images$/]) {
    const button = await page.waitForFunction(source => [...document.querySelectorAll('[aria-label="Analytics"] button[title]')].find(one => new RegExp(source).test(one.title)), { timeout: 15000 }, name.source)
    const title = await button.evaluate(one => one.title)
    await button.click()
    await finds(page, name.exec(title)[1], `"${title}"`)
    await click(page, 'Clear filters')
    await findsAll(page)
  }
})

check('a chart can be used with the keys', ADMIN, async page => {
  await openCharts(page, 'dataset-stats')
  const { chart } = await chartOf(page, 'Aspect ratio')
  await chart.focus()
  for (const key of ['ArrowRight', 'ArrowRight']) await page.keyboard.press(key)
  await page.keyboard.down('Shift')
  for (let step = 0; step < 17; step++) await page.keyboard.press('ArrowRight')
  await page.keyboard.up('Shift')
  const said = await chart.evaluate(element => element.ariaValueText)
  await page.keyboard.press('Enter')
  await finds(page, imagesIn(said), `"${said}"`)
  await page.keyboard.press('Escape')
  await findsAll(page)
  const divider = await page.waitForSelector('[role=separator][aria-label="Width of the charts"]')
  const width = () => divider.evaluate(element => +element.ariaValueNow)
  const before = await width()
  await divider.focus()
  await page.keyboard.press('ArrowRight')
  await until(page, before => +document.querySelector('[aria-label="Width of the charts"]').ariaValueNow < before, 'The keys do not change the width', before)
})

check('a link and the export keep the choice of a chart', ADMIN, async page => {
  await openCharts(page, 'dataset-stats')
  const { x, y, width, height } = await chartOf(page, 'Aspect ratio')
  await page.mouse.move(x + width * 0.01, y + height / 2)
  await page.mouse.down()
  await page.mouse.move(x + width * 0.6, y + height / 2, { steps: 3 })
  const count = imagesIn(await tooltip(page))
  await page.mouse.up()
  await finds(page, count, 'the bars')
  await until(page, () => location.search.includes('view='), 'The link does not have the filter')
  await click(page, 'Export')
  await page.waitForSelector('[role=dialog]')
  const scopes = await offered(page, '[role=dialog] [role=combobox]')
  assert(scopes.some(({ name }) => name.includes('match the filters (aspect ratio)')), `The export offers ${scopes.map(({ name }) => name).join(', ')}`)
  await until(page, count => document.querySelector('[role=dialog]').innerText.includes(count), `The export does not have the ${count} images of the bar`, count)
  await page.goto(page.url())
  await finds(page, count, 'the link')
  await (await page.waitForSelector('[aria-label="Remove the filter Aspect ratio"]')).click()
  await findsAll(page)
})

check('the strip at the right edge opens the charts, and G and a button fold them', ADMIN, async page => {
  const strip = '[aria-label="Open Analytics"]'
  const inFront = name => until(page, name => document.querySelector('[aria-label="Analytics"] button[aria-pressed=true]')?.innerText === name, `${name} is not in front`, name)
  await page.goto(EXPLORE)
  await (await page.waitForSelector(strip)).click()
  await inFront('Images')
  await click(page, 'Fold Analytics')
  await (await page.waitForSelector('[aria-label="Open Analytics at Annotations"]')).click()
  await inFront('Annotations')
  await page.keyboard.press('g')
  await page.waitForSelector(strip)
  await page.reload()
  await page.waitForSelector(strip)
  assert(!await page.$('[aria-label="Analytics"]'), 'The charts opened by themselves')
  await page.keyboard.press('g')
  await page.waitForSelector('[aria-label="Analytics"]')
  // What a browser kept from before: several boards, the first one in front
  await page.evaluate(() => localStorage.setItem('explore-analytics-panels-1', JSON.stringify([{ id: 'a', type: 'object-stats' }, { id: 'b', type: 'dataset-stats' }])))
  await page.reload()
  await inFront('Objects')
})

check('a handle, a typed number and the dots choose the same widths', ADMIN, async page => {
  await openCharts(page, 'dataset-stats')
  const widths = () => page.evaluate(() => ['from', 'to'].map(side => document.querySelector(`input[aria-label="Width, ${side}"]`).value))
  const filter = () => page.evaluate(() => document.querySelector('[aria-label="Remove the filter Width"]')?.parentElement.innerText)
  await chartOf(page, 'Width')
  const { x, y, width, height } = await (await page.$('[role=slider][aria-label="Width, from"]')).boundingBox()
  await page.mouse.move(x + width / 2, y + height / 2)
  await page.mouse.down()
  await page.mouse.move(x + 90, y + height / 2, { steps: 4 })
  const [from] = await widths()
  assert(+from > 0, `The field says "${from}" while the handle moves`)
  assert(!await filter(), 'The gallery was asked before the handle was let go')
  await page.mouse.up()
  await until(page, from => document.querySelector('[aria-label="Remove the filter Width"]')?.parentElement.innerText.replace(/\D/g, '') === from, `The filter does not begin at ${from}`, from)
  // A number within a bar stays what it is, also when the other handle moves after it
  await page.click('input[aria-label="Width, from"]', { count: 3 })
  await page.keyboard.type('1,283')
  await page.keyboard.press('Enter')
  await until(page, () => document.querySelector('[aria-label="Remove the filter Width"]')?.parentElement.innerText.includes('1,283 or more'), 'The typed number is not the filter')
  await page.focus('[role=slider][aria-label="Width, to"]')
  for (let step = 0; step < 3; step++) await page.keyboard.press('ArrowLeft')
  await until(page, () => /1,283 to [\d,]+ px/.test(document.querySelector('[aria-label="Remove the filter Width"]')?.parentElement.innerText), 'The other handle changed the typed number')
  assert((await widths())[0] === '1283', `The field says ${await widths()}`)
  await click(page, 'Clear Width')
  await findsAll(page)
  // The other handle can be dragged before the keys of the first one are applied
  const to = await (await page.$('[role=slider][aria-label="Width, to"]')).boundingBox()
  await page.focus('[role=slider][aria-label="Width, from"]')
  for (let step = 0; step < 3; step++) await page.keyboard.press('ArrowRight')
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x - 60, to.y + to.height / 2, { steps: 3 })
  await page.mouse.up()
  await until(page, () => /[1-9][\d,]* to [\d,]+ px/.test(document.querySelector('[aria-label="Remove the filter Width"]')?.parentElement.innerText), 'The drag took back what the keys chose')
  await wait(600)
  assert((await widths()).every(Boolean), `One side of the width is open again: ${await widths()}`)
  await click(page, 'Clear Width')
  await findsAll(page)
  // The dots set both, and each of the two charts shows its part
  const dots = await chartOf(page, 'Image size')
  await page.mouse.move(dots.x + dots.width * 0.2, dots.y + dots.height * 0.97)
  await page.mouse.down()
  await page.mouse.move(dots.x + dots.width * 0.7, dots.y + dots.height * 0.2, { steps: 4 })
  const count = imagesIn(await tooltip(page))
  await page.mouse.up()
  await finds(page, count, 'the dots')
  assert((await widths()).every(Boolean), 'The chart of the width does not show what the dots chose')
  await click(page, 'Clear Image size')
  await findsAll(page)
})

check('a chart stays under the pointer when a click changes what is above it', ADMIN, async page => {
  await openCharts(page, 'dataset-stats')
  for (const name of ['Width', 'Blue', 'Brightness']) {
    const { chart, x, y, width, height } = await chartOf(page, name)
    await page.mouse.click(x + width * 0.45, y + height / 2)
    await page.waitForSelector(`[aria-label="Clear ${name}"]`)
    // The numbers of the board come after it
    await until(page, () => /Images\s+[\d,]+\s+of /.test(document.querySelector('[aria-label="At a glance"]').innerText), 'The board does not follow')
    await wait(500)
    const moved = Math.abs((await chart.boundingBox()).y - y)
    assert(moved <= 2, `${name} moved by ${moved} px`)
    await click(page, `Clear ${name}`)
    await findsAll(page)
  }
})

check('the charts of Basic information have every image, or say how many they leave out', ADMIN, async page => {
  const answered = page.waitForResponse(response => response.url().includes('/boards/images') && response.request().method() === 'GET')
  await openCharts(page, 'dataset-stats')
  const { data } = await (await answered).json()
  for (const [name, chart] of [['width', 'Width'], ['height', 'Height'], ['file_size', 'File size'], ['aspect_ratio', 'Aspect ratio']]) {
    const missing = data.total - data.bars[name].counts.reduce((sum, count) => sum + count, 0)
    const said = await (await page.waitForSelector(`section[aria-label="${chart}"]`)).evaluate(tile => /Left out: ([\d,]+)/.exec(tile.innerText)?.[1].replace(/,/g, '') ?? '0')
    assert(+said === missing, `${chart} leaves out ${missing} images and says ${said}`)
  }
})

check('the charts ask again while channels are still being read, and then no more', ADMIN, async page => {
  let waiting = 12, asked = 0
  await page.setRequestInterception(true)
  page.on('request', async request => {
    if (request.method() !== 'GET' || !request.url().includes('/boards/images')) return void request.continue()
    asked++
    const { authorization } = request.headers()
    const body = await (await fetch(request.url(), { headers: { authorization } })).json()
    body.data.channels_waiting = waiting
    await request.respond({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': base, 'access-control-allow-credentials': 'true' }, body: JSON.stringify(body) })
  })
  await openCharts(page, 'dataset-stats')
  await text(page, 'Still to be read from 12 files')
  waiting = 0
  await until(page, () => !document.body.innerText.includes('Still to be read'), 'The charts did not ask again')
  const before = asked
  await wait(4000)
  assert(asked === before, `They asked ${asked - before} more times with nothing left to read`)
})

check('the colors of all pixels show while those of the whole project are still missing', ADMIN, async page => {
  const counts = [...Array(256).keys()]
  await page.setRequestInterception(true)
  page.on('request', async request => {
    if (request.method() !== 'GET' || !request.url().includes('/boards/images')) return void request.continue()
    const { authorization } = request.headers()
    const body = await (await fetch(request.url(), { headers: { authorization } })).json()
    if (request.url().includes('pixels=true')) body.data.pixels = { points: body.data.total === 10000 ? [] : [counts, counts, counts] }
    await request.respond({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': base, 'access-control-allow-credentials': 'true' }, body: JSON.stringify(body) })
  })
  await openCharts(page, 'dataset-stats')
  const { x, y, width, height } = await chartOf(page, 'Width')
  await page.mouse.click(x + width * 0.45, y + height / 2)
  await page.waitForSelector('[aria-label="Clear Width"]')
  await click(page, 'All pixels')
  await page.waitForSelector('[aria-label="Red of all pixels, from dark to light"]')
})

check('a format, a number of channels and annotated or not find what their rows count', ADMIN, async page => {
  for (const [board, chart, chip] of [['dataset-stats', 'Format', 'Format'], ['dataset-stats', 'Channels', 'Channels'], ['annotation-analysis', 'Annotated or not', null]]) {
    await openCharts(page, board)
    const row = await page.waitForSelector(`section[aria-label="${chart}"] li button[aria-pressed]`)
    const title = await row.evaluate(one => one.title)
    await row.click()
    await finds(page, imagesIn(title), `"${title}"`)
    if (chip) {
      await until(page, () => location.search.includes('view='), 'The link does not have the filter')
      await page.goto(page.url())
      await finds(page, imagesIn(title), 'the link')
      await (await page.waitForSelector(`[aria-label="Remove the filter ${chip}"]`)).click()
      await findsAll(page)
      await page.goto('about:blank')
      await page.goto(`${base}/favicon.ico`)
    } else await (await page.waitForSelector(`section[aria-label="${chart}"] li button[aria-pressed=true]`)).click()
  }
  await findsAll(page)
})

check('the charts follow the switch between images and objects', ADMIN, async page => {
  const front = () => page.evaluate(() => document.querySelector('[aria-label="Analytics"] button[aria-pressed=true]')?.innerText)
  const inFront = name => until(page, name => document.querySelector('[aria-label="Analytics"] button[aria-pressed=true]')?.innerText === name, `${name} is not in front`, name)
  await openCharts(page, 'dataset-stats')
  await inFront('Images')
  await page.keyboard.press('o')
  await inFront('Objects')
  await page.reload()
  await page.waitForSelector('[aria-label="Analytics"]')
  await inFront('Objects')
  await page.keyboard.press('o')
  await inFront('Images')
  await page.keyboard.press('o')
  await inFront('Objects')
  await page.evaluate(() => [...document.querySelectorAll('[aria-label="Analytics"] button')].find(button => button.innerText === 'Images').click())
  await inFront('Images')
  await page.keyboard.press('o')
  await until(page, () => !location.search.includes('show=objects'), 'The images are not back')
  assert(await front() === 'Images', `The chosen chart gave way to ${await front()}`)
  await click(page, 'Fold Analytics')
  await page.keyboard.press('o')
  await until(page, () => location.search.includes('show=objects'), 'The objects are not shown')
  assert(!await front(), 'The charts opened by themselves')
})

check('the charts of the objects count what the list of single objects shows', ADMIN, async page => {
  await openCharts(page, 'object-stats', `${EXPLORE}&show=objects`)
  const listed = count => until(page, count => new RegExp(`Objects\\s+${count}\\s+of `).test(document.querySelector('[aria-label="At a glance"]').innerText) && document.body.innerText.includes(`${count} object`), `The list does not have the ${count} objects of the chart`, count)
  for (const name of ['Brightness', 'Blue']) {
    const { x, y, width, height } = await chartOf(page, name)
    await page.mouse.move(x + width * 0.3, y + height / 2)
    await until(page, name => document.querySelector('.fixed.bg-chip')?.innerText.startsWith(name), `${name} says nothing about its bar`, name)
    const [, count] = /([\d,]+) objects? in/.exec(await tooltip(page))
    await page.mouse.click(x + width * 0.3, y + height / 2)
    // The tooltip has the number too
    await page.mouse.move(700, 5)
    await listed(count)
    await click(page, 'Clear filters')
    await until(page, () => !/Objects\s+[\d,]+\s+of /.test(document.querySelector('[aria-label="At a glance"]').innerText), 'The filter was not taken away')
  }
  // Every chart marks the one object under the pointer, and not the others on its image
  const marks = () => page.evaluate(() => document.querySelectorAll('[role=slider][aria-label="Object size"] .bg-\\(--chart-mark\\)').length)
  await chartOf(page, 'Object size')
  await page.hover('[data-object="2"]')
  for (let tries = 0; await marks() !== 1; tries++) {
    assert(tries < 100, `There are ${await marks()} marks for one object`)
    await wait(100)
  }
})

check('the objects can be measured above their charts, and that can be stopped', ADMIN, async page => {
  const progress = (status, done) => ({ status: 200, body: { success: true, message: 'ok', data: { status, done, total: 3000 } } })
  const replies = { '/object-measures': progress('idle', 0) }
  await answer(page, replies)
  await openCharts(page, 'object-stats')
  await text(page, ' objects measured')
  let boards = 0
  page.on('request', request => { if (request.url().includes('/boards/objects')) boards++ })
  const begin = async () => {
    replies['/object-measures'] = progress('waiting', 0)
    await (await page.waitForSelector('[aria-label="Measuring the objects"] button:not([disabled])')).click()
    await text(page, 'Waiting for the background worker')
    replies['/object-measures'] = progress('running', 1200)
    await text(page, 'Measured 1,200 of 3,000 objects')
  }
  const readsAgain = async before => {
    for (let tries = 0; boards === before; tries++) {
      assert(tries < 100, 'The charts did not read the new numbers')
      await wait(100)
    }
  }
  await begin()
  let before = boards
  replies['/object-measures'] = progress('idle', 0)
  await click(page, 'Stop')
  await readsAgain(before)
  await begin()
  before = boards
  replies['/object-measures'] = progress('failed', 1200)
  await text(page, 'The measuring stopped with an error')
  await readsAgain(before)
})

check('each object of Explore has a tile of its own shape, and the keys go from row to row', ADMIN, async page => {
  // The objects of the seed all have one shape, so here each gets one of four
  await page.setRequestInterception(true)
  page.on('request', async request => {
    if (request.method() !== 'GET' || !request.url().includes('/explore/objects?')) return void request.continue()
    const { authorization } = request.headers()
    const body = await (await fetch(request.url(), { headers: { authorization } })).json()
    body.data.objects.forEach((object, place) => {
      const [x, y] = [[45, 5], [30, 10], [20, 20], [5, 20]][place % 4]
      object.outline = [[50, y], [100 - x, 40], [90 - x, 100 - y], [x + 5, 90 - y], [x, 45]]
    })
    await request.respond({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': base, 'access-control-allow-credentials': 'true' }, body: JSON.stringify(body) })
  })
  await page.goto(`${EXPLORE}&show=objects`)
  await page.waitForSelector('[aria-label="Objects"] img')
  const tiles = () => page.evaluate(() => [...document.querySelectorAll('[data-object]')].map(button => {
    const { left, right, top, height } = button.parentElement.getBoundingClientRect()
    return { index: Number(button.dataset.object), left, right, top, height, width: right - left }
  }))
  for (const ground of ['Black', 'Original']) {
    await click(page, ground)
    const all = await tiles()
    const rows = Object.values(Object.groupBy(all, ({ top }) => Math.round(top)))
    const ends = rows.slice(0, 3).map(row => Math.round(Math.max(...row.map(({ right }) => right))))
    assert(Math.max(...ends) - Math.min(...ends) <= 1, `${ground}: the rows end at ${ends}`)
    assert(ground === 'Original' || new Set(all.map(({ width }) => Math.round(width / 10))).size > 3, `${ground}: the tiles all have the same width`)
    assert(rows.every(row => row.every(({ height }) => height === row[0].height)), `${ground}: the tiles of a row differ in height`)
    // What is seen of each picture reaches all four edges, apart from shapes like a line
    const gaps = await page.evaluate(() => [...document.querySelectorAll('[data-object]')].map(button => {
      const ground = button.parentElement.firstElementChild, picture = ground.firstElementChild
      if (!picture) return 0
      const tile = ground.getBoundingClientRect(), { left, top, width, height } = picture.getBoundingClientRect()
      const ratio = tile.width / tile.height
      if (ratio < 0.45 || ratio > 2.4) return 0
      const clip = getComputedStyle(picture.querySelector('img')).clipPath
      const corners = clip === 'none' ? [[0, 0], [100, 100]] : [...clip.matchAll(/([\d.-]+)% ([\d.-]+)%/g)].map(([, x, y]) => [Number(x), Number(y)])
      const [across, down] = [corners.map(([x]) => left + width * x / 100), corners.map(([, y]) => top + height * y / 100)]
      return Math.max(Math.min(...across) - tile.left, tile.right - Math.max(...across), Math.min(...down) - tile.top, tile.bottom - Math.max(...down))
    }))
    assert(Math.max(...gaps) <= 2, `${ground}: up to ${Math.max(...gaps)} px are left beside an object`)
  }
  const focused = () => page.evaluate(() => Number(document.activeElement.dataset.object))
  await page.focus('[data-object="1"]')
  await page.keyboard.press('ArrowDown')
  const one = (await tiles()).find(({ index }) => index === 1)
  const at = await focused(), reached = (await tiles()).find(({ index }) => index === at)
  assert(reached.top > one.top && reached.left < one.right && reached.right > one.left - 10, `Down went from 1 to ${at}`)
  await page.keyboard.press('ArrowUp')
  assert((await tiles()).find(({ index }) => index === 1).top === (await page.evaluate(() => document.activeElement.parentElement.getBoundingClientRect().top)), 'Up did not come back to the first row')
})

check('the menu shows the version under the name, and folds with it', { ...ADMIN, width: 1600 }, async page => {
  await page.goto(`${base}/dashboard`)
  const badge = await page.waitForSelector('aside a[href$="CHANGELOG.md"]')
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const text = await badge.evaluate(element => element.innerText)
  assert(text === `v${version}`, `It says ${text}`)
  const isOnTop = await badge.evaluate(element => { const { left, top, width, height } = element.getBoundingClientRect(); return element.contains(document.elementFromPoint(left + width / 2, top + height / 2)) })
  assert(isOnTop, 'Something covers it')
  await click(page, 'Collapse the menu')
  await until(page, () => !document.querySelector('aside a[href$="CHANGELOG.md"]'), 'It is still there in the narrow menu')
})

check('the check of the images can be started above the charts, which then read the new numbers', ADMIN, async page => {
  const progress = (status, processed) => ({ status: 200, body: { success: true, message: 'ok', data: { job_id: 'made-up', total: 10000, processed, failed: 0, remaining: 10000 - processed, status, progress_pct: processed / 100, started_at: null } } })
  const replies = { '/quality-progress': progress('idle', 0), '/start-quality-job': progress('processing', 0) }
  await answer(page, replies)
  const asked = page.waitForResponse(response => response.url().includes('/boards/images') && response.request().method() === 'GET').then(async response => {
    const body = await response.json()
    return { ...body, data: { ...body.data, channels_waiting: 0 } }
  })
  await openCharts(page, 'dataset-stats')
  await text(page, '10,000 images to check again')
  // While channels are still to be read the charts ask again by themselves, which is not what this is about
  replies['/boards/images'] = { status: 200, body: await asked }
  await page.reload()
  await text(page, '10,000 images to check again')
  let boards = 0
  page.on('request', request => { if (request.url().includes('/boards/images')) boards++ })
  replies['/quality-progress'] = progress('processing', 2500)
  await click(page, 'Check 10,000 images')
  await text(page, 'Checked 2,500 of 10,000 images')
  const before = boards
  replies['/quality-progress'] = progress('completed', 10000)
  for (let tries = 0; boards === before; tries++) {
    assert(tries < 100, 'The charts did not read the new numbers')
    await wait(100)
  }
})

check('a check that does not move says so, and can be stopped', ADMIN, async page => {
  const progress = values => ({ status: 200, body: { success: true, message: 'ok', data: { job_id: 'made-up', total: 369, processed: 0, failed: 0, remaining: 369, status: 'processing', progress_pct: 0, started_at: null, is_stalled: false, ...values } } })
  const replies = { '/quality-progress': progress({}), '/cancel-quality-job': { status: 200, body: { success: true, message: 'ok', data: { cancelled: true, message: '' } } } }
  await answer(page, replies)
  await openCharts(page, 'dataset-stats')
  await text(page, 'Checked 0 of 369 images')
  assert(!await page.evaluate(() => document.body.innerText.includes('has not moved')), 'It warns about a check that has just begun')
  // Images that cannot be read are behind it as well
  replies['/quality-progress'] = progress({ processed: 3, failed: 2, is_stalled: true })
  await text(page, 'Checked 5 of 369 images')
  await text(page, 'The check has not moved for more than a minute')
  replies['/quality-progress'] = progress({ status: 'pending', is_stalled: true })
  await text(page, 'The background worker is busy or not running')
  replies['/quality-progress'] = progress({ status: 'cancelled' })
  await click(page, 'Stop')
  await text(page, '10,000 images to check again')
})

check('charts say when they cannot be read, and when there is nothing to show', ADMIN, async page => {
  await answer(page, { '/boards/images': 500 })
  await openCharts(page, 'dataset-stats')
  await text(page, 'Could not load the charts')
  await answer(page, {})
  await click(page, 'Try again')
  await chartOf(page, 'Brightness')
  const empty = `${base}/dashboard/projects/4?tab=explore`
  await openCharts(page, 'dataset-stats', empty)
  await text(page, 'No images yet')
  await click(page, 'Annotations')
  await text(page, 'Nothing is annotated yet')
  await openCharts(page, 'object-stats', empty)
  await text(page, 'Nothing is annotated yet')
})

check('tags without a group are listed in Explore', ADMIN, async page => {
  const tag = (id, name, category_id) => ({ id, name, category_id, project_id: 1, color: '#ff0000', usage_count: 3 })
  const [alone, grouped] = [tag('a', 'lonely tag', 'none'), tag('b', 'grouped tag', 'group')]
  const group = (id, name, tags) => ({ id, name, display_name: name, project_id: 1, color: '#ff0000', tags, tag_count: 1 })
  await answer(page, {
    '/tag-categories': { status: 200, body: { data: [group('none', 'uncategorized', [alone]), group('group', 'weather', [grouped])] } },
    '/projects/1/tags': { status: 200, body: { data: [alone, grouped] } },
  })
  await page.goto(EXPLORE)
  await page.waitForSelector('[data-image-id]')
  await click(page, 'Filters')
  await text(page, 'lonely tag')
  assert(!(await page.evaluate(() => document.body.innerText.includes('No tags outside of a group'))), 'The section says that it is empty')
})

check('Home tells numbers it could not read apart from zero', ADMIN, async page => {
  await answer(page, { '/jobs/mine': 500, '/projects/overview': 500, '/qc/sessions': 500, '/projects/activity': 500 })
  await page.goto(`${base}/dashboard`)
  await text(page, 'Could not load your jobs')
  await text(page, 'Could not load the progress')
  await text(page, 'Could not load the reviews')
  await text(page, 'Could not load the annotations per day')
  const panels = await page.$eval('main', element => element.innerText)
  assert(!/no job|no images yet|judged yet|\b0\b/i.test(panels), `The panels read "${panels.replace(/\s+/g, ' ')}"`)
})

check('Home leaves out the annotations per day where the server is too old to count them', ADMIN, async page => {
  await answer(page, { '/projects/activity': 422 })
  await page.goto(`${base}/dashboard`)
  await until(page, () => document.querySelector('#quality-heading') && !document.querySelector('#activity-heading'), 'The panel stays, or quality is missing')
})

check('an account that registers between two visits of the users page can be approved', ADMIN, async page => {
  const { access_token } = await newSession(api, ADMIN.as)
  const { data: users } = await (await fetch(`${api}/api/v1/admin/users`, { headers: { Authorization: `Bearer ${access_token}` } })).json()
  const added = { ...users[0], id: '00000000-0000-4000-8000-000000000001', email: 'new@example.com', username: 'new', full_name: 'New Person', role: 'annotator', is_active: false }
  await page.goto(`${base}/dashboard/admin`)
  await text(page, 'annotator1@example.com')
  await page.evaluate(() => document.querySelector('a[href="/dashboard"]').click())
  await until(page, () => location.pathname === '/dashboard', 'Home did not open')
  await answer(page, { '/api/v1/admin/users': { status: 200, body: { data: [...users, added] } } })
  // The list that was read before is no longer fresh
  await page.evaluate(() => { const now = Date.now.bind(Date); Date.now = () => now() + 60_000 })
  await page.evaluate(() => history.back())
  await text(page, 'New Person')
  await until(page, () => [...document.querySelectorAll('main button')].some(button => button.innerText.trim() === 'Approve'), 'The new account has no button to approve it')
  const names = await page.$$eval('main tbody tr', rows => rows.map(row => row.innerText))
  assert(names[0].includes('New Person'), `First stands ${names[0]}`)
})

check('a link to a section in the README preview scrolls there and does not leave the page', ADMIN, async page => {
  await page.goto(`${base}/dashboard/projects/1?tab=readme`)
  await click(page, 'Write the README')
  await click(page, 'Markdown')
  await page.click('textarea')
  await page.keyboard.down('Control')
  await page.keyboard.press('a')
  await page.keyboard.up('Control')
  await page.evaluate(value => document.execCommand('insertText', false, value), `[Go there](#the-labels)\n\n${'A line.\n\n'.repeat(60)}## The labels\n\n${'A line.\n\n'.repeat(60)}`)
  await until(page, () => document.querySelector('.readme-preview #the-labels'), 'The preview has no heading')
  const before = page.url()
  await page.evaluate(() => { window.isSamePage = true })
  await click(page, 'Go there')
  await wait(1500)
  const place = await page.evaluate(() => ({ isSamePage: window.isSamePage, dialogs: document.querySelectorAll('[role=dialog], [role=alertdialog]').length, top: document.querySelector('.readme-preview #the-labels')?.getBoundingClientRect().top, scrolled: scrollY }))
  assert(place.isSamePage && place.dialogs === 0 && page.url() === before, `The page was left: ${JSON.stringify(place)} ${page.url()}`)
  assert(place.top >= 109 && place.top < 200, `The heading stands at ${place.top} px: ${JSON.stringify(place)}`)
})

check('progress is shown, also by a browser that cannot round it', ADMIN, async page => {
  const widths = () => page.$$eval('main .text-brand-500.absolute', marks => marks.map(mark => mark.getBoundingClientRect().width))
  await page.goto(`${base}/dashboard`)
  await until(page, () => document.querySelector('main .text-brand-500.absolute'), 'Home shows no progress')
  assert((await widths()).some(width => width > 0), 'Every bar is empty')
  await page.evaluate(() => {
    const drop = rules => {
      for (let index = rules.length - 1; index >= 0; index--) {
        if (rules[index] instanceof CSSSupportsRule && rules[index].conditionText.includes('round(')) rules[index].parentRule ? rules[index].parentRule.deleteRule(index) : rules[index].parentStyleSheet.deleteRule(index)
        else if (rules[index].cssRules?.length) drop(rules[index].cssRules)
      }
    }
    for (const sheet of document.styleSheets) drop(sheet.cssRules)
  })
  assert((await widths()).some(width => width > 0), 'Every bar is empty without round()')
})

check('Home waits for the projects before it says that none matches', ADMIN, async page => {
  await answer(page, {
    '/jobs/mine': { status: 200, body: { data: { next: [], has_more_next: false, to_review: [], has_more_to_review: false } } },
    '/projects/overview': 'waiting',
    '/api/v1/projects': 'waiting',
  })
  await page.goto(`${base}/dashboard`)
  await text(page, 'No open job is assigned to you')
  await wait(300)
  assert(!(await page.evaluate(() => document.body.innerText.includes('No project matches'))), 'It says that no project matches')
})

check('/ goes to the search field, but not out of a dialog', ADMIN, async page => {
  const inSearch = () => page.evaluate(() => document.activeElement?.matches('main input[type=search]') ?? false)
  await page.goto(`${base}/dashboard/projects`)
  await text(page, 'Project 20')
  await page.keyboard.press('/')
  assert(await inSearch(), 'The search field has no focus')
  await click(page, 'New project')
  await page.waitForSelector('[role=dialog]')
  await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].at(-1).focus())
  await page.keyboard.press('/')
  assert(!(await inSearch()), 'The focus left the dialog')
})

check('the keys of Explore work after an image was ticked, and a model that is loading is not missing', ADMIN, async page => {
  const overlays = () => page.evaluate(() => [...document.querySelectorAll('button')].find(button => button.innerText.trim() === 'Overlays')?.getAttribute('aria-pressed'))
  await answer(page, { '/api/v1/models': 'waiting' })
  await page.goto(EXPLORE)
  await page.waitForSelector('[data-image-id]')
  const before = await overlays()
  await page.$eval('[data-image-id] [data-tile-control=select]', box => box.click())
  await text(page, '1 image selected')
  await page.keyboard.press('a')
  await until(page, value => [...document.querySelectorAll('button')].find(button => button.innerText.trim() === 'Overlays').getAttribute('aria-pressed') !== value, 'The key A did nothing', before)
  await click(page, 'Classify')
  await wait(500)
  assert(!(await page.evaluate(() => document.body.innerText.includes('No model can classify images'))), 'It says that there is no model')
})

for (const size of ['m', 'l']) check(`thumbnails that Explore loads ahead have the size of its tiles, in grid ${size}`, ADMIN, async page => {
  await page.evaluate(value => localStorage.setItem('explore-grid-size', value), size)
  await page.goto(EXPLORE)
  await page.waitForSelector('[data-image-id] img')
  const sizes = new Map()
  page.on('request', request => {
    const { pathname, searchParams } = new URL(request.url())
    // The small previews of a project use 1x, which no tile of these grids does
    if (/thumbnail/.test(pathname) && !['1x', null].includes(searchParams.get('size')) && request.method() === 'GET') sizes.set(pathname, (sizes.get(pathname) ?? new Set()).add(searchParams.get('size')))
  })
  await page.goto(`${base}/dashboard/projects/1?tab=tasks`, { waitUntil: 'networkidle0' })
  for (let tries = 0; sizes.size === 0; tries++) {
    assert(tries < 100, 'No thumbnail was loaded ahead')
    await wait(100)
  }
  await click(page, 'Explore')
  await page.waitForSelector('[data-image-id] img')
  await wait(1000)
  const twice = [...sizes].filter(([, all]) => all.size > 1).map(([path, all]) => `${path.split('/').at(-1)} (${[...all].join(', ')})`)
  assert(twice.length === 0, `${twice.length} of ${sizes.size} thumbnails were loaded in two sizes: ${twice.slice(0, 5).join(', ')}`)
})

check('Explore stops loading the thumbnails that were scrolled past', ADMIN, async page => {
  await page.goto(EXPLORE)
  await page.waitForSelector('[data-image-id] img')
  const open = new Set()
  await page.setRequestInterception(true)
  // The thumbnails stay on their way
  page.on('request', request => {
    if (!/thumbnail/.test(request.url()) || request.method() !== 'GET') return request.continue()
    open.add(request)
  })
  page.on('requestfailed', request => open.delete(request))
  await page.evaluate(async () => {
    const list = [...document.querySelectorAll('main *')].find(element => element.querySelector('[data-image-id]') && element.scrollHeight > element.clientHeight + 500 && /auto|scroll/.test(getComputedStyle(element).overflowY))
    for (let step = 0; step < 12; step++) {
      list.scrollTop += 900
      await new Promise(resolve => setTimeout(resolve, 120))
    }
  })
  await wait(500)
  const tiles = await page.$$eval('[data-image-id]', all => all.length)
  assert(open.size > 0, 'Nothing was asked for')
  assert(open.size <= tiles + 16, `${open.size} thumbnails are on their way for ${tiles} tiles`)
})

check('on a large screen the menu folds and stays so, and lists stop growing', { ...ADMIN, width: 2250, height: 1200 }, async page => {
  const menu = () => page.$eval('aside', element => element.getBoundingClientRect().width)
  const tabs = () => page.$eval('nav[aria-label="Project"]', element => element.getBoundingClientRect().left)
  await page.goto(`${base}/dashboard/projects/1?tab=tasks`, { waitUntil: 'networkidle2' })
  assert(await menu() === 224, `The menu is ${await menu()} px wide`)
  const list = await page.$eval('ul[aria-label^="Tasks, split"]', element => element.getBoundingClientRect().width)
  assert(list <= 1440, `The list is ${list} px wide`)
  const before = await tabs()
  await page.goto(EXPLORE)
  await page.waitForSelector('[data-image-id]')
  assert(await tabs() === before, 'The sections of the project moved')
  await click(page, 'Collapse the menu')
  await until(page, () => document.activeElement?.getAttribute('aria-label') === 'Expand the menu', 'The button lost the focus')
  assert(await menu() === 72, 'The menu did not fold')
  await page.reload()
  await page.waitForSelector('aside')
  assert(await menu() === 72, 'The menu opened again by itself')
})

check('the crystal of the folded menu turns into the button that opens it', { ...ADMIN, width: 1280 }, async page => {
  const opacity = selector => page.waitForFunction(value => getComputedStyle(document.querySelector(value[0])).opacity === value[1], { timeout: 5000 }, selector).catch(() => { throw new Error(`${selector[0]} has not the opacity ${selector[1]}`) })
  const button = 'button[aria-label="Expand the menu"]'
  await page.goto(`${base}/dashboard`)
  await page.waitForSelector(button)
  await page.mouse.move(700, 500)
  await opacity([button, '0'])
  await page.hover(button)
  await opacity([button, '1'])
  await opacity(['aside a[href="/"]', '0'])
  await page.click(button)
  await until(page, () => document.querySelector('aside').getBoundingClientRect().width === 224, 'The menu did not open')
  await opacity(['aside a[href="/"]', '1'])
})

check('the menu slides for the mouse, turns around half way, and changes at once for a key', { ...ADMIN, width: 1280 }, async page => {
  await page.goto(`${base}/dashboard`)
  await page.waitForSelector('aside button[aria-label="Expand the menu"]')
  /** Press the button, stop what moves after so many ms, and tell where the edges are before and after. */
  const press = (at, detail = 1) => page.evaluate(async (at, detail) => {
    const edges = () => ({ menu: document.querySelector('[data-nav=ground]').getBoundingClientRect().right, page: document.querySelector('#main').getBoundingClientRect().left })
    const slides = () => document.getAnimations().filter(animation => animation.effect.target.matches('[data-nav=ground], #main'))
    const before = edges()
    document.querySelector('[data-nav=toggle]').dispatchEvent(new MouseEvent('click', { bubbles: true, detail }))
    await new Promise(resolve => setTimeout(resolve))
    for (const animation of slides()) { animation.pause(); animation.currentTime = 0 }
    const start = edges(), count = slides().length
    for (const animation of slides()) animation.currentTime = at
    return { before, start, count, now: edges() }
  }, at, detail)
  const isNear = (one, other) => Math.abs(one - other) < 1

  const opening = await press(60)
  assert(opening.count === 2 && isNear(opening.start.menu, 72) && isNear(opening.start.page, 72), `Opening starts at ${JSON.stringify(opening)}`)
  assert(opening.now.menu > 80 && opening.now.menu < 220 && isNear(opening.now.menu, opening.now.page), `The page and the menu are apart: ${JSON.stringify(opening)}`)
  const back = await press(1000)
  assert(isNear(back.start.menu, opening.now.menu) && isNear(back.start.page, opening.now.page), `Turning around jumps: ${JSON.stringify(back)}`)
  assert(isNear(back.now.menu, 72) && isNear(back.now.page, 72), `The menu did not fold: ${JSON.stringify(back)}`)
  const byKey = await press(0, 0)
  assert(byKey.count === 0 && isNear(byKey.now.menu, 224) && isNear(byKey.now.page, 224), `A key makes it slide: ${JSON.stringify(byKey)}`)
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
  const calm = await press(0)
  assert(calm.count === 0 && isNear(calm.now.menu, 72), `It slides with reduced motion: ${JSON.stringify(calm)}`)
})

check('the path of a task leads to its project and to the tasks', ADMIN, async page => {
  await page.goto(`${base}/dashboard/projects/1?tab=tasks`)
  await page.waitForSelector('h1 .project-box.is-found')
  await page.waitForSelector('main a[href$="/tasks/1"]')
  await page.evaluate(() => document.querySelector('main a[href$="/tasks/1"]').click())
  await text(page, 'Job #1')
  assert(!(await page.$('.project-box.is-found')), 'The project is found again on its own page')
  const links = await page.$$eval('nav[aria-label=Path] a', elements => elements.map(element => [element.innerText.trim(), element.getAttribute('href')]))
  assert(links.length === 2 && links[0][1] === '/dashboard/projects/1' && links[1][0] === 'Tasks' && links[1][1] === '/dashboard/projects/1?tab=tasks', `The path is ${JSON.stringify(links)}`)
  await page.click('nav[aria-label=Path] a:last-of-type')
  await until(page, () => location.search === '?tab=tasks' && document.querySelector('h1 .project-box'), 'The tasks did not open')
})

for (const path of ['', '/projects', '/projects/1?tab=tasks', '/projects/1/tasks/1', '/files', '/qc', '/models', '/admin', '/profile']) check(`/dashboard${path} ends where its content ends`, ADMIN, async page => {
  await page.goto(`${base}/dashboard${path}`, { waitUntil: 'networkidle2' })
  const extra = await page.evaluate(() => document.documentElement.scrollHeight - Math.round(document.querySelector('main').getBoundingClientRect().bottom + scrollY))
  assert(extra <= 1, `Below the page are ${extra} empty px`)
})

for (const path of ['', '/projects', '/projects/1', '/projects/1/tasks/1', '/projects/1?tab=explore', '/projects/1?tab=configuration', '/files', '/qc', '/storage', '/models', '/admin', '/profile']) check(`/dashboard${path} does not scroll sideways on a phone`, { ...ADMIN, width: 390, height: 844 }, async page => {
  await page.goto(`${base}/dashboard${path}`, { waitUntil: 'networkidle2' })
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  assert(extra <= 0, `The page is ${extra} px too wide`)
})

const chosen = checks.filter(({ name }) => name.includes(only))
const failed = await runAll(chosen, { workers: +arg('workers', '8'), launch, run })
console.log(failed ? `${failed} of ${chosen.length} failed` : `all ${chosen.length} passed`)
process.exitCode = failed ? 1 : 0
