// Checks the pages around the canvas in a real browser, against a running stack seeded by apps/api-core/bench/seed_realistic.py. It writes nothing: states that need a fresh install or a failing server are made by answering the browser's own requests.
//
//   node tests/page-journeys.mjs --base http://localhost:18712 [--only "part of a name"]
import puppeteer from 'puppeteer'

const argument = process.argv.indexOf('--base')
const base = argument > 0 ? process.argv[argument + 1] : 'http://localhost:18712'
const only = process.argv[process.argv.indexOf('--only') + 1 || Infinity]
const PASSWORD = 'Bench-pass-2026!'
const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
let failures = 0

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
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

/** Answer the requests whose address contains one of the keys: with a status, or with { status, body }. */
async function answer(page, replies) {
  page.removeAllListeners('request')
  await page.setRequestInterception(true)
  page.on('request', request => {
    const key = Object.keys(replies).find(part => request.url().includes(part))
    if (!key || request.method() === 'OPTIONS') return request.continue()
    const reply = replies[key]
    if (reply === 'unreachable') return request.abort('connectionrefused')
    return request.respond({
      status: reply.status ?? reply,
      headers: { 'Access-Control-Allow-Origin': base, 'Access-Control-Allow-Credentials': 'true' },
      contentType: 'application/json',
      body: JSON.stringify(reply.body ?? { success: false, message: 'Simulated failure', data: null }),
    })
  })
}

/** Run one check in a session of its own, signed in as the given account or as nobody. */
async function check(name, { as, width = 1440, height = 900 }, run) {
  if (only && !name.includes(only)) return
  const context = await browser.createBrowserContext()
  const page = await context.newPage()
  const crashes = []
  page.on('pageerror', error => crashes.push(error.message))
  await page.setViewport({ width, height })
  try {
    if (as) {
      await page.goto(`${base}/login`, { waitUntil: 'networkidle2' })
      await page.type('#email', as)
      await page.type('#password', PASSWORD)
      await page.keyboard.press('Enter')
      await until(page, () => location.pathname === '/dashboard', `${as} could not sign in`)
    }
    await run(page)
    assert(crashes.length === 0, `The page threw: ${crashes[0]}`)
    console.log(`PASS ${name}`)
  } catch (error) {
    failures++
    console.log(`FAIL ${name}\n     ${error.message}`)
  } finally {
    await context.close()
  }
}

const ADMIN = { as: 'admin@example.com' }
const ANNOTATOR = { as: 'annotator1@example.com' }
const NOBODY = {}
const EXPLORE = `${base}/dashboard/projects/1?tab=explore`

await check('a new install leads from sign-in to the first account', NOBODY, async page => {
  await answer(page, { 'first-user-check': { status: 200, body: { success: true, message: 'ok', data: { is_first_user: true } } } })
  await page.goto(`${base}/login`)
  await until(page, () => location.pathname === '/register', 'The sign-in page did not lead to the first account')
})

await check('signing in works while the check for a new install fails', NOBODY, async page => {
  await answer(page, { 'first-user-check': 500 })
  await page.goto(`${base}/login`, { waitUntil: 'networkidle2' })
  await page.type('#email', ADMIN.as)
  await page.type('#password', PASSWORD)
  await page.keyboard.press('Enter')
  await until(page, () => location.pathname === '/dashboard', 'Could not sign in')
})

await check('a wrong password is explained and keeps what was typed', NOBODY, async page => {
  await page.goto(`${base}/login`, { waitUntil: 'networkidle2' })
  await page.type('#email', ADMIN.as)
  await page.type('#password', 'not-the-password')
  await page.keyboard.press('Enter')
  await page.waitForSelector('[role=alert]', { timeout: 5000 })
  await wait(700)
  assert(await page.$('[role=alert]'), 'The message went away by itself')
  assert(await page.$eval('#email', input => input.value) === ADMIN.as, 'The email was lost')
})

