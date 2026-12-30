// Counts and times what the annotation page does, to compare two builds. Run it against the stack of tests/stack.sh, on which it moves shapes and puts them back.
//
//   node tests/annotation-bench.mjs [--base http://localhost:28743] [--api http://localhost:28753] [--rtt 270] [--rounds 5] [--only network,canvas] [--out result.json]
//
// Requests, bytes and calls are exact. Times are medians of `--rounds`; script time is what the main thread spent in JavaScript, which says more than the frame rate on a machine that keeps up with either build.
import { writeFileSync } from 'node:fs'
import { AnnotationPage, Api, arg, launch, until, wait } from './annotation-driver.mjs'

const base = arg('base', 'http://localhost:28743')
const rtt = Number(arg('rtt', '270'))
const rounds = Number(arg('rounds', '5'))
const only = arg('only', '').split(',').filter(Boolean)
const wants = part => only.length === 0 || only.includes(part)
const results = {}
const report = (name, value) => {
  results[name] = value
  console.log(name.padEnd(38), JSON.stringify(value))
}
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
const rounded = value => Math.round(value * 100) / 100

const api = new Api(arg('api', 'http://localhost:28753'))
await api.login()
const browser = await launch()

/** A page whose requests are counted, with the delay of a connection from far away. */
async function counted(latency) {
  const p = new AnnotationPage(browser, base, api)
  await p.start({ autosaveMs: 600_000 })
  const cdp = await p.page.createCDPSession()
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency, downloadThroughput: 5e6, uploadThroughput: 5e6 })
  const seen = new Map()
  cdp.on('Network.requestWillBeSent', ({ requestId, request }) => { if (request.method !== 'OPTIONS') seen.set(requestId, { url: request.url, bytes: 0 }) })
  cdp.on('Network.loadingFinished', ({ requestId, encodedDataLength }) => { if (seen.has(requestId)) seen.get(requestId).bytes = encodedDataLength })
  const count = pattern => [...seen.values()].filter(({ url }) => pattern.test(new URL(url).pathname))
  return { p, cdp, count, forget: () => seen.clear() }
}

const ANNOTATIONS = /\/annotations(\/batch)?$/
const FILE = /\/images\/[^/]+\/file$/

