// The way of an image through the app, against real services: register a model, create a project, upload, annotate by hand and with models, review, export. Nothing is faked, so SAM3 and the model server have to run. It leaves a project behind.
//
//   node tests/full-journey.mjs --base http://localhost:18712 --api http://localhost:18711 --images <folder with 3 or more .jpg that show it> [--word person] [--weights yolo11n-seg.pt] [--shots dir]
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { AnnotationPage, Api, arg, launch, until, wait } from './annotation-driver.mjs'

const base = arg('base', 'http://localhost:18712')
const folder = arg('images')
const weights = arg('weights')
const word = arg('word', 'person')
const shots = arg('shots')
const files = readdirSync(folder).filter(f => f.endsWith('.jpg')).slice(0, 3).map(f => join(folder, f))
const stamp = Date.now().toString(36)
const api = new Api(arg('api', 'http://localhost:18711'))
await api.login()
const browser = await launch()
const p = new AnnotationPage(browser, base, api)
await p.start()
const page = p.page
page.setDefaultTimeout(20000)

/** A locator tries again when the page replaces the button in between. */
const press = name => page.locator(`::-p-aria([name="${name}"][role="button"])`).click()
const openTool = name => page.evaluate(name => {
  const label = b => `${b.getAttribute('aria-label') ?? ''} ${b.title} ${b.innerText}`.replace(/[^a-z]/gi, '').toLowerCase()
  const button = [...document.querySelectorAll('button')].find(b => label(b).includes(name.replace(/[^a-z]/gi, '').toLowerCase()))
  if (!button) throw new Error(`no tool “${name}”`)
  button.click()
}, name)
const shows = text => until(() => p.text(), t => t.includes(text), `the page to show “${text}”`, 60000)

let number = 0
async function step(name, run) {
  const started = Date.now()
  try {
    await run()
    console.log(`ok    ${name} (${((Date.now() - started) / 1000).toFixed(1)} s)`)
    if (shots) await page.screenshot({ path: join(shots, `${String(++number).padStart(2, '0')}-${name.replace(/\W+/g, '-')}.png`) })
  } catch (error) {
    console.log(`FAIL  ${name}\n      ${error.message}\n      ${p.notes.slice(-6).join('\n      ')}`)
    if (shots) await page.screenshot({ path: join(shots, 'failed.png') })
    await browser.close()
    process.exit(1)
  }
}

let project
let job
let images
const count = async image => (await api.stored(image)).length

await step('create a project with its labels', async () => {
  await page.goto(`${base}/dashboard/projects`, { waitUntil: 'networkidle2' })
  await press('New project')
  await page.type('#projectName', `Journey ${stamp}`)
  await page.type('#projectLabels', 'person, car, bus')
  await press('Create project')
  await page.waitForFunction(() => /\/projects\/\d+/.test(location.pathname))
  project = Number(page.url().match(/projects\/(\d+)/)[1])
  await shows(`Journey ${stamp}`)
})

await step('make a task by uploading images', async () => {
  await press('New task')
  const input = await page.waitForSelector('[role=dialog] input[type=file]')
  await input.uploadFile(...files)
  await shows(`${files.length} images in 1 job`)
  await press('Create task')
  await page.waitForFunction(() => /\/tasks\/\d+/.test(location.pathname), { timeout: 60000 })
  await shows('Start job #')
})

await step('open the job', async () => {
  await page.evaluate(() => [...document.querySelectorAll('button')].find(b => b.innerText.startsWith('Start job #')).click())
  await page.waitForFunction(() => location.pathname === '/annotation')
  job = new URL(page.url()).searchParams.get('jobId').replaceAll('"', '')
  images = await api.images(job)
  assert.equal(images.length, files.length)
  await p.ready(images[0])
})

await step('draw a box by hand and find it stored', async () => {
  await p.key('r')
  await p.drag([images[0].width * 0.1, images[0].height * 0.1], [images[0].width * 0.3, images[0].height * 0.35])
  await until(() => count(images[0]), n => n === 1, 'the drawn box to be stored')
  await p.saved()
})

await step('find objects by a word with SAM3', async () => {
  await openTool('Text-Prompt')
  const field = await page.waitForSelector('input[placeholder^="e.g."], textarea[placeholder^="e.g."]')
  await field.type(word)
  await p.clickButton('Run Auto-Annotate')
  await until(() => count(images[0]), n => n > 1, `“${word}” found by SAM3`, 60000)
  await p.saved()
})