await check('an admin can open the users page by its address', ADMIN, async page => {
  await page.goto(`${base}/dashboard/admin`)
  await text(page, 'annotator1@example.com')
  assert(new URL(page.url()).pathname === '/dashboard/admin', 'The admin was sent away')
})

await check('an annotator is kept out of the users page', ANNOTATOR, async page => {
  await page.goto(`${base}/dashboard/admin`)
  await until(page, () => location.pathname === '/dashboard', 'The annotator stayed')
})

await check('a session outlives an API that is down, and the page offers a retry', ADMIN, async page => {
  await answer(page, { '/api/v1/': 'unreachable' })
  await page.goto(`${base}/dashboard/projects`)
  await text(page, 'Try again')
  assert(new URL(page.url()).pathname === '/dashboard/projects', 'The person was signed out')
  await answer(page, {})
  await click(page, 'Try again')
  await text(page, 'Project 20')
})

await check('the overview has no empty figures', ADMIN, async page => {
  await text(page, 'All projects')
  await page.waitForNetworkIdle()
  const dashes = await page.$$eval('main *', elements => elements.filter(e => !e.children.length && ['-', '–'].includes(e.textContent.trim())).length)
  assert(dashes === 0, `${dashes} figures show only a dash`)
})

await check('the overview finds open jobs in an old project', ANNOTATOR, async page => {
  // Opening the job would start it, so its link is enough.
  await until(page, () => document.querySelector('main a[href^="/annotation?jobId="]'), 'No job is offered')
})

await check('? opens the list of shortcuts', ADMIN, async page => {
  await page.goto(`${base}/annotation?jobId=1`)
  await page.waitForSelector('canvas', { timeout: 30000 })
  await wait(1000)
  await page.keyboard.down('Shift')
  await page.keyboard.press('?')
  await page.keyboard.up('Shift')
  await until(page, () => /shortcuts/i.test(document.querySelector('[role=dialog]')?.innerText ?? ''), 'No list of shortcuts opened')
})

