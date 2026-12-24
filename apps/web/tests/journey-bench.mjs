// Times the journeys a user waits on, in a real browser, against a running stack seeded by apps/api-core/bench/seed_realistic.py.
//
//   node tests/journey-bench.mjs --base http://localhost:28712 [--only explore,annotate] [--out result.json] [--cpu 1]
//
// Per journey it reports the time until the content the user came for is on screen, the main-thread blocking time (long tasks over 50 ms, minus 50 ms each), request count and kilobytes on the wire. For scrolling, panning, zooming and drawing it reports the frame interval (median, 95th percentile, worst) while input is being sent.
import puppeteer from 'puppeteer'
import fs from 'node:fs'

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 ? process.argv[i + 1] : fallback
}
const base = arg('base', 'http://localhost:28712')
const only = arg('only', '')?.split(',').filter(Boolean)
const cpu = Number(arg('cpu', '1'))
const wants = name => !only.length || only.some(o => name.includes(o))
const wait = ms => new Promise(r => setTimeout(r, ms))
const results = {}

const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--window-size=1440,900'] })
const page = await browser.newPage()
await page.setViewport({ width: 1440, height: 900 })
const cdp = await page.createCDPSession()
await cdp.send('Network.enable')
if (cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu })

let requests = 0
let bytes = 0
cdp.on('Network.requestWillBeSent', () => { requests++ })
cdp.on('Network.loadingFinished', e => { bytes += e.encodedDataLength })
await page.evaluateOnNewDocument(() => {
  window.__long = []
  try {
    new PerformanceObserver(list => list.getEntries().forEach(e => window.__long.push(e.duration))).observe({ type: 'longtask', buffered: true })
  } catch { /* not supported */ }
})

const blocking = () => page.evaluate(() => Math.round(window.__long.reduce((s, d) => s + Math.max(0, d - 50), 0)))
const resetLong = () => page.evaluate(() => { window.__long.length = 0 })

/** Navigate with a cold HTTP cache and time until `ready` returns true in the page. */
async function visit(name, url, ready, readyArg) {
  if (!wants(name)) return
  await cdp.send('Network.clearBrowserCache')
  await page.goto('about:blank')
  requests = 0
  bytes = 0
  const start = performance.now()
  await page.goto(base + url, { waitUntil: 'commit' }).catch(() => page.goto(base + url, { waitUntil: 'domcontentloaded' }))
  await page.waitForFunction(ready, { timeout: 60000, polling: 'raf' }, readyArg)
  const ms = Math.round(performance.now() - start)
  await wait(1500)
  results[name] = { ms, blockingMs: await blocking(), requests, kb: Math.round(bytes / 1024) }
  console.log(name.padEnd(34), JSON.stringify(results[name]))
}

