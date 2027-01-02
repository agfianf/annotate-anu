// Times what a person waits for who works far from the server, such as over a VPN: every step from the menu to the canvas, with the delay of a real connection put between the browser and the stack of tests/stack.sh.
//
//   node tests/slow-link-bench.mjs [--rtt 270] [--mbit 40] [--web 28743] [--web-target 28743] [--api 28753] [--runs 1] [--out result.json] [--shots folder]
//
// The browser believes that it talks to localhost:<web> and localhost:<api>; both go through a proxy in here that delays every byte by half a round trip each way, and a new connection by one more. `--web-target` is the port that really answers for the web app, to compare a development server with a build. Each run has a browser of its own, and all runs go at the same time.
import net from 'node:net'
import { writeFileSync } from 'node:fs'
import puppeteer from 'puppeteer'
import { arg, wait } from './annotation-driver.mjs'
import { newSession, remember } from './parallel.mjs'

const rtt = Number(arg('rtt', '270'))
const bytesPerMs = Number(arg('mbit', '40')) * 125
const web = arg('web', '28743')
const target = arg('web-target', web)
const api = arg('api', '28753')
const runs = Number(arg('runs', '1'))
const base = `http://localhost:${web}`

/** A port that leads to another one, as far away as `rtt` says. */
const farAway = port => new Promise(resolve => {
  let linkFree = 0
  const server = net.createServer(client => {
    const upstream = net.connect(Number(port), 'localhost')
    const pass = (from, to, extra, isDown) => {
      let earliest = performance.now() + extra
      from.on('data', chunk => {
        const now = performance.now()
        // Everything that comes down shares the width of one line
        if (isDown) linkFree = Math.max(linkFree, now) + chunk.length / bytesPerMs
        earliest = Math.max(earliest, (isDown ? linkFree : now) + rtt / 2)
        setTimeout(() => { if (!to.destroyed) to.write(chunk) }, earliest - now)
      })
      from.on('end', () => setTimeout(() => to.end(), Math.max(0, earliest - performance.now()) + 5))
      from.on('error', () => to.destroy())
      from.on('close', () => setTimeout(() => to.destroy(), rtt * 2))
    }
    client.setNoDelay(true)
    upstream.setNoDelay(true)
    pass(client, upstream, rtt * 1.5, false)
    pass(upstream, client, 0, true)
  })
  server.listen(0, '127.0.0.1', () => resolve(server))
})

const hasPictures = () => [...document.querySelectorAll('main img')].filter(image => image.complete && image.naturalWidth > 40).length >= 6
const isDrawn = () => [...document.querySelectorAll('canvas')].some(canvas => {
  if (canvas.width < 300 || canvas.height < 300) return false
  const { data } = canvas.getContext('2d').getImageData(canvas.width / 2 - 20, canvas.height / 2 - 20, 40, 40)
  return data.some((value, i) => i % 4 === 3 && value > 0)
})
/** Whether this page is there with what it lists: its own title, and nothing that says it is still loading. */
const isFilled = title => {
  const main = document.querySelector('main')
  if (!main?.querySelector('h1')?.innerText.includes(title)) return false
  return ![...main.querySelectorAll('[role=status], [aria-busy=true], [class*=animate-pulse], [class*=animate-spin]')].some(element =>
    element.getClientRects().length && (element.getAttribute('role') !== 'status' || /loading/i.test(element.getAttribute('aria-label') ?? element.textContent)))
}
/** The image itself instead of the small picture that stands in for it. */
const isSharp = () => document.querySelector('canvas') !== null && !document.body.innerText.includes('Loading image')
const hasBoard = () => !!document.querySelector('main section[data-panel]')
const hasLink = start => [...document.querySelectorAll('main a')].some(link => link.getAttribute('href').startsWith(start))

