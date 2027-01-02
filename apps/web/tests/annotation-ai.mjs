// The AI tools of the annotation page with models that answer what the test wants: what is sent, and where the answer ends up. No model service is needed.
//
//   node tests/annotation-ai.mjs --base http://localhost:28743 --api http://localhost:28753 [--job 89] [--only magic] [--shots dir] [--workers 8]
//
// Magic Select is tested in a job, whose first two images are cleared, so those tests run one by one; the other tools with three pictures kept in the browser.
import assert from 'node:assert/strict'
import { AnnotationPage, Api, arg, launch, until, wait } from './annotation-driver.mjs'
import { runAll } from './parallel.mjs'

const base = arg('base', 'http://localhost:28743')
const only = arg('only', '')
const job = arg('job', '89')
const api = new Api(arg('api', 'http://localhost:28753'))
await api.login()
const images = await api.images(job)

const MODEL = {
  id: 'fake-model', name: 'Fake model', endpoint_url: 'http://models.invalid/moondream', description: null, is_active: true, is_healthy: true, last_health_check: null, created_at: '', updated_at: '',
  capabilities: {
    supports_text_prompt: true, supports_bbox_prompt: true, supports_auto_detect: true, supports_class_filter: true, supports_classification: true,
    supports_detect: true, supports_segment: true, supports_ocr: true, output_types: ['bbox', 'polygon'], classes: ['car', 'dog'],
  },
}
const speck = [[5, 5], [6, 5], [6, 6]]
const FOUND = { num_objects: 1, boxes: [[100, 120, 300, 260]], scores: [0.9], masks: [{ polygons: [speck, [[100, 120], [300, 120], [300, 260], [100, 260]]], area: 28000 }], processing_time_ms: 1 }