/** Record frame intervals while `act` sends input. */
async function frames(name, act) {
  if (!wants(name)) return
  await resetLong()
  await page.evaluate(() => {
    window.__frames = []
    window.__run = true
    let last = performance.now()
    const tick = t => {
      window.__frames.push(t - last)
      last = t
      if (window.__run) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  const start = performance.now()
  await act()
  const elapsed = Math.round(performance.now() - start)
  const f = (await page.evaluate(() => { window.__run = false; return window.__frames.slice(1) })).sort((a, b) => a - b)
  const q = p => Math.round(f[Math.min(f.length - 1, Math.floor(f.length * p))] * 10) / 10
  results[name] = { frameMedianMs: q(0.5), frameP95Ms: q(0.95), worstMs: q(1), blockingMs: await blocking(), elapsedMs: elapsed }
  console.log(name.padEnd(34), JSON.stringify(results[name]))
}

const hasText = text => document.body?.innerText.includes(text)
const shownImages = min => [...document.querySelectorAll('img')].filter(i => i.complete && i.naturalWidth > 0 && i.getBoundingClientRect().width > 60).length >= min

// Before signing in: the page sends a signed-in person on.
await visit('open login page', '/login', hasText, 'Sign In')

// Sign in once; the token stays in localStorage.
await page.goto(base + '/login', { waitUntil: 'networkidle2' })
const inputs = await page.$$('input')
await inputs[0].type('admin@example.com')
await inputs[1].type('Bench-pass-2026!')
const loginStart = performance.now()
await page.keyboard.press('Enter')
await page.waitForFunction(hasText, { timeout: 20000, polling: 'raf' }, 'Recent Projects')
results['sign in to dashboard'] = { ms: Math.round(performance.now() - loginStart) }
console.log('sign in to dashboard'.padEnd(34), JSON.stringify(results['sign in to dashboard']))

await visit('open project list', '/dashboard/projects', hasText, 'Project 20')
await visit('open project (readme tab)', '/dashboard/projects/1?tab=readme', hasText, 'README yet')
await visit('open project tasks', '/dashboard/projects/1?tab=tasks', hasText, 'Task 1')
await visit('open explore, first images', '/dashboard/projects/1?tab=explore', shownImages, 6)

if (wants('explore scroll')) {
  if (!wants('open explore')) {
    await page.goto(base + '/dashboard/projects/1?tab=explore')
    await page.waitForFunction(shownImages, { timeout: 60000 }, 6)
  }
  await page.mouse.move(700, 700)
  await frames('explore scroll 5 s', async () => {
    for (let i = 0; i < 100; i++) { await page.mouse.wheel({ deltaY: 400 }); await wait(45) }
  })
}

const canvasReady = () => {
  const c = [...document.querySelectorAll('canvas')].find(e => e.width > 300)
  if (!c || !/2000 annotations|2,000 annotations|2000 total|2,000 total/.test(document.body.innerText)) return false
  const ctx = c.getContext('2d')
  if (!ctx) return true
  const d = ctx.getImageData(c.width / 2, c.height / 2, 4, 4).data
  return d.some(v => v > 0)
}
await visit('open job, 2000 annotations', '/annotation?jobId=1', canvasReady)

const step = async (key = 'f') => {
  const before = await page.evaluate(() => document.body.innerText.match(/Image (\d+) of/i)?.[1])
  const start = performance.now()
  await page.keyboard.press(key)
  await page.waitForFunction(b => document.body.innerText.match(/Image (\d+) of/i)?.[1] !== b, { timeout: 15000, polling: 'raf' }, before)
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  return performance.now() - start
}

// 2,000 shapes is a stress case (image 1 of the seeded job); 200 (image 4) is about the densest image in ordinary use.
const densities = [[2000, 0], [200, 3]].filter(([n]) => ['hover over', 'zoom with', 'pan with', 'draw box among'].some(v => wants(`${v} ${n} shapes`)))
if (densities.length || wants('next image')) {
  const openJob = async () => {
    await page.goto(base + '/annotation?jobId=1')
    await page.waitForFunction(canvasReady, { timeout: 60000 })
    await wait(1500)
  }
  for (const [n, steps] of densities) {
    await openJob()
    for (let i = 0; i < steps; i++) { await step(); await wait(400) }
    await wait(800)
    const box = await page.evaluate(() => {
      const c = [...document.querySelectorAll('canvas')].find(e => e.width > 300).getBoundingClientRect()
      return { x: c.x, y: c.y, w: c.width, h: c.height }
    })
    const cx = box.x + box.w / 2
    const cy = box.y + box.h / 2
    await frames(`hover over ${n} shapes`, async () => {
      for (let i = 0; i < 60; i++) { await page.mouse.move(cx - 300 + i * 10, cy - 100 + (i % 20) * 8); await wait(16) }
    })
    await frames(`zoom with ${n} shapes`, async () => {
      await page.mouse.move(cx, cy)
      for (let i = 0; i < 40; i++) { await page.mouse.wheel({ deltaY: i < 20 ? -100 : 100 }); await wait(30) }
    })
    await frames(`pan with ${n} shapes`, async () => {
      for (let i = 0; i < 6; i++) await page.mouse.wheel({ deltaY: -100 })
      await page.keyboard.down('Space')
      await page.mouse.move(cx, cy)
      await page.mouse.down()
      for (let i = 0; i < 60; i++) { await page.mouse.move(cx + Math.sin(i / 8) * 180, cy + Math.cos(i / 8) * 120); await wait(16) }
      await page.mouse.up()
      await page.keyboard.up('Space')
    })
    await frames(`draw box among ${n} shapes`, async () => {
      await page.keyboard.press('r')
      await page.mouse.move(cx - 100, cy - 80)
      await page.mouse.down()
      for (let i = 0; i < 50; i++) { await page.mouse.move(cx - 100 + i * 4, cy - 80 + i * 3); await wait(16) }
      // Before the button is released, or the box would be made
      await page.keyboard.press('Escape')
      await page.mouse.up()
      await wait(300)
    })
  }
  if (wants('next image')) {
    await openJob()
    // Step past the dense images first, then time ordinary ones.
    const dense = [await step(), await step(), await step(), await step()]
    const normal = []
    for (let i = 0; i < 10; i++) { normal.push(await step()); await wait(250) }
    normal.sort((a, b) => a - b)
    results['next image'] = { denseMs: dense.map(Math.round), medianMs: Math.round(normal[5]), worstMs: Math.round(normal[9]) }
    console.log('next image'.padEnd(34), JSON.stringify(results['next image']))
  }
}

await browser.close()
if (arg('out')) fs.writeFileSync(arg('out'), JSON.stringify(results, null, 2))
