// Times the Explore page on the stack of tests/stack.sh: opening it, scrolling, selecting and the large view, first next to the server and then as far away as `--rtt` says.
//
//   node tests/explore-bench.mjs [--web 28743] [--api 28753] [--rtt 270] [--out result.json] [--shots folder]
//
// Headless Chrome has no display, so compare two builds on the same machine and do not read the frame times as those of a screen. The parts run at the same time in browsers of their own, except scrolling and selecting, which need the processor for themselves and come last.
import { mkdirSync, writeFileSync } from 'node:fs'
import puppeteer from 'puppeteer'
import { arg, wait } from './annotation-driver.mjs'
import { newSession, remember } from './parallel.mjs'

const web = arg('web', '28743')
const api = arg('api', '28753')
const rtt = Number(arg('rtt', '270'))
const shots = arg('shots')
const base = `http://localhost:${web}`
const explore = `${base}/dashboard/projects/1?tab=explore`
if (shots) mkdirSync(shots, { recursive: true })

const middle = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
const loaded = count => [...document.querySelectorAll('[data-image-id] img')].filter(image => image.complete && image.naturalWidth > 0).length >= count
const results = {}

async function withPage(run, { remembered = {}, width = 1440, height = 900 } = {}) {
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', `--window-size=${width},${height}`] })
  try {
    const page = await browser.newPage()
    await page.setViewport({ width, height })
    await remember(page, base, await newSession(`http://localhost:${api}`, 'admin@example.com'), remembered)
    const cdp = await page.createCDPSession()
    await cdp.send('Network.enable')
    return await run(page, cdp)
  } finally {
    await browser.close()
  }
}

const far = (cdp, latency) => cdp.send('Network.emulateNetworkConditions', { offline: false, latency, downloadThroughput: 5e6, uploadThroughput: 5e6 })

/** Opening by address with an empty cache, and what it asks the server for. */
const opening = (name, latency) => withPage(async (page, cdp) => {
  const times = [], first = []
  let counts
  for (let run = 0; run < 3; run++) {
    await page.goto('about:blank')
    await cdp.send('Network.clearBrowserCache')
    await far(cdp, latency)
    counts = { requests: 0, preflights: 0, kb: 0 }
    const count = event => { counts.requests++; if (event.type === 'Preflight' || event.request.method === 'OPTIONS') counts.preflights++ }
    const size = event => { counts.kb += event.encodedDataLength / 1024 }
    cdp.on('Network.requestWillBeSent', count)
    cdp.on('Network.loadingFinished', size)
    const start = performance.now()
    void page.goto(explore).catch(() => {})
    await page.waitForFunction(loaded, { polling: 20, timeout: 60000 }, 1)
    first.push(performance.now() - start)
    await page.waitForFunction(loaded, { polling: 20, timeout: 60000 }, 15)
    times.push(performance.now() - start)
    cdp.off('Network.requestWillBeSent', count)
    cdp.off('Network.loadingFinished', size)
  }
  results[name] = { firstPictureMs: Math.round(middle(first)), fifteenPicturesMs: Math.round(middle(times)), ...counts, kb: Math.round(counts.kb) }
})

/** The intervals between frames while something happens, and the tasks that kept the page from answering. */
async function frames(page, act) {
  await page.evaluate(() => {
    window.__frames = []; window.__long = []
    window.__observer = new PerformanceObserver(list => window.__long.push(...list.getEntries().map(entry => entry.duration)))
    window.__observer.observe({ type: 'longtask' })
    let last = performance.now()
    const tick = now => { window.__frames.push(now - last); last = now; window.__raf = requestAnimationFrame(tick) }
    window.__raf = requestAnimationFrame(tick)
  })
  await act()
  return page.evaluate(() => {
    cancelAnimationFrame(window.__raf); window.__observer.disconnect()
    const sorted = window.__frames.slice(1).sort((a, b) => a - b)
    const at = share => Math.round(sorted[Math.floor(sorted.length * share)] * 10) / 10
    return { fps: Math.round(1000 * sorted.length / sorted.reduce((sum, value) => sum + value, 0)), p50: at(0.5), p95: at(0.95), longTasksMs: Math.round(window.__long.reduce((sum, value) => sum + value, 0)) }
  })
}