await check('messages still come and go after a visit to the canvas', ADMIN, async page => {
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

await check('a project without a README opens on its tasks', ADMIN, async page => {
  await page.goto(`${base}/dashboard/projects/1`)
  await text(page, 'Task 1')
  assert(await page.$$eval('main a[aria-current=page]', tabs => tabs.some(tab => /tasks/i.test(tab.innerText))), 'Another tab is open')
})

await check('the cards of the pages have a visible edge', ADMIN, async page => {
  for (const path of ['/projects/1?tab=readme', '/projects/1/tasks/1', '/models', '/storage', '/admin', '/profile']) {
    await page.goto(`${base}/dashboard${path}`, { waitUntil: 'networkidle2' })
    await page.waitForSelector('main .surface', { timeout: 15000 }).catch(() => { throw new Error(`/dashboard${path} has no card`) })
    const edges = await page.$$eval('main .surface', cards => cards.map(card => {
      const { borderTopWidth, borderTopColor, backgroundColor } = getComputedStyle(card)
      return { width: parseFloat(borderTopWidth), isSeen: borderTopColor !== backgroundColor && !/, 0\)$/.test(borderTopColor) }
    }))
    assert(edges.every(({ width, isSeen }) => width >= 1 && isSeen), `/dashboard${path} has cards with these edges: ${JSON.stringify(edges)}`)
  }
})

for (const width of [1280, 1440]) {
  await check(`the Explore toolbar is one row without overlaps at ${width} px`, { ...ADMIN, width }, async page => {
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

await check('file names on the tiles stay clear of the checkbox', ADMIN, async page => {
  await page.goto(EXPLORE)
  await page.waitForSelector('[data-image-id] [title*="."]')
  const covered = await page.$$eval('[data-image-id]', tiles => tiles.filter(tile => {
    const name = tile.querySelector('[title*="."]')?.getBoundingClientRect()
    const box = tile.querySelector('[aria-label^="Select "]')?.getBoundingClientRect()
    return name && box && name.left < box.right && name.right > box.left && name.top < box.bottom && name.bottom > box.top
  }).length)
  assert(covered === 0, `${covered} names are covered`)
})

await check('the folder filter asks for the folders only when opened, explains a failure and retries', ADMIN, async page => {
  let reads = 0
  page.on('response', response => { if (/images\/(directories|names)|page_size=200/.test(response.url())) reads++ })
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

await check('the image filter finds images by name in a list that is asked for once', ADMIN, async page => {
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

await check('leaving a range field untouched adds no filter', ADMIN, async page => {
  await page.goto(EXPLORE)
  await page.waitForSelector('[data-image-id]')
  await click(page, 'Filters')
  const field = await page.waitForSelector('input[inputmode=decimal]', { timeout: 10000 })
  await field.focus()
  await page.keyboard.press('Tab')
  await wait(600)
  assert(!(await page.evaluate(() => document.body.innerText.includes('Clear filters'))), 'A filter was added')
})

await check('a review can be opened for a project by its address', ADMIN, async page => {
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
await check('a viewer can look through a review but not judge, publish or delete it', ANNOTATOR, async page => {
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
  await click(page, 'Continue: A review')
  await page.waitForSelector('[role=group][aria-label="Your verdict"]')
  const offered = await buttons()
  for (const name of ['Good', 'Refine', 'Bad', 'Publish', 'Undo']) assert(offered.includes(name), `A maintainer has no button "${name}"`)
})

await check('deleting a person who owns projects needs their name typed out', ADMIN, async page => {
  const sent = []
  await answer(page, { '/api/v1/admin/users/': { status: 409, body: { message: 'This user owns 2 project(s): Birds, Cars. Deleting the user would delete them and everything in them; repeat the request with delete_projects=true to do that.' } } })
  page.on('request', request => { if (request.method() === 'DELETE') sent.push(request.url()) })
  await page.goto(`${base}/dashboard/admin`)
  await click(page, 'Delete Annotator 2')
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
  await click(page, 'Delete Annotator 2')
  await click(page, 'Delete user')
  await text(page, 'Worded in another way')
  await page.waitForSelector('[role=dialog] input')
  assert(sent.length >= 2 && !sent[0].includes('delete_projects') && sent[1].includes('delete_projects=true'), `Sent: ${sent.join(', ')}`)
})

await check('only system admins are offered to archive a project', ANNOTATOR, async page => {
  const canArchive = () => page.evaluate(() => !!document.querySelector('button[aria-label^="Archive "]'))
  await page.goto(`${base}/dashboard/projects`, { waitUntil: 'networkidle2' })
  await text(page, 'Street scenes')
  assert(!(await canArchive()), 'A member is offered an archive button that the API refuses')
})

await check('one refused file does not stop the others, and has its reason next to it', ADMIN, async page => {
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

await check('a dialog closes on Escape and gives the focus back', ADMIN, async page => {
  await page.goto(`${base}/dashboard/projects`)
  await text(page, 'Project 20')
  await click(page, 'New project')
  await page.waitForSelector('[role=dialog]')
  assert(await page.evaluate(() => document.querySelector('[role=dialog]').contains(document.activeElement)), 'The focus stayed behind the dialog')
  await page.keyboard.press('Escape')
  await until(page, () => !document.querySelector('[role=dialog]'), 'The dialog stayed open')
  await until(page, () => /new project/i.test(document.activeElement?.innerText ?? ''), 'The focus was lost')
})

for (const width of [1024, 1280]) await check(`tables show their last column at ${width} px`, { ...ADMIN, width }, async page => {
  for (const path of ['/projects/1/tasks/1', '/admin']) {
    await page.goto(`${base}/dashboard${path}`, { waitUntil: 'networkidle2' })
    await page.waitForSelector('table')
    const hidden = await page.evaluate(() => Math.max(...[...document.querySelectorAll('table')].map(table => table.scrollWidth - table.parentElement.clientWidth)))
    assert(hidden <= 0, `${hidden} px of a table on /dashboard${path} are out of sight`)
  }
})

await check('a phone shows every button of a job', { ...ADMIN, width: 390, height: 844 }, async page => {
  await page.goto(`${base}/dashboard/projects/1/tasks/1`)
  await text(page, 'Accept')
  const { count, cut } = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll('main button')].filter(button => /^(Mark as done|Return|Accept)$/.test(button.innerText.trim()))
    const isCut = button => { const { left, right } = button.getBoundingClientRect(); return left < 0 || right > innerWidth }
    return { count: buttons.length, cut: buttons.filter(isCut).length }
  })
  assert(count >= 3 && cut === 0, `${cut} of ${count} buttons are out of sight`)
})

await check('the filters open beside the gallery and only the full view takes the title away', ADMIN, async page => {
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

await check('a label filters the images, with a confidence, in the link and in the export', ADMIN, async page => {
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

await check('each verdict opens its images, and the end of a review lists what needs work', ADMIN, async page => {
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

await check('a verdict can be taken back from its list, and that image comes next', ANNOTATOR, async page => {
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

for (const width of [1024, 390]) await check(`finished jobs show no share, and an approved one can be returned, at ${width} px`, { ...ADMIN, width }, async page => {
  const job = (id, status) => ({ id, name: null, status, is_archived: false, assignee_id: null, assignee: null, task_id: 1, total_images: 3, annotated_images: 1, rejection_reason: null, version: 1, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' })
  await answer(page, { '/tasks/1/jobs': { status: 200, body: { data: [job(901, 'approved'), job(902, 'in_progress'), job(903, 'completed')] } } })
  await page.goto(`${base}/dashboard/projects/1/tasks/1`)
  await text(page, 'Accept')
  const [approved, open, completed] = await page.evaluate(() => [901, 902, 903].map(id =>
    [...document.querySelectorAll('main tr, main li')].find(row => row.innerText.includes(`#${id}`)).innerText.replace(/\s+/g, ' ')))
  for (const row of [approved, completed]) assert(row.includes('1 of 3 with annotations') && !row.includes('%'), `A finished job reads "${row}"`)
  assert(open.includes('33%'), `An open job reads "${open}"`)
  assert(approved.includes('Return') && !approved.includes('Accept'), `An approved job reads "${approved}"`)
})

await check('the assignee picker leads to the members, but a filter does not', ADMIN, async page => {
  await page.goto(`${base}/dashboard/projects/1?tab=tasks`)
  await page.waitForSelector('button[aria-label^="Assignee of "]')
  await until(page, () => !document.querySelector('main .skeleton'), 'The task list keeps loading')
  await page.click('button[aria-label^="Assignee of "]')
  await until(page, () => [...document.querySelectorAll('[role=option]')].at(-1)?.innerText.includes('Add someone to the project'), 'The last row does not lead to the members')
  await (await page.$$('[role=option]')).at(-1).click()
  await until(page, () => location.search.includes('configuration') && location.hash === '#members', 'The members did not open')
  await text(page, 'Add member')
  await page.goto(`${base}/dashboard/projects/1/tasks/1`)
  await click(page, 'Filter by assignee: Anyone')
  await text(page, 'Annotator 2')
  await wait(500)
  assert(!(await page.evaluate(() => document.body.innerText.includes('Add someone to the project'))), 'A filter offers to add members')
})

await check('a project can be renamed, but not to nothing', ADMIN, async page => {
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

await check('on a large screen the menu folds and stays so, and lists stop growing', { ...ADMIN, width: 2250, height: 1200 }, async page => {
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

await check('no page scrolls sideways on a phone', { ...ADMIN, width: 390, height: 844 }, async page => {
  for (const path of ['', '/projects', '/projects/1', '/projects/1/tasks/1', '/projects/1?tab=explore', '/projects/1?tab=configuration', '/files', '/qc', '/storage', '/models', '/admin', '/profile']) {
    await page.goto(`${base}/dashboard${path}`, { waitUntil: 'networkidle2' })
    const extra = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert(extra <= 0, `/dashboard${path} is ${extra} px too wide`)
  }
})

await browser.close()
if (failures) {
  console.log(`${failures} failed`)
  process.exitCode = 1
}
