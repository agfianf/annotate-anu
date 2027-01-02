import { createServer } from 'vite'
import puppeteer from 'puppeteer'

// The next free port when this one is taken, so that two worktrees can run their tests at the same time
const server = await createServer({ server: { host: '127.0.0.1', port: 18719, strictPort: false } })
let browser
try {
  await server.listen()
  browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] })
  const page = await browser.newPage()
  // Real input, for what depends on where the pointer is: the events a page makes up by itself have no place on it
  await page.exposeFunction('useInput', async (kind, ...given) => {
    if (kind === 'window') return page.setViewport({ width: given[0], height: given[1] })
    if (kind === 'key') return page.keyboard.press(given[0])
    const [from, ...to] = given
    const isTouch = kind === 'touch'
    if (isTouch) await page.touchscreen.touchStart(from.x, from.y)
    else { await page.mouse.move(from.x, from.y); await page.mouse.down() }
    for (const { x, y } of to) await (isTouch ? page.touchscreen.touchMove(x, y) : page.mouse.move(x, y, { steps: 5 }))
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    if (kind === 'drag, then Escape') await page.keyboard.press('Escape')
    await (isTouch ? page.touchscreen.touchEnd() : page.mouse.up())
  })
  await page.goto(new URL('/tests/regressions.html', server.resolvedUrls.local[0]).href)
  await page.waitForFunction(() => window.regressionResult !== undefined, { timeout: 30000 })
  const result = await page.evaluate(() => window.regressionResult)
  for (const name of result.passed) process.stdout.write(`PASS ${name}\n`)
  if (result.error) throw new Error(result.error)
} finally {
  await browser?.close()
  await server.close()
}