if (weights) {
  await step('upload a YOLO file', async () => {
    await page.goto(`${base}/dashboard/models`, { waitUntil: 'networkidle2' })
    const input = await page.waitForSelector('input[type=file][accept=".pt"]')
    await input.uploadFile(weights)
    await until(() => p.text(), t => /is ready\. Choose it|is replaced/.test(t), 'the model to be ready', 60000)
  })

  await step('find objects with the YOLO model', async () => {
    const model = (await api.call('/models')).models.filter(m => m.name.toLowerCase().includes(weights.split('/').pop().replace('.pt', '').toLowerCase())).pop()
    assert.ok(model, 'the model is in the list')
    await p.open(job, images[1])
    await page.click('button[title="Select Model"]')
    await page.evaluate(name => [...document.querySelectorAll('[role=menuitemradio]')].filter(b => b.innerText.includes(name)).pop().click(), model.name)
    await openTool('Auto-Detect')
    await p.clickButton('Run Auto-Detect')
    await until(() => count(images[1]), n => n > 0, 'objects found by the model', 60000)
    await p.saved()
  })
}

await step('mark the job as done and accept it', async () => {
  const { task_id: task } = await api.call(`/jobs/${job}`)
  await page.goto(`${base}/dashboard/projects/${project}/tasks/${task}`, { waitUntil: 'networkidle2' })
  await press(`Actions for job #${job}`)
  await page.locator('::-p-aria([name="Mark as done"][role="menuitem"])').click()
  await page.waitForSelector('[role=dialog], [role=alertdialog]')
  await wait(300)
  await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button, [role=alertdialog] button')].pop().click())
  await press(`Actions for job #${job}`)
  await page.locator('::-p-aria([name="Accept"][role="menuitem"])').click()
  await until(() => api.call(`/jobs/${job}`), j => j.status === 'approved', 'the job to be accepted')
})

await step('review the annotated images', async () => {
  await page.goto(`${base}/dashboard/qc`, { waitUntil: 'networkidle2' })
  // An empty list offers the first review in its middle, any other list at the top.
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some(b => /^(New|Start a) review$/.test(b.innerText.trim())))
  await page.evaluate(() => [...document.querySelectorAll('button')].find(b => /^(New|Start a) review$/.test(b.innerText.trim())).click())
  await page.waitForFunction(id => [...document.querySelectorAll('#qc-project option')].some(o => o.value === String(id)), {}, project)
  await page.select('#qc-project', String(project))
  await press('Start review')
  const annotated = (await Promise.all(images.map(count))).filter(n => n > 0).length
  for (let i = 0; i < annotated; i++) {
    await until(() => p.text(), t => t.includes(`${i} good`), `${i} judged images`)
    await page.waitForFunction(() => [...document.querySelectorAll('button')].some(b => b.innerText.startsWith('Good') && !b.disabled))
    await page.keyboard.press('d')
  }
  await shows('Nothing left to review')
})

await step('export the project and open the file', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'journey-'))
  const session = await browser.target().createCDPSession()
  await session.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: folder, browserContextId: p.context.id })
  await page.goto(`${base}/dashboard/projects/${project}?tab=explore`, { waitUntil: 'networkidle2' })
  await press('Export')
  await page.waitForFunction(() => [...document.querySelectorAll('[role=dialog] button')].some(b => /^Export \d+ images?$/.test(b.innerText.trim()) && !b.disabled))
  // Everything drawn is in there, outlines from the models too
  const total = (await Promise.all(images.map(count))).reduce((a, b) => a + b)
  await shows(`${total} annotations`)
  await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find(b => /^Export \d+/.test(b.innerText.trim())).click())
  await shows('Your export is ready')
  await press('Download')
  const name = await until(() => readdirSync(folder).find(f => f.endsWith('.zip')), Boolean, 'the download')
  const zip = await JSZip.loadAsync(readFileSync(join(folder, name)))
  // Not only announced: every annotation is in the file, whether drawn as a box or found as an outline
  const { annotations } = JSON.parse(await zip.file('annotations.json').async('text'))
  assert.equal(annotations.length, total)
  assert.ok(annotations.every(a => a.bbox.length === 4 && a.bbox[2] > 0 && a.bbox[3] > 0))
  rmSync(folder, { recursive: true })
})

assert.deepEqual(p.problems, [])
console.log('all passed')
await browser.close()