if (wants('network')) {
  const images = await api.images(2)
  const opened = [], exported = []
  for (let round = 0; round < Math.min(rounds, 3); round++) {
    const { p, count, forget } = await counted(rtt)
    const start = performance.now()
    await p.open(2, images[5])
    const ready = performance.now() - start
    await wait(5000)
    opened.push({ ms: Math.round(ready), annotationRequests: count(ANNOTATIONS).length, allRequests: count(/^\/api\//).length })
    forget()
    const click = performance.now()
    await p.clickButton('Export')
    await p.page.waitForSelector('[role="dialog"]', { timeout: 60000 })
    exported.push({ ms: Math.round(performance.now() - click), annotationRequests: count(ANNOTATIONS).length })
    await p.close()
  }
  const middle = runs => Object.fromEntries(Object.keys(runs[0]).map(key => [key, median(runs.map(run => run[key]))]))
  report('open a job of 100 images', middle(opened))
  report('load all annotations of the job', middle(exported))

  // The image is on screen, then a SAM3 tool wants the same file
  const { p, count, forget } = await counted(rtt)
  await p.open(2, images[5])
  await wait(4000)
  forget()
  await p.key('g')
  await wait(2500)
  const again = count(FILE)
  report('image file again for Magic Select', { requests: again.length, kb: Math.round(again.reduce((sum, { bytes }) => sum + bytes, 0) / 1024) })
  await p.close()
}

if (wants('sync')) {
  const [image] = await api.images(1)
  const { detections } = await api.call(`/images/${image.id}/annotations`)
  const moved = detections.slice(0, 100)
  const send = rows => api.call('/jobs/1/annotations/sync', { method: 'POST', body: JSON.stringify({ images: { [image.id]: { detections: { created: [], updated: rows, deleted: [] } } } }) })
  const times = []
  for (let round = 0; round < rounds * 2; round++) {
    const start = performance.now()
    await send(moved.map(row => ({ ...row, x_max: round % 2 ? row.x_max : Math.min(1, row.x_max + 0.001) })))
    times.push(performance.now() - start)
  }
  report('save 100 moved boxes', { ms: Math.round(median(times)) })
}

if (wants('canvas')) {
  const [dense] = await api.images(1)
  const { p, cdp } = await counted(0)
  await cdp.send('Performance.enable')
  await p.page.evaluateOnNewDocument(() => {
    window.__rects = 0
    const original = Element.prototype.getBoundingClientRect
    Element.prototype.getBoundingClientRect = function (...args) { window.__rects++; return original.apply(this, args) }
  })
  await p.open(1, dense)
  await wait(2500)
  const box = await p.page.evaluate(() => {
    const { x, y, width, height } = [...document.querySelectorAll('canvas')].find(canvas => canvas.width > 300).getBoundingClientRect()
    return { cx: x + width / 2, cy: y + height / 2 }
  })
  const script = async () => {
    const { metrics } = await cdp.send('Performance.getMetrics')
    return metrics.find(({ name }) => name === 'ScriptDuration').value * 1000
  }
  /** Script time of an action that sends `events` pointer events. */
  const measure = async (name, events, act, before = async () => {}, after = async () => {}) => {
    const times = [], rects = []
    for (let round = 0; round < rounds; round++) {
      await before()
      await wait(250)
      await p.page.evaluate(() => { window.__rects = 0 })
      const start = await script()
      await act()
      await wait(100)
      times.push((await script() - start) / events)
      rects.push(await p.page.evaluate(() => window.__rects))
      await after()
      await wait(100)
    }
    report(name, { scriptMsPerEvent: rounded(median(times)), layoutReads: median(rects) })
  }
  const { cx, cy } = box
  const circle = async (count, radius = 150) => { for (let i = 0; i < count; i++) { await p.page.mouse.move(cx + Math.sin(i / 8) * radius, cy + Math.cos(i / 8) * radius); await wait(8) } }
  await measure('hover over 2,000 shapes', 100, () => circle(100))
  await measure('crosshair', 100, () => circle(100), () => p.key('r'), () => p.key('v'))
  await measure('draw a box', 100, () => circle(100), async () => { await p.key('r'); await p.page.mouse.click(cx - 40, cy - 40) }, async () => { await p.key('Escape'); await p.key('v') })
  await measure('draw a polygon of 30 points', 100, () => circle(100), async () => {
    await p.key('p')
    for (let i = 0; i < 30; i++) await p.page.mouse.click(cx + Math.cos(i / 5) * (60 + i * 3), cy + Math.sin(i / 5) * (60 + i * 3))
  }, async () => { await p.key('Escape'); await p.key('v') })
  await measure('pan', 100, () => circle(100), async () => {
    await p.page.keyboard.down('Space')
    await p.page.mouse.move(cx, cy + 150)
    await p.page.mouse.down()
  }, async () => { await p.page.mouse.up(); await p.page.keyboard.up('Space'); await p.key('0') })

  // Selecting one shape after the other among 2,000
  const shapes = (await api.stored(dense)).filter(({ type }) => type === 'rectangle').slice(0, 12 * rounds)
  const places = []
  for (const shape of shapes) places.push(await p.at(shape.x + shape.width / 2, shape.y + shape.height / 2))
  await p.page.evaluate(() => {
    window.__clicks = []
    addEventListener('pointerup', () => {
      const start = performance.now()
      requestAnimationFrame(() => setTimeout(() => window.__clicks.push(performance.now() - start)))
    }, true)
  })
  const start = await script()
  for (const [x, y] of places) { await p.page.mouse.click(x, y); await wait(60) }
  const spent = (await script() - start) / places.length
  await until(() => p.page.evaluate(() => window.__clicks.length), length => length >= places.length, 'clicks to be drawn')
  report('select one of 2,000 shapes', { scriptMsPerClick: rounded(spent), clickToFrameMs: rounded(median(await p.page.evaluate(() => window.__clicks))) })
  await p.close()
}

await browser.close()
if (arg('out')) writeFileSync(arg('out'), JSON.stringify(results, null, 2))