/** Answers the requests whose address ends with a key of `answers`: a value, or a function of the request that may take its time and may give a status. */
async function fake(p, answers) {
  const sent = []
  const headers = { 'Access-Control-Allow-Origin': base, 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': '*, Authorization, Content-Type', 'Access-Control-Allow-Methods': '*' }
  await p.page.setRequestInterception(true)
  p.page.on('request', async request => {
    const path = new URL(request.url()).pathname
    const key = Object.keys(answers).find(end => path.endsWith(end))
    if (!key) return void request.continue()
    if (request.method() === 'OPTIONS') return void request.respond({ status: 204, headers })
    const body = request.method() === 'POST' ? await request.fetchPostData().catch(() => request.postData()) ?? '' : ''
    const entry = { path: key, body, field: name => body.match(new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`))?.[1], hasImage: /name="image"; filename=/.test(body), size: body.length }
    sent.push(entry)
    const answer = typeof answers[key] === 'function' ? await answers[key](entry) : answers[key]
    await request.respond({ status: answer?.status ?? 200, headers, contentType: 'application/json', body: JSON.stringify(answer?.json ?? { data: answer, message: 'ok', status_code: 200 }) }).catch(() => {})
  })
  return { sent, to: end => sent.filter(s => s.path === end) }
}

/** What the browser keeps, without a job. */
const kept = p => p.page.evaluate(() => new Promise((resolve, reject) => {
  const open = indexedDB.open('sam3-annotation-db')
  open.onerror = () => reject(open.error)
  open.onsuccess = () => {
    const read = open.result.transaction('annotations').objectStore('annotations').getAll()
    read.onsuccess = () => { resolve(read.result); open.result.close() }
  }
}))

/** Opens the page without a job, adds three pictures and the labels car and dog, and chooses the fake model. */
async function withPictures(p, answers) {
  const requests = await fake(p, { '/api/v1/models': { models: [MODEL], total: 1 }, ...answers })
  await p.page.goto(`${base}/annotation`, { waitUntil: 'domcontentloaded' })
  await p.page.waitForSelector('input[type=file]:not([webkitdirectory])')
  await p.page.evaluate(async () => {
    const files = new DataTransfer()
    for (const name of ['one', 'two', 'three']) {
      const canvas = Object.assign(document.createElement('canvas'), { width: 800, height: 600 })
      const paint = canvas.getContext('2d')
      paint.fillStyle = { one: '#246', two: '#642', three: '#264' }[name]
      paint.fillRect(0, 0, 800, 600)
      files.items.add(new File([await new Promise(done => canvas.toBlob(done, 'image/png'))], `${name}.png`, { type: 'image/png' }))
    }
    const input = document.querySelector('input[type=file]:not([webkitdirectory])')
    input.files = files.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await until(() => p.text(), t => t.includes('Create Labels'), 'the request for labels')
  await p.clickButton('Create Labels')
  for (const name of ['car', 'dog']) {
    const field = await p.page.waitForSelector('input[placeholder="Label name"]')
    await field.type(name)
    await p.page.keyboard.press('Enter')
    await until(() => p.page.evaluate(() => document.querySelector('input[placeholder="Label name"]')?.value), v => v === '', `label ${name}`)
  }
  await p.key('Escape')
  await until(() => p.page.evaluate(() => !document.querySelector('input[placeholder="Label name"]')), gone => gone, 'the dialog to close')
  await p.clickButton('Select Model')
  await p.page.evaluate(() => [...document.querySelectorAll('[role=menuitemradio]')].find(b => b.innerText.includes('Fake model')).click())
  p.image = { width: 800, height: 600 }
  await wait(300)
  return requests
}

const typeInto = async (p, selector, text) => {
  const field = await p.page.waitForSelector(selector)
  await field.click({ count: 3 })
  await field.type(text)
}
const imageName = p => p.text().then(t => t.match(/(one|two|three)\.png/)?.[1])
const boxOf = a => [a.x, a.y, a.width, a.height].map(Math.round)

const tests = {
  async 'magic: prepares the image after a pause, prompts by key and stores the main part of the mask'(p) {
    const requests = await fake(p, { '/sam3/prepare': { image_key: 'key-1' }, '/inference/point': FOUND })
    await p.open(job, images[0])
    await wait(600)
    assert.equal(requests.sent.length, 0, 'nothing is prepared without the tool')
    await p.key('g')
    await until(() => requests.to('/sam3/prepare').length, n => n === 1, 'the image to be prepared')
    const [prepare] = requests.to('/sam3/prepare')
    assert.ok(prepare.hasImage && prepare.size > 10000, `sent ${prepare.size} bytes`)
    assert.equal(prepare.field('for_points'), 'true')
    await p.click(200, 200)
    await until(() => p.header(), h => h.annotations === 1, 'the shape')
    const [point] = requests.to('/inference/point')
    assert.equal(point.field('image_key'), 'key-1')
    assert.ok(!point.hasImage, 'the image does not travel again')
    await p.saved()
    const [shape] = await until(() => api.stored(images[0]), list => list.length === 1, 'the stored shape')
    assert.deepEqual(shape.points.map(xy => xy.map(Math.round)), FOUND.masks[0].polygons[1])
    await wait(500)
    assert.equal(requests.to('/sam3/prepare').length, 1, 'prepared once')
  },
  async 'magic: sends the image when its key has expired'(p) {
    const requests = await fake(p, { '/sam3/prepare': { image_key: 'old' }, '/inference/point': sent => sent.field('image_key') ? { status: 409, json: { detail: 'unknown image_key' } } : FOUND })
    await p.open(job, images[0])
    await p.key('g')
    await until(() => requests.to('/sam3/prepare').length, n => n === 1, 'the image to be prepared')
    await wait(200)
    await p.click(200, 200)
    await until(() => p.header(), h => h.annotations === 1, 'the shape')
    const [first, second] = requests.to('/inference/point')
    assert.ok(!first.hasImage && second.hasImage && second.size > 10000 && !second.field('image_key'))
  },
  async 'magic: a failed preparation is silent and costs nothing but time'(p) {
    const requests = await fake(p, { '/sam3/prepare': () => ({ status: 500, json: {} }), '/inference/point': FOUND })
    await p.open(job, images[0])
    await p.key('g')
    await until(() => requests.to('/sam3/prepare').length, n => n >= 1, 'the attempt')
    await wait(400)
    assert.ok(!/fail|error/i.test(await p.text()), 'no message')
    await p.click(200, 200)
    await until(() => p.header(), h => h.annotations === 1, 'the shape')
    assert.ok(requests.to('/inference/point')[0].hasImage)
  },
  async 'magic: images passed by are not prepared, and a late answer goes to its own image'(p) {
    const requests = await fake(p, { '/sam3/prepare': { image_key: 'k' }, '/inference/point': () => wait(1500).then(() => FOUND) })
    await p.open(job, images[0])
    await p.key('g')
    await wait(1000)
    await p.click(200, 200)
    await p.key('f')
    // `ready` would take as long as the pause after which this image is prepared as well
    await until(() => p.header(), h => h?.number === images[1].sequence_number + 1, 'the second image')
    for (const key of 'fff') await p.page.keyboard.press(key)
    for (const key of 'ddd') await p.page.keyboard.press(key)
    await wait(2500)
    assert.equal((await p.header()).annotations, 0, 'the second image stays empty')
    assert.equal(requests.to('/sam3/prepare').length, 2, 'only the two images stayed on')
    await p.saved()
    assert.equal((await until(() => api.stored(images[0]), list => list.length === 1, 'the stored shape')).length, 1)
    assert.equal((await api.stored(images[1])).length, 0)
  },
  async 'text prompt: the answer goes to the image it was asked about'(p) {
    const requests = await withPictures(p, { '/inference/text': () => wait(1200).then(() => FOUND) })
    await p.clickButton('Text Prompt')
    await typeInto(p, 'section[aria-label="Text-Prompt"] input[type=text]', 'thing')
    await p.page.keyboard.press('Enter')
    await until(() => requests.to('/inference/text').length, n => n === 1, 'the prompt')
    await p.clickButton('Next image')
    await wait(1800)
    const [shape, ...rest] = await until(() => kept(p), list => list.length > 0, 'the shape')
    assert.equal(rest.length, 0)
    assert.equal(shape.type, 'polygon')
    assert.equal(shape.points.length, 4)
    assert.equal(await imageName(p), 'two')
    assert.equal((await p.header()).annotations, 0)
    await p.clickButton('Previous image')
    await until(() => p.header(), h => h.annotations === 1, 'the shape on the first picture')
    assert.equal(requests.sent.filter(s => s.path === '/inference/text')[0].field('text_prompt'), 'thing')
  },
  async 'text prompt: ready to type at once, keeps its text, and does not add the same twice'(p) {
    const requests = await withPictures(p, { '/inference/text': () => wait(300).then(() => FOUND) })
    const section = 'section[aria-label="Text-Prompt"]'
    const tooltip = () => p.page.evaluate(() => { const t = document.querySelector('[role=tooltip]'); return !!t && getComputedStyle(t).opacity !== '0' })
    const at = await p.pointAt('Text Prompt')
    await until(tooltip, shown => shown, 'the explanation of the tool')
    await p.page.mouse.click(...at)
    await p.page.waitForSelector(section)
    // The pointer stays on the button
    await wait(700)
    assert.ok(!await tooltip(), 'no explanation over the open panel')
    await p.page.keyboard.type('person')
    assert.equal(await p.page.$eval(`${section} input[type=text]`, field => field.value), 'person')
    await p.page.keyboard.press('Enter')
    await until(() => kept(p), list => list.length === 1, 'the shape')
    await until(() => p.text(), t => t.includes('Found 1 object'), 'the message')
    assert.deepEqual(await p.page.$eval(`${section} input[type=text]`, field => [field.value, field.selectionStart, field.selectionEnd, field === document.activeElement]), ['person', 0, 6, true])
    await p.page.keyboard.press('Enter')
    await until(() => p.text(), t => t.includes('1 found, already there'), 'that nothing is new')
    assert.equal(requests.to('/inference/text').length, 2)
    assert.equal((await kept(p)).length, 1, 'not stacked')
    // Back to the shortcuts of the page
    await p.key('Escape')
    await p.key('f')
    await until(() => imageName(p), name => name === 'two', 'the next picture')
  },
  async 'text prompt: a failure names the service and its reason'(p) {
    const answers = [{ status: 500, json: { message: 'The model ran out of memory' } }, { status: 500, json: {} }]
    await withPictures(p, { '/inference/text': () => answers.shift() })
    await p.clickButton('Text Prompt')
    await p.page.keyboard.type('person')
    for (const message of ['Fake model: The model ran out of memory', 'Fake model answered with an error (500)']) {
      await p.page.keyboard.press('Enter')
      await until(() => p.text(), t => t.includes(message), message)
      await shot(p, 'text-failure')
    }
    // Messages stay on the canvas, clear of the controls beside it
    const [canvas, ...messages] = await p.page.evaluate(() => [document.querySelector('[role=application]'), ...document.querySelectorAll('main [role=status]')].map(e => { const { left, right } = e.getBoundingClientRect(); return [left, right] }))
    assert.ok(messages.length > 0 && messages.every(([left, right]) => left >= canvas[0] && right <= canvas[1]), JSON.stringify([canvas, messages]))
    assert.ok(!/status code|Network Error/.test(await p.text()))
    assert.equal((await kept(p)).length, 0)
  },
  async 'text prompt: applies to all images, each with its own picture'(p) {
    const requests = await withPictures(p, { '/inference/text': FOUND })
    await p.clickButton('Text Prompt')
    await typeInto(p, 'section[aria-label="Text-Prompt"] input[type=text]', 'thing')
    await p.page.evaluate(() => [...document.querySelectorAll('section[aria-label="Text-Prompt"] label')].find(l => l.innerText.includes('Apply to All')).click())
    await wait(300)
    await shot(p, 'text-batch')
    await p.page.evaluate(() => [...document.querySelectorAll('section[aria-label="Text-Prompt"] button')].at(-1).click())
    await wait(700)
    await shot(p, 'text-batch-dialog')
    await p.page.evaluate(() => [...document.querySelectorAll('button')].findLast(b => /^(process|run|start|apply)/i.test(b.innerText.trim()) && !b.disabled && !b.closest('section[aria-label="Text-Prompt"]'))?.click())
    const list = await until(() => kept(p), list => list.length === 3, 'a shape on each picture')
    assert.equal(new Set(list.map(a => a.imageId)).size, 3)
    assert.ok(requests.to('/inference/text').every(s => s.hasImage && s.size > 1000))
  },
  async 'bbox prompt: after a label is chosen with the pointer, the keys are for the canvas again'(p) {
    await withPictures(p, { '/inference/bbox': FOUND })
    await p.clickButton('Bbox Prompt')
    await wait(400)
    await p.drag([50, 60], [200, 180])
    await (await p.page.waitForSelector('aside [role=combobox], [role=combobox]')).click()
    await (await p.page.waitForSelector('[role=listbox] [role=option]:last-child')).click()
    await until(() => p.page.$('[role=listbox]'), list => !list, 'the list to close')
    await until(() => p.page.evaluate(() => document.activeElement === document.body), Boolean, 'the focus to leave the dropdown')
    await p.key('ArrowDown')
    await wait(150)
    assert.equal(await p.page.$('[role=listbox]'), null, 'an arrow opens the list again')
  },

  async 'bbox prompt: sends the drawn boxes, which are no annotations'(p) {
    const requests = await withPictures(p, { '/inference/bbox': FOUND })
    await p.clickButton('Bbox Prompt')
    await wait(400)
    await p.drag([50, 60], [200, 180])
    await until(() => p.text(), t => t.includes('Drawn Bounding Boxes (1)'), 'the drawn box in the panel')
    assert.equal((await p.header()).annotations, 0)
    // The tool in use only offers the labels; the panel and its boxes stay
    await p.clickButton('Rectangle')
    await until(() => p.page.$('[role=listbox]'), Boolean, 'the labels')
    await p.key('Escape')
    await until(() => p.page.$('[role=listbox]'), list => !list, 'the list to close')
    assert.ok((await p.text()).includes('Drawn Bounding Boxes (1)'), 'the boxes are still there')
    await p.clickButton('Run Auto-Annotate')
    await until(() => kept(p), list => list.length === 1, 'the shape')
    const [[x1, y1, x2, y2, positive]] = JSON.parse(requests.to('/inference/bbox')[0].field('bounding_boxes'))
    ;[x1, y1, x2, y2].forEach((v, i) => assert.ok(Math.abs(v - [50, 60, 200, 180][i]) <= 2, `${[x1, y1, x2, y2]}`))
    assert.equal(positive, 1)
  },
  async 'bbox prompt: a pasted box is a prompt too'(p) {
    await withPictures(p, { '/inference/bbox': FOUND })
    await p.key('r')
    await p.drag([300, 300], [400, 380])
    await until(() => kept(p), list => list.length === 1, 'the shape')
    await p.key('v')
    await p.click(350, 340)
    if (await p.selected() === 0) await p.click(350, 340)
    await p.key('c', 'Control')
    await p.clickButton('Bbox Prompt')
    await wait(400)
    await p.move(100, 100)
    await p.key('v', 'Control')
    await until(() => p.text(), t => t.includes('Drawn Bounding Boxes (1)'), 'the pasted box in the panel')
    await wait(500)
    assert.equal((await kept(p)).length, 1, 'no annotation was added')
  },
  async 'auto-detect: labels follow the classes of the model'(p) {
    const requests = await withPictures(p, { '/inference/auto': { ...FOUND, num_objects: 2, boxes: [[10, 20, 60, 80], [100, 100, 200, 150]], scores: [0.8, 0.7], masks: [], labels: ['dog', 'car'] } })
    await p.clickButton('Auto-Detect')
    await p.page.evaluate(() => [...document.querySelectorAll('section[aria-label="Auto-Detect"] label')].find(l => l.innerText.trim() === 'Boxes').click())
    await p.clickButton('Run Auto-Detect')
    const list = await until(() => kept(p), list => list.length === 2, 'both boxes')
    const groups = await p.page.evaluate(() => [...document.querySelectorAll('aside table tr, aside [role=row]')].map(r => r.innerText.replace(/\s+/g, ' ')))
    assert.ok(groups.some(g => g.startsWith('car 1')) && groups.some(g => g.startsWith('dog 1')), JSON.stringify(groups))
    const colors = await p.page.evaluate(() => [...document.querySelectorAll('section[aria-label="Auto-Detect"] [style*="background-color"]')].map(e => e.style.backgroundColor))
    assert.equal(new Set(colors).size, 2, `labels made one after another have their own colours: ${colors}`)
    assert.deepEqual(list.map(boxOf).sort((a, b) => a[0] - b[0]), [[10, 20, 50, 60], [100, 100, 100, 50]])
    assert.ok(requests.to('/inference/auto')[0].hasImage)
    await shot(p, 'auto-detect')
  },
  async 'auto-detect: in a job it does what the project says'(p) {
    const { project_id: project, labels } = await api.call(`/jobs/${job}`)
    const say = settings => api.call(`/projects/${project}`, { method: 'PATCH', body: JSON.stringify({ model_settings: { [MODEL.id]: settings } }) })
    const sent = []
    const requests = await fake(p, {
      '/api/v1/models': { models: [MODEL], total: 1 },
      '/inference/auto': { ...FOUND, num_objects: 2, boxes: [[10, 20, 60, 80], [100, 100, 200, 150]], scores: [0.8, 0.7], masks: [], labels: ['dog', 'car'] },
      [`/images/${images[1].id}/predictions`]: ({ body }) => { sent.push(...JSON.parse(body).items); return { predictions: [], known: 1, rejected_before: 0 } },
    })
    const panel = () => p.page.$eval('section[aria-label="Auto-Detect"]', section => section.innerText.replace(/\s+/g, ' '))
    const open = async () => {
      await p.open(job, images[1])
      await p.clickButton('Select Model')
      await p.page.evaluate(() => [...document.querySelectorAll('[role=menuitemradio]')].find(b => b.innerText.includes('Fake model')).click())
      await p.clickButton('Auto-Detect')
      await p.page.waitForSelector('section[aria-label="Auto-Detect"] a')
    }
    try {
      await say({ classes: { car: labels[0].id, dog: null }, percent: 70, shape: 'bbox' })
      await open()
      const said = await panel()
      assert.ok(said.includes('1 of 2 classes has a label. From 70% sure, drawn as boxes.') && said.includes(labels[0].name), said)
      assert.equal(await p.page.$$eval('section[aria-label="Auto-Detect"] input[type=range], section[aria-label="Auto-Detect"] [role=combobox]', all => all.length), 0, 'nothing is set here')
      await shot(p, 'auto-detect-in-a-job')
      await p.clickButton('Run Auto-Detect')
      await until(() => sent.length, count => count > 0, 'the suggestion')
      assert.equal(requests.to('/inference/auto')[0].field('threshold'), '0.7')
      assert.deepEqual(sent.map(item => [item.label_id, item.polygon ?? null]), [[labels[0].id, null]], 'the dog is left out')

      await say({ classes: { car: null, dog: null } })
      await open()
      assert.ok((await panel()).includes('None of its classes has a label'), await panel())
      assert.ok(await p.page.$$eval('section[aria-label="Auto-Detect"] button', all => all.find(b => b.innerText.includes('Run Auto-Detect')).disabled))
    } finally {
      await say(null)
    }
  },
  async 'classify: shows the prediction for this image only'(p) {
    await withPictures(p, { '/inference/classify': { predicted_class: 'harbour', confidence: 0.75, top_k_predictions: [{ class_name: 'harbour', probability: 0.75 }, { class_name: 'street', probability: 0.25 }], processing_time_ms: 4, model_id: MODEL.id } })
    await p.clickButton('Classify')
    await p.clickButton('Classify Image')
    await until(() => p.text(), t => /harbour/i.test(t) && t.includes('75.0% confidence'), 'the prediction')
    await shot(p, 'classify')
    await p.clickButton('Next image')
    await until(() => p.text(), t => !t.includes('75.0% confidence'), 'no prediction for the next picture')
  },
  async 'classify: in a job the answer is a suggestion for the class of the image'(p) {
    const SORTER = { ...MODEL, id: 'fake-sorter', name: 'Fake sorter', capabilities: { ...MODEL.capabilities, classes: ['Good', 'Bad'] } }
    const { project_id: project } = await api.call(`/jobs/${job}`)
    const post = (path, body) => api.call(`/projects/${project}/${path}`, { method: 'POST', body: JSON.stringify(body) })
    const say = settings => api.call(`/projects/${project}`, { method: 'PATCH', body: JSON.stringify({ model_settings: { [SORTER.id]: settings } }) })
    const question = await post('tag-categories', { name: `Condition ${Date.now()}` })
    for (const name of ['good', 'bad']) await post('tags', { name, category_id: question.id })
    let answer = 'Good'
    await fake(p, {
      '/api/v1/models': { models: [SORTER], total: 1 },
      '/inference/classify': () => ({ predicted_class: answer, confidence: 0.97, top_k_predictions: [{ class_name: answer, probability: 0.97 }], processing_time_ms: 4, model_id: SORTER.id }),
    })
    const stored = async () => (await api.call(`/images/${images[2].id}/classes`)).find(({ id }) => id === question.id)
    const classify = async text => {
      await p.clickButton('Classify Image')
      await until(() => p.text(), t => t.includes(text), text)
    }
    const press = label => p.page.click(`section[aria-label="Classes of this image"] button[aria-label="${label} for ${question.name}"]`)
    try {
      await p.open(job, images[2])
      await p.clickButton('Select Model')
      await p.page.evaluate(() => [...document.querySelectorAll('[role=menuitemradio]')].find(b => b.innerText.includes('Fake sorter')).click())
      await p.clickButton('Classify')
      await classify('has not said what this model answers')
      await say({ question: question.id })
      await classify(`Suggested for “${question.name}”`)
      assert.equal((await stored()).answer, null, 'nothing counts before somebody accepts it')
      await shot(p, 'classify-in-a-job')
      await press('Accept good')
      await until(stored, now => now.answer?.model_name === 'Fake sorter' && now.answer.confidence === 0.97, 'the accepted class')
      answer = 'Bad'
      await classify(`Suggested for “${question.name}”`)
      await press('Reject bad')
      await until(stored, now => now.suggestions.length === 0, 'the rejected suggestion to go')
      await classify('decided against this')
      // Folded, it still says how many have an answer
      const fold = 'section[aria-label="Classes of this image"] h2 button'
      await p.page.click(fold)
      await p.page.waitForSelector(`${fold}[aria-expanded=false]`)
      assert.equal(await p.page.$(`section[aria-label="Classes of this image"] [role=combobox]`), null)
      await p.page.click(fold)
      // By hand
      await p.page.click(`section[aria-label="Classes of this image"] [role=combobox][aria-label="${question.name}"]`)
      await p.page.waitForSelector('[role=option]')
      await p.page.$$eval('[role=option]', all => all.find(o => o.innerText.trim() === 'bad').click())
      const bad = (await stored()).choices.find(({ name }) => name === 'bad').id
      await until(stored, now => now.answer?.tag_id === bad && now.answer.model_name === null, 'the class chosen by hand')
    } finally {
      await say(null)
      await api.call(`/projects/${project}/tag-categories/${question.id}?delete_tags=true`, { method: 'DELETE' })
    }
  },
  async 'moondream: boxes and masks have the right place, text is kept as attribute'(p) {
    const direct = []
    p.page.on('request', request => { if (request.url().startsWith(MODEL.endpoint_url)) direct.push(request.url()) })
    const requests = await withPictures(p, {
      '/api/v1/moondream/detect': { objects: [{ x_min: 0.25, y_min: 0.5, x_max: 0.75, y_max: 0.75 }] },
      '/api/v1/moondream/segment': { path: 'M 0 0 L 1 0 L 1 1 L 0 1 Z', bbox: { x_min: 0.1, y_min: 0.1, x_max: 0.3, y_max: 0.3 } },
      '/api/v1/moondream/ocr': { answer: 'STOP' },
    })
    await p.clickButton('Moondream Detect')
    await typeInto(p, 'section[aria-label="Moondream Detect"] input[type=text]', 'thing')
    await p.clickButton('Detect Objects')
    await until(() => p.text(), t => t.includes('Add 1 Annotation'), 'the results')
    await shot(p, 'moondream')
    await p.clickButton('Add 1 Annotation')
    const [box] = await until(() => kept(p), list => list.length === 1, 'the box')
    assert.deepEqual(boxOf(box), [200, 300, 400, 150])
    await p.clickButton('Moondream Segment')
    await typeInto(p, 'section[aria-label="Moondream Segment"] input[type=text]', 'thing')
    await p.page.keyboard.press('Enter')
    await wait(800)
    await shot(p, 'moondream-segment')
    await p.page.evaluate(() => [...document.querySelectorAll('section[aria-label="Moondream Segment"] button')].findLast(b => /^add/i.test(b.innerText.trim()))?.click())
    const polygon = (await until(() => kept(p), list => list.length === 2, 'the mask')).find(a => a.type === 'polygon')
    const xs = polygon.points.map(v => v.x), ys = polygon.points.map(v => v.y)
    assert.deepEqual([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(Math.round), [80, 60, 240, 180])
    await p.clickButton('Moondream OCR')
    await wait(300)
    await p.page.evaluate(() => [...document.querySelectorAll('section[aria-label="Moondream OCR"] button')].findLast(b => /^extract/i.test(b.innerText.trim()))?.click())
    await until(() => p.page.evaluate(() => document.querySelector('section[aria-label="Moondream OCR"]').innerHTML), t => t.includes('STOP'), 'the text')
    await shot(p, 'moondream-ocr')
    await p.page.evaluate(() => [...document.querySelectorAll('section[aria-label="Moondream OCR"] button')].findLast(b => /^(add|create)/i.test(b.innerText.trim()))?.click())
    const list = await until(() => kept(p), list => list.length === 3, 'the text annotation')
    assert.ok(list.some(a => Object.values(a.attributes ?? {}).includes('STOP')), JSON.stringify(list.map(a => a.attributes)))
    const [detect] = requests.to('/api/v1/moondream/detect'), [read] = requests.to('/api/v1/moondream/ocr')
    assert.deepEqual([detect.field('model_id'), detect.field('object_name'), detect.hasImage, read.field('mode')], [MODEL.id, 'thing', true, 'all'])
    assert.deepEqual(direct, [], 'the server asks the model, which has the key')
  },
}

const shot = (p, name) => arg('shots') ? p.page.screenshot({ path: `${arg('shots')}/${name}.png` }) : undefined

async function run({ name, body, alone }, browser) {
  const p = new AnnotationPage(browser, base, api)
  try {
    if (alone) await Promise.all([api.reset(job, images[0]), api.reset(job, images[1])])
    await p.start()
    await body(p)
    assert.deepEqual(p.problems, [])
    console.log(`ok    ${name}`)
    return true
  } catch (error) {
    console.log(`FAIL  ${name}\n      ${[...error.message.split('\n'), ...p.notes.slice(-6)].join('\n      ')}`)
    await shot(p, `FAIL-${name.replace(/\W+/g, '-')}`)
    return false
  } finally {
    await p.close().catch(() => {})
  }
}

const chosen = Object.entries(tests).filter(([name]) => name.includes(only)).map(([name, body]) => ({ name, body, alone: name.startsWith('magic') || name.includes('class of the image') }))
const failed = await runAll(chosen, { workers: +arg('workers', '8'), launch, run })
console.log(failed ? `${failed} of ${chosen.length} failed` : `all ${chosen.length} passed`)
process.exit(failed ? 1 : 0)
