// Drives the annotation page in a real browser and reads the result back through the API. Used by annotation-page.mjs and annotation-look.mjs.
import { mkdirSync } from 'node:fs'
import puppeteer from 'puppeteer'
import { PASSWORD, newSession, remember } from './parallel.mjs'

export const wait = ms => new Promise(r => setTimeout(r, ms))

export const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 ? process.argv[i + 1] : fallback
}
export const flag = name => process.argv.includes(`--${name}`)

/** Poll `read` until `ok` accepts its value; returns the value, or throws with the last one seen. */
export async function until(read, ok, what, timeout = 15000) {
  const end = Date.now() + timeout
  let value
  for (;;) {
    value = await read()
    if (ok(value)) return value
    if (Date.now() > end) throw new Error(`${what}: still ${JSON.stringify(value)?.slice(0, 600)} after ${timeout} ms`)
    await wait(50)
  }
}

export class Api {
  constructor(url) { this.url = url }

  async login(username = 'admin@example.com', password = PASSWORD) { this.token = (await newSession(this.url, username, password)).access_token }

  async call(path, options = {}) {
    const response = await fetch(`${this.url}/api/v1${path}`, {
      ...options,
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json', ...options.headers },
    })
    if (!response.ok) throw new Error(`${options.method ?? 'GET'} ${path} answered ${response.status}: ${(await response.text()).slice(0, 300)}`)
    return (await response.json()).data
  }

  async images(job) { return (await this.call(`/jobs/${job}/images?page_size=200`)).images }

  async labels(job) { return (await this.call(`/jobs/${job}`)).labels }

  /** Every annotation of an image in pixels, in the order the page draws them (boxes first, then polygons). */
  async stored(image) {
    const { detections, segmentations } = await this.call(`/images/${image.id}/annotations`)
    return [
      ...detections.map(d => ({
        id: d.id, type: 'rectangle', labelId: d.label_id, attributes: d.attributes, frontendId: d.attributes?.frontendId,
        x: d.x_min * image.width, y: d.y_min * image.height,
        width: (d.x_max - d.x_min) * image.width, height: (d.y_max - d.y_min) * image.height,
      })),
      ...segmentations.map(s => ({
        id: s.id, type: 'polygon', labelId: s.label_id, attributes: s.attributes, frontendId: s.attributes?.frontendId,
        points: s.polygon.map(([x, y]) => [x * image.width, y * image.height]),
      })),
    ]
  }

  /** Replace everything on an image with the given shapes (pixels). */
  async reset(job, image, shapes = []) {
    const old = await this.stored(image)
    const data = {}
    // The page uses the front-end ID as the ID of the shape, so it has to differ between images.
    const of = type => shapes.map((s, i) => ({ ...s, key: s.key ?? `fixture-${i}-${image.id}` })).filter(s => s.type === type)
    data.detections = {
      created: of('rectangle').map(s => ({
        label_id: s.labelId, source: 'manual', attributes: { frontendId: s.key },
        x_min: s.x / image.width, y_min: s.y / image.height, x_max: (s.x + s.width) / image.width, y_max: (s.y + s.height) / image.height,
      })),
      updated: [], deleted: old.filter(s => s.type === 'rectangle').map(s => s.id),
    }
    data.segmentations = {
      created: of('polygon').map(s => ({
        label_id: s.labelId, format: 'polygon', source: 'manual', attributes: { frontendId: s.key },
        polygon: s.points.map(([x, y]) => [x / image.width, y / image.height]),
      })),
      updated: [], deleted: old.filter(s => s.type === 'polygon').map(s => s.id),
    }
    await this.call(`/jobs/${job}/annotations/sync`, { method: 'POST', body: JSON.stringify({ images: { [image.id]: data } }) })
    return until(() => this.stored(image), now => now.length === shapes.length && !now.some(s => old.some(o => o.id === s.id)), 'reset image')
  }
}

export async function launch() {
  if (arg('shots')) mkdirSync(arg('shots'), { recursive: true })
  // The size from the start, because a page that opens in a new tab looks at it before a test can set it
  return puppeteer.launch({ headless: true, defaultViewport: { width: 1440, height: 900 }, args: ['--no-sandbox', '--disable-dev-shm-usage', '--window-size=1440,900'] })
}