async function journey() {
  const [webServer, apiServer] = await Promise.all([farAway(target), farAway(api)])
  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--window-size=1440,900', `--host-resolver-rules=MAP localhost:${web} 127.0.0.1:${webServer.address().port}, MAP localhost:${api} 127.0.0.1:${apiServer.address().port}`],
  })
  const results = {}
  try {
    const page = await browser.newPage()
    await page.setViewport({ width: 1440, height: 900 })
    await remember(page, base, await newSession(`http://localhost:${api}`, 'admin@example.com'))
    const cdp = await page.createCDPSession()
    await cdp.send('Network.enable')
    let requests = 0, bytes = 0
    cdp.on('Network.requestWillBeSent', () => { requests++ })
    cdp.on('Network.loadingFinished', event => { bytes += event.encodedDataLength })
    const step = async (name, act, ready, ...args) => {
      requests = bytes = 0
      const start = performance.now()
      const ok = await act().then(() => page.waitForFunction(ready, { timeout: 60000, polling: 50 }, ...args)).then(() => true, error => error.message)
      const ms = Math.round(performance.now() - start)
      if (ok !== true) await page.screenshot({ path: `${arg('shots', '/tmp')}/slow-link-${name.replace(/\W+/g, '-')}.png` }).catch(() => {})
      results[name] = ok === true ? { ms, requests, kb: Math.round(bytes / 1024) } : { failed: ok }
      // A person reads for a moment before the next click
      await wait(1500)
    }
    /** Rest on it as a hand does before it presses, then click. */
    const press = selector => async () => {
      const link = await page.waitForSelector(selector, { visible: true, timeout: 20000 })
      await link.hover()
      await wait(80)
      await link.click()
    }
    /** Without waiting for the page to load, which is what is measured. */
    const open = url => async () => { void page.goto(url, { timeout: 90000 }).catch(() => {}) }
    const menu = path => press(`aside a[href="${path}"]`)

    await page.goto('about:blank')
    await cdp.send('Network.clearBrowserCache')
    await step('first visit: home', open(`${base}/dashboard`), isFilled, 'Home')
    for (const [name, path] of [['Projects', 'projects'], ['Files', 'files'], ['Quality', 'qc'], ['Models', 'models']]) {
      await step(`menu: ${name}`, menu(`/dashboard/${path}`), isFilled, name)
    }
    await step('menu: Projects again', menu('/dashboard/projects'), isFilled, 'Projects')
    await step('project: overview', press('main a[href="/dashboard/projects/1"]'), hasBoard)
    await step('tab: tasks', press('nav[aria-label="Project"] a[href*="tab=tasks"]'), hasLink, '/dashboard/projects/1/tasks/')
    await step('task: jobs', press('main a[href="/dashboard/projects/1/tasks/1"]'), hasLink, '/annotation?jobId=')
    await step('job: canvas', press('main a[href^="/annotation?jobId="]'), isDrawn)
    await step('job: sharp image after that', async () => {}, isSharp)
    await step('back to jobs', () => page.goBack(), hasLink, '/annotation?jobId=')
    const jobs = await page.$$eval('main a[href^="/annotation?jobId="]', links => [...new Set(links.map(link => link.getAttribute('href')))])
    await step('another job: canvas', press(`main a[href="${jobs.at(-1)}"]`), isDrawn)
    await step('project: tasks again', open(`${base}/dashboard/projects/1?tab=tasks`), hasLink, '/dashboard/projects/1/tasks/')
    await step('tab: Explore', press('nav[aria-label="Project"] a[href*="tab=explore"]'), hasPictures)
    await step('reload: home', open(`${base}/dashboard`), isFilled, 'Home')
    await step('Explore opened by address', open(`${base}/dashboard/projects/1?tab=explore`), hasPictures)
  } finally {
    await browser.close()
    webServer.close(); apiServer.close()
  }
  return results
}

const all = await Promise.all(Array.from({ length: runs }, journey))
const middle = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]
const summary = {}
for (const name of Object.keys(all[0])) {
  const done = all.map(run => run[name]).filter(result => result?.ms !== undefined)
  summary[name] = done.length ? Object.fromEntries(['ms', 'requests', 'kb'].map(key => [key, middle(done.map(result => result[key]))])) : all[0][name]
  console.log(name.padEnd(24), JSON.stringify(summary[name]))
}
if (arg('out')) writeFileSync(arg('out'), JSON.stringify(summary, null, 2))
process.exit(0)