const scrolling = size => withPage(async page => {
  await page.goto(explore)
  await page.waitForFunction(loaded, { timeout: 60000 }, 10)
  await wait(1000)
  let empty = []
  const result = await frames(page, async () => {
    empty = await page.evaluate(async () => {
      const list = [...document.querySelectorAll('main *')].find(element => element.querySelector('[data-image-id]') && element.scrollHeight > element.clientHeight + 500 && /auto|scroll/.test(getComputedStyle(element).overflowY))
      const shares = []
      const end = performance.now() + 5000
      let last = performance.now()
      while (performance.now() < end) {
        await new Promise(resolve => requestAnimationFrame(resolve))
        const now = performance.now()
        list.scrollTop += (now - last) * 2
        last = now
        const box = list.getBoundingClientRect()
        const tiles = [...list.querySelectorAll('[data-image-id]')].filter(tile => { const { top, bottom } = tile.getBoundingClientRect(); return bottom > box.top && top < box.bottom })
        shares.push(tiles.filter(tile => !tile.querySelector('img')?.complete).length / Math.max(tiles.length, 1))
      }
      return shares
    })
  })
  const nodes = await page.evaluate(() => ({ tiles: document.querySelectorAll('[data-image-id]').length, nodes: document.querySelectorAll('main *').length, svg: document.querySelectorAll('[data-image-id] svg *').length }))
  results[`scroll ${size}, 2000 px/s`] = { ...result, emptyTiles: `${Math.round(100 * empty.reduce((sum, value) => sum + value, 0) / empty.length)}%`, ...nodes }
}, { remembered: { 'explore-grid-size': size } })

const selecting = () => withPage(async page => {
  await page.goto(explore)
  await page.waitForFunction(loaded, { timeout: 60000 }, 10)
  await wait(1000)
  const boxes = await page.$$eval('[data-image-id] input[type=checkbox], [data-image-id]', () => [...document.querySelectorAll('[data-image-id]')].map(tile => { const { left, top, width, height } = tile.getBoundingClientRect(); return { x: left + width / 2, y: top + height * 0.25 } }).filter(({ y }) => y > 260 && y < 860))
  const times = []
  for (let index = 0; index < 8; index++) {
    times.push(await page.evaluate(async index => {
      const tile = document.querySelectorAll('[data-image-id]')[index + 2]
      const start = performance.now()
      ;(tile.querySelector('input[type=checkbox]') ?? tile).click()
      await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve)))
      return performance.now() - start
    }, index))
  }
  results['select one image'] = { ms: Math.round(middle(times)) }
  const drag = await frames(page, async () => {
    await page.mouse.move(boxes[0].x, boxes[0].y)
    await page.mouse.down()
    for (const { x, y } of boxes.slice(1, 40)) await page.mouse.move(x, y, { steps: 3 })
    await page.mouse.up()
  })
  results['drag over the images'] = { ...drag, selected: await page.evaluate(() => document.body.innerText.match(/([\d,]+) images? selected/)?.[1] ?? '0') }
}, { remembered: { 'explore-grid-size': 's' } })

const viewing = () => withPage(async page => {
  await page.goto(explore)
  await page.waitForFunction(loaded, { timeout: 60000 }, 10)
  await wait(1500)
  const isOpen = () => document.querySelector('[role=dialog] img')?.complete
  const time = async act => { const start = performance.now(); await act(); await page.waitForFunction(isOpen, { polling: 'raf', timeout: 20000 }); return Math.round(performance.now() - start) }
  const tile = await page.$eval('[data-image-id]', element => { const { left, top, width, height } = element.getBoundingClientRect(); return { x: left + width / 2, y: top + height * 0.7 } })
  const open = await time(() => page.mouse.click(tile.x, tile.y))
  await wait(1000)
  if (shots) await page.screenshot({ path: `${shots}/viewer.png` })
  const steps = []
  for (let step = 0; step < 6; step++) { steps.push(await time(() => page.keyboard.press('ArrowRight'))); await wait(300) }
  results['open the large view'] = { ms: open, nextMs: middle(steps) }
})

const pictures = () => withPage(async page => {
  for (const [name, width, height] of [['grid', 1440, 900], ['grid-wide', 2250, 1200]]) {
    await page.setViewport({ width, height })
    await page.goto(explore)
    await page.waitForFunction(loaded, { timeout: 60000 }, 15)
    await wait(1200)
    await page.screenshot({ path: `${shots}/${name}.png` })
  }
})

await Promise.all([opening('open, next to the server', 0), opening(`open, ${rtt} ms away`, rtt), viewing(), ...(shots ? [pictures()] : [])])
await scrolling('m')
await scrolling('xs')
await selecting()
for (const [name, values] of Object.entries(results)) console.log(name.padEnd(28), JSON.stringify(values))
if (arg('out')) writeFileSync(arg('out'), JSON.stringify(results, null, 2))
process.exit(0)