export class AnnotationPage {
  constructor(browser, base, api) { Object.assign(this, { browser, base, api, problems: [], notes: [] }) }

  /** Open an isolated browser context that is already signed in. */
  async start({ autosaveMs = 800, appearance, user = 'admin@example.com' } = {}) {
    this.context = await this.browser.createBrowserContext()
    await this.context.overridePermissions(this.base, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']).catch(() => {})
    await this.watch(await this.context.newPage())
    await remember(this.page, this.base, await newSession(this.api.url, user), {
      autoSaveConfig: JSON.stringify({ enabled: true, intervalMs: autosaveMs }),
      ...(appearance && { annotationAppearanceSettings: JSON.stringify(appearance) }),
    })
  }

  /** Go on in this tab, and note what goes wrong in it. */
  async watch(page) {
    this.page = page
    await page.setViewport({ width: 1440, height: 900 })
    page.on('pageerror', e => this.problems.push(`page error: ${e.message}`))
    // Shown with a failing test, to tell a page that is wrong from a service that did not answer.
    page.on('requestfailed', r => this.notes.push(`request failed: ${r.method()} ${r.url()} ${r.failure()?.errorText}`))
    page.on('response', r => { if (r.status() >= 400) this.notes.push(`answered ${r.status()}: ${r.request().method()} ${r.url()}`) })
    page.on('console', m => { if (m.type() === 'error') this.notes.push(`console: ${m.text().slice(0, 300)}`) })
    page.on('dialog', d => { this.lastDialog = d.type(); void d.accept() })
  }

  /** Fill in the sign-in page, which is open or about to be. */
  async signIn(user) {
    await this.page.waitForFunction(() => location.pathname === '/login' && document.querySelectorAll('input').length >= 2, { timeout: 20000 })
    const inputs = await this.page.$$('input')
    await inputs[0].type(user)
    await inputs[1].type(PASSWORD)
    await this.page.keyboard.press('Enter')
    await this.page.waitForFunction(() => !location.pathname.startsWith('/login'), { timeout: 20000 })
  }

  async open(job, image, { ready = true } = {}) {
    this.job = job
    this.image = image
    await this.page.goto(`${this.base}/annotation?jobId=${job}&imageId=${image.shared_image_id}`, { waitUntil: 'domcontentloaded' })
    if (ready) await this.ready(image)
  }

  async close() { await this.context.close() }

  text() { return this.page.evaluate(() => document.body.innerText) }

  /** Position and total as the bar above the canvas shows them, and how many annotations the list has. */
  async header() {
    const [text, listed] = await this.page.evaluate(() => [
      document.body.innerText,
      document.querySelector('button[title^="Show all annotations ("]')?.title ?? document.querySelector('[data-annotation-count]')?.title ?? '',
    ])
    const m = text.match(/Image (\d+) of (\d+)/)
    return m && { number: +m[1], images: +m[2], annotations: +(listed.match(/[\d,]+/)?.[0].replace(/,/g, '') ?? 0) }
  }

  /** Wait until the given image is on the canvas with its annotations loaded. */
  async ready(image = this.image) {
    this.image = image
    const number = image.sequence_number + 1
    await until(() => this.header(), h => h?.number === number, `image ${number} to open`, 30000)
    await this.page.waitForFunction((w, h) => {
      const canvas = [...document.querySelectorAll('canvas')].find(c => c.width > 300)
      if (!canvas) return false
      // A canvas cut to the image still has the shape of the last one until the new image has loaded.
      const box = canvas.getBoundingClientRect()
      if (!canvas.closest('[role="application"]') && Math.abs(box.width / box.height - w / h) > 0.02) return false
      const pixels = canvas.getContext('2d').getImageData(canvas.width / 2, canvas.height / 2, 8, 8).data
      return pixels.some(v => v > 0)
    }, { timeout: 30000 }, image.width, image.height)
    await wait(150)
  }

  /** Screen position of an image pixel, at the zoom and offset the page starts with. */
  async at(x, y) {
    const box = await this.page.evaluate(() => {
      const b = [...document.querySelectorAll('canvas')].find(c => c.width > 300).getBoundingClientRect()
      return { x: b.x, y: b.y, w: b.width, h: b.height }
    })
    // The image is fitted into the canvas and centred, whether the canvas has its shape or fills the page.
    this.scale = Math.min(box.w / this.image.width, box.h / this.image.height)
    return [
      box.x + (box.w - this.image.width * this.scale) / 2 + x * this.scale,
      box.y + (box.h - this.image.height * this.scale) / 2 + y * this.scale,
    ]
  }

  async move(x, y) { await this.page.mouse.move(...await this.at(x, y)) }

  async click(x, y, options = {}) {
    const { shift, ctrl, ...mouse } = options
    if (shift) await this.page.keyboard.down('Shift')
    if (ctrl) await this.page.keyboard.down('Control')
    const [sx, sy] = await this.at(x, y)
    await this.page.mouse.move(sx - 2, sy - 2)
    await this.page.mouse.move(sx, sy)
    await this.page.mouse.click(sx, sy, mouse)
    if (ctrl) await this.page.keyboard.up('Control')
    if (shift) await this.page.keyboard.up('Shift')
    await wait(120)
  }

  async drag(from, to, { shift } = {}) {
    if (shift) await this.page.keyboard.down('Shift')
    const [ax, ay] = await this.at(...from)
    const [bx, by] = await this.at(...to)
    await this.page.mouse.move(ax, ay)
    await wait(60)
    await this.page.mouse.down()
    for (let i = 1; i <= 12; i++) await this.page.mouse.move(ax + (bx - ax) * i / 12, ay + (by - ay) * i / 12)
    await this.page.mouse.up()
    if (shift) await this.page.keyboard.up('Shift')
    await wait(150)
  }

  async key(key, ...modifiers) {
    for (const m of modifiers) await this.page.keyboard.down(m)
    await this.page.keyboard.press(key)
    for (const m of modifiers.reverse()) await this.page.keyboard.up(m)
    await wait(120)
  }

  /** Moves the real pointer onto a button, which `clickButton` does not. */
  async pointAt(name) {
    const at = await this.page.evaluate(name => {
      const button = [...document.querySelectorAll('button')].find(b => b.offsetParent !== null && (b.getAttribute('aria-label') || b.title || b.innerText).trim().startsWith(name))
      const box = button?.getBoundingClientRect()
      return box && [box.x + box.width / 2, box.y + box.height / 2]
    }, name)
    if (!at) throw new Error(`no visible button “${name}”`)
    await this.page.mouse.move(at[0] - 3, at[1] - 3)
    await this.page.mouse.move(...at)
    return at
  }

  /** What has the focus: the name of a field or button, or its element. */
  focused() { return this.page.evaluate(() => { const e = document.activeElement; return e === document.body ? 'page' : e.labels?.[0]?.innerText.trim() || e.getAttribute('aria-label') || e.innerText?.trim() || e.tagName }) }

  /** How many shapes the side panel says are selected. */
  async selected() { return +((await this.text()).match(/(\d+) selected/)?.[1] ?? 0) }

  /** Corner coordinates shown on the canvas while exactly one shape is selected. */
  async corners() {
    const text = await this.text()
    const a = text.match(/x1=(-?\d+), y1=(-?\d+)/)
    const b = text.match(/x2=(-?\d+), y2=(-?\d+)/)
    return a && b ? [+a[1], +a[2], +b[1], +b[2]] : null
  }

  async clickButton(name, scope = 'body') {
    const done = await this.page.evaluate((name, scope) => {
      const label = b => (b.getAttribute('aria-label') || b.title || b.innerText).trim()
      const all = [...document.querySelectorAll(`${scope} button`)].filter(b => b.offsetParent !== null)
      const hit = all.find(b => label(b) === name || b.innerText.trim() === name) ?? all.find(b => label(b).startsWith(name))
      hit?.click()
      return !!hit
    }, name, scope)
    if (!done) throw new Error(`no visible button “${name}”`)
    await wait(120)
  }

  /** Something that is done rarely, behind the three dots of the header. */
  async fromMenu(name) {
    await this.clickButton('More actions')
    await this.clickButton(name, '[role=menu]')
  }

  /** The page has nothing left to send. */
  async saved() {
    await until(() => this.text(), t => !/\d+ pending|unsaved change|Saving|Save failed|Sync Error|Not saved/i.test(t), 'page to finish saving', 20000)
  }
}
