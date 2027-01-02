// Pins what the annotation page does and, above all, what it stores. Needs a stack seeded by apps/api-core/bench/seed_realistic.py, such as the one of tests/stack.sh.
//
//   node tests/annotation-page.mjs --base http://localhost:28743 --api http://localhost:28753 [--only undo,paste] [--read-only] [--jobs 90,91,89,99] [--own-jobs 93,94,95,96,97,98] [--look-job 92] [--workers 8]
//
// Every writing test gets its own image of the job, which it first clears and fills with known shapes, so the tests do not depend on each other and run several at a time. A test that changes the state of its job is marked `ownJob`, and one that changes the labels of the project `alone`: those run one by one at the end. --read-only runs only the tests that change nothing.
import assert from 'node:assert/strict'
import { choose } from './choose.mjs'
import { AnnotationPage, Api, arg, flag, launch, until, wait } from './annotation-driver.mjs'
import { runAll } from './parallel.mjs'

const base = arg('base', 'http://localhost:28743')
const jobs = arg('jobs', '90,91,89,99').split(',')
const only = arg('only', '').split(',').filter(Boolean)
const api = new Api(arg('api', 'http://localhost:28753'))
await api.login()
const job = jobs[0]
const images = await api.images(job)
// The digit keys follow the order in which labels were made
const labels = (await api.labels(job)).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || (a.name < b.name ? -1 : 1))
const [red, blue, green] = labels.map(l => l.id)
const labelName = id => labels.find(l => l.id === id).name

const tests = []
/** `size` picks the kind of image the test needs; each writing test takes the next free one. */
const test = (name, run, { writes = true, ownJob = false, alone = false, start } = {}) => tests.push({ name, run, writes, ownJob, alone, start })

// All fixtures fit a 1920x1080 image. D overlaps A and comes later, so it is on top.
const A = { type: 'rectangle', labelId: red, x: 200, y: 200, width: 300, height: 200 }
const B = { type: 'rectangle', labelId: blue, x: 760, y: 320, width: 240, height: 180 }
const C = { type: 'polygon', labelId: green, points: [[1200, 300], [1500, 320], [1450, 600], [1180, 560]] }
const D = { type: 'rectangle', labelId: blue, x: 350, y: 300, width: 300, height: 200 }

const near = (actual, expected, tolerance, what) => {
  assert.equal(actual.length, expected.length, `${what}: ${JSON.stringify(actual)} against ${JSON.stringify(expected)}`)
  actual.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) <= tolerance, `${what}: ${JSON.stringify(actual)} is not within ${tolerance} of ${JSON.stringify(expected)}`))
}
const rect = s => [s.x, s.y, s.width, s.height]
/** One screen pixel, in image pixels, plus rounding. */
const px = p => 1.5 / p.scale
const byKey = (list, key) => list.find(s => s.frontendId?.startsWith(key))
const same = (a, b) => JSON.stringify(strip(a)) === JSON.stringify(strip(b))
const strip = list => list.map(s => ({ ...s, attributes: undefined })).sort((a, b) => a.id < b.id ? -1 : 1)

const LABEL_BAR = 'main [role=group][aria-label="Label for new shapes"]'
/** The label new shapes get, by name. In a very narrow bar the button to the list shows it. */
const newShapeLabel = p => p.page.evaluate(bar => (document.querySelector(`${bar} [aria-pressed=true]`)?.getAttribute('aria-label') ?? document.querySelector(`${bar} [aria-haspopup]`)?.title), LABEL_BAR)
/** Every label that can be chosen above the canvas, with its digit. Those without room for a button are in a list. */
async function offeredLabels(p) {
  const more = await p.page.$(`${LABEL_BAR} [aria-haspopup]`)
  if (!more) return p.page.evaluate(bar => [...document.querySelectorAll(`${bar} button`)].map(b => [b.getAttribute('aria-label'), b.getAttribute('aria-keyshortcuts')]), LABEL_BAR)
  await more.click()
  const offered = await p.page.$$eval('[role=option]', all => all.map(o => [o.querySelector('span[title]').title, o.querySelector('kbd')?.textContent ?? null]))
  await p.key('Escape')
  // Escape leaves the focus on the button to the list, and the tests go on with the keys of the page
  await more.evaluate(button => button.blur())
  return offered
}

/** What the page shows after a reload is what the API stores: number of shapes, and the place of each given shape. */
async function reloaded(p, image) {
  await p.saved()
  const stored = await api.stored(image)
  await p.open(image.job_id, image)
  await until(() => p.header(), h => h.annotations === stored.length, 'shapes after reload')
  return stored
}

/* ---------- selecting and looking; these change nothing ---------- */

test('select by click, clear by clicking empty space', async ({ p }) => {
  await p.click(260, 250)
  assert.equal(await p.selected(), 1)
  near(await p.corners(), [200, 200, 500, 400], 1, 'corners of A')
  await p.click(1000, 900)
  assert.equal(await p.selected(), 0)
  assert.equal(await p.corners(), null)
  await p.click(1300, 450)
  near(await p.corners(), [1180, 300, 1500, 600], 1, 'corners of the polygon')
  // The outline has a tolerance: 3 screen pixels outside still hits.
  await p.click(1000, 900)
  await p.click(760 - 3 / p.scale, 400)
  near(await p.corners(), [760, 320, 1000, 500], 1, 'corners of B')
})

test('where shapes overlap, the later one is hit, and a selected one wins', async ({ p }) => {
  await p.click(420, 350)
  near(await p.corners(), [350, 300, 650, 500], 1, 'D is on top of A')
  await p.click(1000, 900)
  await p.click(260, 250)
  near(await p.corners(), [200, 200, 500, 400], 1, 'A')
  await p.click(420, 350)
  near(await p.corners(), [200, 200, 500, 400], 1, 'selected A stays in front')
})

test('shift-click adds and removes', async ({ p }) => {
  await p.click(260, 250)
  await p.click(880, 400, { shift: true })
  assert.equal(await p.selected(), 2)
  await p.click(1300, 450, { shift: true })
  assert.equal(await p.selected(), 3)
  await p.click(880, 400, { shift: true })
  assert.equal(await p.selected(), 2)
})

test('rubber band selects what it touches; shift adds', async ({ p }) => {
  await p.drag([700, 250], [900, 420])
  assert.equal(await p.selected(), 1)
  near(await p.corners(), [760, 320, 1000, 500], 1, 'B')
  await p.drag([1100, 200], [1250, 350], { shift: true })
  assert.equal(await p.selected(), 2)
  await p.drag([50, 100], [1600, 700])
  assert.equal(await p.selected(), 4)
  await p.drag([1100, 800], [1300, 1000])
  assert.equal(await p.selected(), 0)
})

test('hover shows the tooltip, its buttons work, leaving hides it', async ({ p, stored }) => {
  const tip = () => p.page.evaluate(() => {
    const el = [...document.querySelectorAll('body > div.fixed')].find(d => /Copy ID|Copy annotation ID|Copy all/i.test([...d.querySelectorAll('button')].map(b => b.title + b.getAttribute('aria-label') + b.innerText).join(' ')) && d.querySelectorAll('button').length < 6)
    if (!el) return null
    const b = el.getBoundingClientRect()
    return { text: el.innerText, x: b.x, y: b.y, w: b.width, h: b.height, visible: getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).opacity !== '0' }
  })
  await wait(800)
  await p.move(1000, 900)
  assert.equal(await tip(), null)
  await p.move(870, 390)
  await p.move(880, 400)
  const shown = await until(tip, t => t?.visible, 'tooltip')
  assert.match(shown.text, new RegExp(labelName(blue)))
  assert.match(shown.text, /240 × 180/)
  // Into the tooltip: it stays and its buttons can be used.
  await p.page.mouse.move(shown.x + shown.w / 2, shown.y + shown.h / 2, { steps: 4 })
  await wait(300)
  assert.ok(await tip(), 'tooltip stays while the pointer is on it')
  const press = async pattern => {
    await p.page.evaluate(source => {
      const b = [...document.querySelectorAll('body > div button')].find(b => new RegExp(source, 'i').test(`${b.title} ${b.getAttribute('aria-label') ?? ''} ${b.innerText}`))
      b.click()
    }, pattern)
    await wait(200)
    return p.page.evaluate(() => navigator.clipboard.readText())
  }
  assert.equal(await press('Copy ID'), byKey(stored, 'fixture-1').frontendId)
  const json = JSON.parse(await press('Copy all'))
  near([json.geometry.x, json.geometry.y, json.geometry.width, json.geometry.height], [760, 320, 240, 180], 0.1, 'copied geometry')
  assert.equal(json.label, labelName(blue))
  await p.move(1000, 900)
  await until(tip, t => t === null, 'tooltip gone', 3000)
})

test('keyboard next and previous show the right image and count', async ({ p, image, list }) => {
  const i = image.sequence_number
  await p.key('f')
  await until(() => p.header(), h => h.number === i + 2, 'next image')
  await p.ready(list[i + 1])
  await until(() => p.header(), h => h.annotations === expected[1], 'count of the next image')
  await p.key('d')
  await until(() => p.header(), h => h.number === i + 1 && h.annotations === expected[0], 'back again')
  // Fast: eight steps without waiting end on the eighth image.
  for (let k = 0; k < 8; k++) await p.page.keyboard.press('f')
  await p.ready(list[i + 8])
  await until(() => p.header(), h => h.number === i + 9 && h.annotations === expected[8], 'after eight fast steps')
  await until(() => p.page.evaluate(() => location.search), s => s.includes(list[i + 8].shared_image_id), 'address bar')
}, { writes: false })

/* ---------- editing; every change is read back through the API ---------- */

test('move a box and a polygon', async ({ p, image, stored }) => {
  await p.click(880, 400)
  await p.drag([880, 400], [980, 460])
  await p.click(1300, 450)
  await p.drag([1300, 450], [1240, 520])
  const now = await until(() => api.stored(image), s => !same(s, stored) && byKey(s, 'fixture-2').points[0][1] > 340 && byKey(s, 'fixture-1').x > 800, 'moves stored')
  near(rect(byKey(now, 'fixture-1')), [860, 380, 240, 180], px(p), 'B moved, same size')
  near(byKey(now, 'fixture-2').points.flat(), C.points.map(([x, y]) => [x - 60, y + 70]).flat(), px(p), 'C moved')
  near(rect(byKey(now, 'fixture-0')), rect(A), 0.01, 'A untouched')
  await reloaded(p, image)
  await p.click(980, 460)
  near(await p.corners(), [860, 380, 1100, 560], px(p) + 1, 'B after reload')
})

test('move several shapes together', async ({ p, image, stored }) => {
  await p.click(880, 400)
  await p.click(1300, 450, { shift: true })
  await p.drag([880, 400], [920, 500])
  const now = await until(() => api.stored(image), s => byKey(s, 'fixture-1').y > 400 && byKey(s, 'fixture-2').points[0][1] > 380, 'group move stored')
  near(rect(byKey(now, 'fixture-1')), [800, 420, 240, 180], px(p), 'B')
  near(byKey(now, 'fixture-2').points.flat(), C.points.map(([x, y]) => [x + 40, y + 100]).flat(), px(p), 'C')
  assert.equal(now.length, stored.length)
})

test('resize a box by its corner', async ({ p, image }) => {
  await p.click(880, 400)
  await wait(100)
  await p.drag([1000, 500], [1100, 620])
  const now = await until(() => api.stored(image), s => byKey(s, 'fixture-1').width > 300, 'resize stored')
  near(rect(byKey(now, 'fixture-1')), [760, 320, 340, 300], px(p), 'B')
  await reloaded(p, image)
  await p.click(1050, 580)
  near(await p.corners(), [760, 320, 1100, 620], px(p) + 1, 'B after reload')
})

test('drag, remove and insert a polygon point', async ({ p, image }) => {
  await p.click(1300, 450)
  await p.drag([1500, 320], [1600, 250])
  let now = await until(() => api.stored(image), s => byKey(s, 'fixture-2').points[1][0] > 1550, 'point move stored')
  near(byKey(now, 'fixture-2').points.flat(), [1200, 300, 1600, 250, 1450, 600, 1180, 560], px(p), 'one point moved')
  // Ctrl+click just inside the left edge inserts a point there.
  await p.click(1194, 430, { ctrl: true })
  now = await until(() => api.stored(image), s => byKey(s, 'fixture-2').points.length === 5, 'inserted point stored')
  near(byKey(now, 'fixture-2').points[4], [1194, 430], px(p), 'new point sits on the last edge')
  await p.click(1600, 250, { count: 2 })
  now = await until(() => api.stored(image), s => byKey(s, 'fixture-2').points.length === 4, 'removed point stored')
  near(byKey(now, 'fixture-2').points.flat(), [1200, 300, 1450, 600, 1180, 560, 1194, 430], px(p), 'the double-clicked point is gone')
})

test('draw a box with two clicks', async ({ p, image, stored }) => {
  await p.key('r')
  await p.click(1000, 700)
  await p.click(1200, 850)
  const now = await until(() => api.stored(image), s => s.length === stored.length + 1, 'new box stored')
  const added = now.find(s => !stored.some(o => o.id === s.id))
  near(rect(added), [1000, 700, 200, 150], px(p), 'new box')
  assert.equal(added.labelId, red)
  assert.equal((await p.header()).annotations, stored.length + 1)
  // Escape drops a started box; a tiny one is refused.
  await p.click(300, 700)
  await p.key('Escape')
  await p.click(700, 800)
  await p.click(702, 802)
  await until(() => p.text(), t => /too small/i.test(t), 'too small message')
  await wait(1500)
  assert.equal((await api.stored(image)).length, stored.length + 1)
  await reloaded(p, image)
  await p.click(1100, 770)
  near(await p.corners(), [1000, 700, 1200, 850], px(p) + 1, 'after reload')
})

test('draw a box by dragging; Escape gives it up', async ({ p, image, stored }) => {
  await p.key('r')
  await p.drag([1300, 700], [1400, 800])
  const now = await until(() => api.stored(image), s => s.length === stored.length + 1, 'dragged box stored')
  near(rect(now.find(s => !stored.some(o => o.id === s.id))), [1300, 700, 100, 100], px(p), 'dragged box')
  await p.move(300, 700)
  await p.page.mouse.down()
  await p.move(500, 900)
  await p.key('Escape')
  await p.page.mouse.up()
  await p.move(600, 950)
  await wait(1500)
  assert.equal((await api.stored(image)).length, stored.length + 1)
})

test('a box drawn up and left is stored the right way round', async ({ p, image, stored }) => {
  await p.key('n')
  await p.click(1200, 850)
  await p.click(1000, 700)
  const now = await until(() => api.stored(image), s => s.length === stored.length + 1, 'new box stored')
  near(rect(now.find(s => !stored.some(o => o.id === s.id))), [1000, 700, 200, 150], px(p), 'new box')
})

test('draw a polygon, closing on the first point', async ({ p, image, stored }) => {
  await p.key('p')
  const points = [[900, 700], [1100, 720], [1150, 900], [920, 880]]
  for (const [x, y] of points) { await p.click(x, y); await wait(350) }
  await p.click(900, 700)
  const now = await until(() => api.stored(image), s => s.length === stored.length + 1, 'polygon stored')
  near(now.find(s => !stored.some(o => o.id === s.id)).points.flat(), points.flat(), px(p), 'polygon')
  // Escape drops a started one.
  await p.click(300, 700)
  await wait(350)
  await p.click(400, 700)
  await p.key('Escape')
  await wait(1500)
  assert.equal((await api.stored(image)).length, stored.length + 1)
})

test('draw a polygon, finishing with a double click', async ({ p, image, stored }) => {
  await p.key('p')
  const points = [[900, 700], [1100, 720], [1150, 900]]
  for (const [x, y] of points) { await p.click(x, y); await wait(450) }
  await p.click(920, 880, { count: 2 })
  const now = await until(() => api.stored(image), s => s.length === stored.length + 1, 'polygon stored')
  const added = now.find(s => !stored.some(o => o.id === s.id)).points
  near(added.slice(0, 4).flat(), [...points, [920, 880]].flat(), px(p), 'polygon')
  assert.ok(added.slice(4).every(([x, y]) => Math.abs(x - 920) < px(p) && Math.abs(y - 880) < px(p)), 'nothing but the last corner follows')
})

test('delete by key, from the list and from the menu', async ({ p, image }) => {
  await p.click(880, 400)
  await p.key('Delete')
  await until(() => api.stored(image), s => s.length === 3 && !byKey(s, 'fixture-1'), 'key delete stored')
  await p.click(1300, 450)
  await p.click(260, 250, { shift: true })
  await p.key('Delete')
  await until(() => api.stored(image), s => s.length === 1 && !!byKey(s, 'fixture-3'), 'group delete stored')
  await p.click(500, 400, { button: 'right' })
  await until(() => p.text(), t => /change label/i.test(t), 'menu')
  await p.clickButton('Delete', '[role=menu]')
  await until(() => api.stored(image), s => s.length === 0, 'menu delete stored')
  await reloaded(p, image)
})

test('undo and redo a drawn box', async ({ p, image, stored }) => {
  await p.key('r')
  await p.click(1000, 700)
  await p.click(1200, 850)
  await until(() => api.stored(image), s => s.length === stored.length + 1, 'box stored')
  await p.key('z', 'Control')
  await until(() => p.header(), h => h.annotations === stored.length, 'undo on the page')
  await until(() => api.stored(image), s => same(s, stored), 'undo stored, nothing else touched')
  await p.key('y', 'Control')
  await until(() => p.header(), h => h.annotations === stored.length + 1, 'redo on the page')
  const now = await until(() => api.stored(image), s => s.length === stored.length + 1, 'redo stored')
  near(rect(now.find(s => !stored.some(o => o.id === s.id))), [1000, 700, 200, 150], px(p), 'redone box')
  await p.saved()
})

test('undo past the start keeps what was there', async ({ p, image, stored }) => {
  await p.key('r')
  await p.click(1000, 700)
  await p.click(1200, 850)
  await until(() => api.stored(image), s => s.length === stored.length + 1, 'box stored')
  for (let i = 0; i < 4; i++) await p.key('z', 'Control')
  await wait(2500)
  await p.saved()
  assert.ok(same(await api.stored(image), stored), 'the shapes that were there before are all still stored')
  assert.equal((await p.header()).annotations, stored.length)
})

test('undo a move and a delete', async ({ p, image, stored }) => {
  await p.click(880, 400)
  await p.drag([880, 400], [980, 460])
  await until(() => api.stored(image), s => byKey(s, 'fixture-1').x > 800, 'move stored')
  await p.key('z', 'Control')
  const back = await until(() => api.stored(image), s => byKey(s, 'fixture-1').x < 800, 'undone move stored')
  near(rect(byKey(back, 'fixture-1')), rect(B), 0.1, 'B is back')
  await p.click(1300, 450)
  await p.key('Delete')
  await until(() => api.stored(image), s => s.length === stored.length - 1, 'delete stored')
  await p.key('z', 'Control')
  await until(() => p.header(), h => h.annotations === stored.length, 'deleted shape is back on the page')
  const now = await until(() => api.stored(image), s => s.length === stored.length, 'deleted shape is stored again')
  near(byKey(now, 'fixture-2').points.flat(), C.points.flat(), 0.1, 'C is back')
  // Saving still works afterwards.
  await p.click(260, 250)
  await p.key('Delete')
  await until(() => api.stored(image), s => s.length === stored.length - 1 && !byKey(s, 'fixture-0'), 'later change stored')
  await p.saved()
})

// Label changes are not in the undo history of the original page.
test('undo a label change', async ({ p, image }) => {
  await p.click(880, 400)
  await p.click(880, 400, { button: 'right' })
  await p.clickButton(labelName(green), '[role=menu]')
  await until(() => api.stored(image), s => byKey(s, 'fixture-1').labelId === green, 'label stored')
  await p.key('z', 'Control')
  const now = await until(() => api.stored(image), s => byKey(s, 'fixture-1').labelId === blue, 'old label stored')
  assert.equal(now.length, 4)
})

test('copy and paste a box and a polygon at the pointer', async ({ p, image, stored }) => {
  await p.click(880, 400)
  await p.key('c', 'Control')
  await p.move(1000, 700)
  await p.key('v', 'Control')
  let now = await until(() => api.stored(image), s => s.length === stored.length + 1, 'pasted box stored')
  const box = now.find(s => !stored.some(o => o.id === s.id))
  near(rect(box), [1000, 700, 240, 180], px(p), 'pasted box')
  await p.click(1300, 450)
  await p.key('c', 'Control')
  await p.move(700, 800)
  await p.key('v', 'Control')
  now = await until(() => api.stored(image), s => s.length === stored.length + 2, 'pasted polygon stored')
  const poly = now.find(s => s.type === 'polygon' && !stored.some(o => o.id === s.id))
  near(poly.points.flat(), C.points.map(([x, y]) => [x - 1340 + 700, y - 450 + 800]).flat(), px(p), 'pasted polygon is centred on the pointer')
})

test('hide and show one shape and a whole label', async ({ p, image, stored }) => {
  await p.click(880, 400)
  // The selected row's own eye button.
  const eye = title => p.page.evaluate(t => {
    const row = [...document.querySelectorAll('[aria-selected="true"], tr.bg-emerald-50')].find(r => r.querySelector('button'))
    const b = [...row.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || b.title).startsWith(t))
    b.click()
  }, title)
  await eye('Hide')
  await wait(200)
  await p.click(1000, 900)
  await p.click(880, 400)
  assert.equal(await p.selected(), 0, 'a hidden shape cannot be hit')
  await p.drag([50, 100], [1600, 700])
  assert.equal(await p.selected(), 3, 'nor caught by the rubber band')
  await p.click(1000, 900)
  assert.equal((await p.header()).annotations, 4)
  await p.saved()
  assert.ok(same(await api.stored(image), stored), 'hiding stores no change')
  // Hidden is a view setting: after a reload everything shows.
  await reloaded(p, image)
  await p.click(880, 400)
  assert.equal(await p.selected(), 1)
  await p.click(1000, 900)
  await p.clickButton('Hide all')
  await wait(200)
  await p.drag([50, 100], [1600, 700])
  assert.ok(await p.selected() < 4, 'a hidden label is not caught')
})

const chooseLabel = (p, name) => p.page.evaluate(name => [...document.querySelectorAll('[role=option]')].find(o => o.querySelector('span[title]').title === name).click(), name)
/** With the real pointer, which also moves the focus. */
const pressButton = async (p, name) => { await p.pointAt(name); await p.page.mouse.down(); await p.page.mouse.up(); await wait(150) }
const isListOpen = p => p.page.evaluate(() => !!document.querySelector('[role=listbox]'))

test('change the label from the menu and for a selection', async ({ p, image }) => {
  await p.click(880, 400, { button: 'right' })
  await until(() => p.text(), t => /change label/i.test(t), 'menu')
  await p.clickButton(labelName(green), '[role=menu]')
  await until(() => api.stored(image), s => byKey(s, 'fixture-1').labelId === green, 'label stored')
  await p.click(260, 250)
  await p.click(1300, 450, { shift: true })
  await p.clickButton('Change label')
  await chooseLabel(p, labelName(blue))
  const now = await until(() => api.stored(image), s => byKey(s, 'fixture-0').labelId === blue && byKey(s, 'fixture-2').labelId === blue, 'group label stored')
  near(rect(byKey(now, 'fixture-0')), rect(A), 0.01, 'geometry untouched')
  near(byKey(now, 'fixture-2').points.flat(), C.points.flat(), 0.01, 'geometry untouched')
  assert.equal(now.length, 4)
})

test('a drawing tool offers the labels, and draws at once with the one in use', async ({ p, image, stored }) => {
  const added = async n => (await until(() => api.stored(image), s => s.length === stored.length + n, `${n} new shapes`)).filter(s => !stored.some(o => o.id === s.id))
  await pressButton(p, 'Rectangle')
  assert.ok(await isListOpen(p), 'the labels')
  await chooseLabel(p, labelName(green))
  await until(() => isListOpen(p), open => !open, 'the list to close')
  const [first, second, third] = spots, SIZE = 100
  await p.drag(first, first.map(at => at + SIZE))
  assert.equal((await added(1))[0].labelId, green)
  // Whoever wants the same label goes on without an answer: the press that closes the list is already the first corner
  await pressButton(p, 'Polygon')
  assert.ok(await isListOpen(p), 'the labels again')
  await p.click(...second)
  assert.ok(!await isListOpen(p), 'closed by the press')
  await p.click(second[0] + SIZE, second[1])
  await p.click(second[0] + SIZE, second[1] + SIZE)
  await p.key('Enter')
  assert.ok(!await isListOpen(p), 'Enter finishes the polygon and does not press the tool again')
  assert.equal((await added(2)).find(s => s.type === 'polygon').labelId, green)
  // The number beside a name, and the keys of the tools, which ask nothing
  await pressButton(p, 'Rectangle')
  await p.key(`${labels.findIndex(l => l.id === red) + 1}`)
  assert.ok(!await isListOpen(p), 'chosen by its number')
  await p.key('p')
  await p.key('r')
  assert.ok(!await isListOpen(p), 'no list with the key')
  await p.drag(third, third.map(at => at + SIZE))
  assert.equal((await added(3)).filter(s => s.labelId === red && s.type === 'rectangle').length, 1)
  // A second press on the tool takes the list away
  await pressButton(p, 'Rectangle')
  await pressButton(p, 'Rectangle')
  assert.ok(!await isListOpen(p), 'closed by the tool')
  await p.key('v')
})

test('a look is one click away, also beside the closed list, and the one set by hand is kept', async ({ p }) => {
  const looks = () => p.page.$$eval('[aria-label="Appearance presets"] button', all => all.map(b => [b.innerText.trim(), b.getAttribute('aria-pressed') === 'true']))
  const chosen = async () => (await looks()).find(([, isChosen]) => isChosen)?.[0]
  const kept = () => p.page.evaluate(() => JSON.parse(localStorage.getItem('annotationAppearanceSettings') ?? '{}'))
  assert.equal(await chosen(), 'Outline')
  assert.ok(!(await looks()).some(([name]) => name === 'Yours'))
  const click = name => p.page.evaluate(name => [...document.querySelectorAll('[aria-label="Appearance presets"] button')].find(b => b.innerText.trim() === name).click(), name)
  await click('Filled')
  await until(kept, s => s.fillOpacity === 45, 'the filled look')
  await p.clickButton('Appearance')
  await p.page.focus('section[aria-label="Appearance"] input[type=range]')
  await p.key('ArrowRight')
  assert.equal(await chosen(), 'Yours')
  await click('Named')
  await until(kept, s => s.showLabels && s.fillOpacity === 10, 'the look with names')
  await click('Yours')
  await until(kept, s => !s.showLabels && s.fillOpacity === 46, 'the look set by hand')
  await p.page.evaluate(() => document.activeElement.blur())
  await p.key('b', 'Control')
  await p.clickButton('Appearance presets')
  await click('Fine')
  await until(kept, s => s.strokeWidth === 1, 'the fine look, from beside the closed list')
}, { writes: false })

test('the name of a switch turns it on as well', async ({ p }) => {
  await p.clickButton('Appearance')
  const press = () => p.page.evaluate(() => {
    const name = [...document.querySelectorAll('section[aria-label="Appearance"] label')].find(l => l.innerText.trim() === 'Show Labels')
    name.click()
    return name.control.checked
  })
  assert.equal(await press(), true)
  assert.equal(await press(), false)
}, { writes: false })

/** Answers of the server as they are, but for what `edit` changes in them. */
async function withAnswers(p, edit) {
  await p.page.setRequestInterception(true)
  p.page.on('request', async r => {
    const path = new URL(r.url()).pathname
    if (/annotations\/sync/.test(path) && edit.failsToSave) return r.respond({ status: 500, headers: cors, body: '{}' })
    const kind = r.method() === 'GET' && /\/api\/v1\/(project|task|job)s\/\d+$/.exec(path)?.[1]
    if (!kind || !edit[kind]) return r.continue()
    const change = edit[kind]
    if (change === 'fails') return r.respond({ status: 404, headers: cors, contentType: 'application/json', body: '{"detail":"Not found"}' })
    const answer = await api.call(path.replace('/api/v1', ''))
    await r.respond({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify({ data: { ...answer, ...change(answer) }, message: '', status_code: 200, meta: null }) })
  })
}
const cors = { 'Access-Control-Allow-Origin': base, 'Access-Control-Allow-Credentials': 'true' }

test('a digit searches the labels when a name has it in it', async ({ p, image }) => {
  await withAnswers(p, { job: ({ labels }) => ({ labels: labels.map((label, i) => ({ ...label, name: `grade ${i + 1}` })) }) })
  await p.open(image.job_id, image)
  await pressButton(p, 'Rectangle')
  await p.key('2')
  await wait(200)
  assert.ok(await isListOpen(p), 'nothing is chosen yet')
  assert.deepEqual(await p.page.$$eval('[role=option] span[title]', all => all.map(e => e.title)), labels.map((_, i) => `grade ${i + 1}`).filter(name => name.includes('2')).sort())
}, { writes: false })

test('nothing in the header lies on something else: long names, a narrow window, a failed save', async ({ p, image }) => {
  await withAnswers(p, {
    failsToSave: true,
    project: () => ({ name: 'Warehouse pallets and forklifts, spring 2026', readme: '# How to' }),
    task: () => ({ name: 'Loading dock camera 3, night shift, batch 12' }),
    job: () => ({ status: 'in_progress' }),
  })
  await p.open(image.job_id, image)
  await p.click(880, 400)
  await p.key('ArrowRight')
  await until(() => p.page.$eval('header [role=status]', e => e.textContent), text => text === 'Save failed', 'the failed save')
  for (const width of [1440, 1280, 1024, 800, 640, 375]) {
    await p.page.setViewport({ width, height: 900 })
    await wait(300)
    const covered = await p.page.evaluate(() => {
      const parts = [...document.querySelectorAll('header button, header a, header h1, header h1 + span')].map(e => [e.getAttribute('aria-label') ?? e.innerText.trim(), e.getBoundingClientRect()]).filter(([, r]) => r.width > 0)
      return parts.flatMap(([name, a], i) => [
        ...a.left < 0 || a.right > innerWidth ? [`${name} leaves the window`] : [],
        ...parts.slice(i + 1).filter(([, b]) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1).map(([other]) => `${name} and ${other}`),
      ])
    })
    assert.deepEqual(covered, [], `at ${width} px`)
  }
})

test('a job or a project that cannot be loaded leaves no loading bar, and nothing to delete', async ({ p, image }) => {
  await withAnswers(p, { project: 'fails' })
  await p.open(image.job_id, image)
  const { task_id } = await api.call(`/jobs/${image.job_id}`), { name } = await api.call(`/tasks/${task_id}`)
  await until(() => p.page.$eval('header', e => e.innerText), text => text.includes(name), 'the name of the task', 20000)
  assert.equal(await p.page.$('header .skeleton'), null)
  await p.page.goto(`${base}/annotation?jobId=99999999`)
  await until(() => p.text(), text => text.includes('This job could not be opened'), 'the message', 20000)
  await until(() => p.page.$('header .skeleton'), bar => bar === null, 'the loading bar to go')
  await p.clickButton('More actions')
  assert.ok(!(await p.page.$eval('[role=menu]', e => e.innerText)).includes('Delete'))
}, { writes: false })

test('the cloud says whether everything is stored, and has the rest behind it', async ({ p }) => {
  const status = () => p.page.$eval('header [role=status]', e => e.textContent)
  const width = () => p.page.$eval('header [role=status]', e => e.closest('button').offsetWidth)
  assert.equal(await status(), 'Up to date')
  const before = await width()
  await p.click(880, 400)
  await p.key('ArrowRight')
  await until(status, text => text === '1 pending', 'a change that waits')
  assert.equal(await width(), before, 'the header does not move')
  await p.clickButton('1 pending')
  assert.ok((await p.text()).includes('1 change not stored yet'))
  await p.clickButton('Save now')
  await until(status, text => text === 'Saved', 'saved')
  await choose(p.page, '[role=combobox][aria-label="Auto-save interval"]', '3000')
  await until(() => p.page.evaluate(() => JSON.parse(localStorage.getItem('autoSaveConfig')).intervalMs), ms => ms === 3000, 'the interval')
  await p.key('Escape')
  assert.equal(await p.page.$('[aria-label="Auto-save interval"]'), null)
  assert.equal(await width(), before)
}, { start: { autosaveMs: 60000 } })

test('a digit changes the label of the selection in one step, and otherwise picks the label for new shapes', async ({ p, image, stored }) => {
  const digit = id => `${labels.findIndex(l => l.id === id) + 1}`
  await p.click(260, 250)
  await p.click(1300, 450, { shift: true })
  await p.key(digit(blue))
  await until(() => api.stored(image), s => byKey(s, 'fixture-0').labelId === blue && byKey(s, 'fixture-2').labelId === blue, 'both labels stored')
  await p.key('z', 'Control')
  await until(() => api.stored(image), s => same(s, stored), 'both labels undone in one step')
  await p.click(1000, 900)
  await p.key(digit(green))
  await drawBoxes(p, spots.slice(0, 1))
  const now = await until(() => api.stored(image), s => s.length === stored.length + 1, 'the new box')
  assert.equal(now.find(s => !stored.some(o => o.id === s.id)).labelId, green)
  await p.key('v')
  await p.click(880, 400, { button: 'right' })
  await until(() => p.text(), t => /change label/i.test(t), 'menu')
  await p.key(digit(red))
  await until(() => api.stored(image), s => byKey(s, 'fixture-1').labelId === red, 'label chosen in the menu by its digit')
  assert.ok(!/change label/i.test(await p.page.evaluate(() => document.querySelector('[role=menu]')?.innerText ?? '')), 'the menu is closed')
  // Kept for the next visit
  await p.saved()
  await p.open(image.job_id, image)
  await until(() => newShapeLabel(p), name => name === labelName(green), 'the label last chosen for new shapes')
})

test('a new label does not change what the digits mean', async ({ p, image }) => {
  const project = (await api.call(`/jobs/${image.job_id}`)).project_id
  const digit = i => i < 9 ? `${i + 1}` : null
  const before = await offeredLabels(p)
  assert.deepEqual(before, labels.map(({ name }, i) => [name, digit(i)]))
  const added = await api.call(`/projects/${project}/labels`, { method: 'POST', body: JSON.stringify({ name: 'aardvark', color: '#123456' }) })
  try {
    await p.open(image.job_id, image)
    assert.deepEqual(await offeredLabels(p), [...before, ['aardvark', digit(before.length)]])
  } finally {
    await api.call(`/projects/${project}/labels/${added.id}`, { method: 'DELETE' })
  }
}, { alone: true })

/** Run with a label that somebody else adds to the project of the image's job, and remove it afterwards. */
async function withNewLabel(image, name, run) {
  const project = (await api.call(`/jobs/${image.job_id}`)).project_id
  const added = await api.call(`/projects/${project}/labels`, { method: 'POST', body: JSON.stringify({ name, color: '#123456' }) })
  const remove = () => api.call(`/projects/${project}/labels/${added.id}`, { method: 'DELETE' })
  try {
    await run(added, remove)
  } finally {
    await remove().catch(() => {})
  }
}
/** An image some steps on, which the page has not loaded yet as a neighbour or for the gallery, and the way there. */
async function furtherOn(p, image) {
  const list = await api.images(image.job_id)
  const at = list.findIndex(({ id }) => id === image.id)
  const steps = at + 25 < list.length ? 25 : -25
  return { far: list[at + steps], go: async () => { for (let i = 0; i < 25; i++) await p.page.keyboard.press(steps > 0 ? 'f' : 'd') } }
}
const ORPHANS = 'Orphaned Annotations Detected'

test('exports number the classes by name, not in the order of the digits', async ({ p, image }) => {
  await withNewLabel(image, 'aardvark', async () => {
    // The page does not know the new label yet; the export has to find out
    const names = (await api.labels(image.job_id)).map(({ name }) => name)
    assert.equal(names[0], 'aardvark')
    await p.fromMenu('Export')
    const preview = () => p.page.evaluate(() => document.querySelector('[role=dialog] pre')?.textContent)
    const coco = JSON.parse(await until(preview, Boolean, 'the preview', 60000))
    assert.deepEqual(coco.categories.map(({ name }) => name), names)
    await p.page.evaluate(() => [...document.querySelectorAll('[role=dialog] label')].find(l => l.textContent.includes('Training-ready dataset')).click())
    const yaml = await until(preview, text => text.includes('data.yaml'), 'the preview of the dataset')
    assert.deepEqual([...yaml.matchAll(/^ +\d+: (.*)$/gm)].map(match => match[1]), names)
  })
}, { alone: true })

test('a label added by somebody else is not taken for a deleted one', async ({ p, image }) => {
  const { far, go } = await furtherOn(p, image)
  await withNewLabel(image, 'latecomer', async added => {
    await api.reset(far.job_id, far, [A, { ...B, labelId: added.id }])
    await go()
    await until(() => p.header(), h => h.annotations === 2, 'the shapes of that image')
    await until(() => offeredLabels(p), offered => offered.some(([name]) => name === 'latecomer'), 'the new label')
    assert.ok(!(await p.text()).includes(ORPHANS))
    await p.saved()
    assert.equal(byKey(await api.stored(far), 'fixture-1').labelId, added.id)
  })
}, { alone: true })

test('without an answer about the labels nothing is called deleted, and with one it is', async ({ p, image }) => {
  const { far, go } = await furtherOn(p, image)
  await withNewLabel(image, 'short-lived', async (added, remove) => {
    await api.reset(far.job_id, far, [A, { ...B, labelId: added.id }])
    let isDown = true
    await p.page.setRequestInterception(true)
    p.page.on('request', r => isDown && new RegExp(`/jobs/${image.job_id}$`).test(r.url()) && r.method() === 'GET' ? r.abort() : r.continue())
    await go()
    await until(() => p.header(), h => h.annotations === 2, 'the shapes of that image')
    await wait(3000)
    assert.ok(!(await p.text()).includes(ORPHANS))
    await remove()
    isDown = false
    await until(() => p.text(), t => t.includes(ORPHANS) && t.includes('1 annotation with deleted labels'), 'the question about the deleted label', 20000)
    await p.clickButton('Delete Orphans')
    await until(() => p.header(), h => h.annotations === 1, 'only the other shape')
    await p.saved()
    assert.equal((await api.stored(far)).length, 1)
  })
}, { alone: true })

test('export says why it stops when no label is left', async ({ p, image }) => {
  await p.page.setRequestInterception(true)
  p.page.on('request', async r => {
    if (r.method() !== 'GET' || !new RegExp(`/jobs/${image.job_id}$`).test(r.url())) return r.continue()
    // The job as it is once its project has no labels, without deleting those the other tests need
    const answer = await api.call(`/jobs/${image.job_id}`)
    await r.respond({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': base, 'Access-Control-Allow-Credentials': 'true' }, body: JSON.stringify({ data: { ...answer, labels: [] }, message: '', status_code: 200, meta: null }) })
  })
  await p.fromMenu('Export')
  await until(() => p.text(), text => text.includes('some annotations have a label that was deleted'), 'the reason', 60000)
})

test('labels typed for a new project keep their order', async ({ p }) => {
  await p.page.goto(`${base}/dashboard/projects`, { waitUntil: 'networkidle2' })
  await p.clickButton('New project')
  await p.page.type('#projectName', `Order of labels ${Date.now()}`)
  await p.page.type('#projectLabels', 'zebra, person, car, bicycle, ant')
  await p.clickButton('Create project')
  const url = await until(() => p.page.url(), url => /projects\/\d+/.test(url), 'the new project')
  const id = url.match(/projects\/(\d+)/)[1]
  const made = await api.call(`/projects/${id}/labels`)
  await api.call(`/projects/${id}/archive`, { method: 'POST' })
  await api.call(`/projects/${id}`, { method: 'DELETE' })
  assert.deepEqual(made.sort((a, b) => a.created_at < b.created_at ? -1 : 1).map(({ name }) => name), ['zebra', 'person', 'car', 'bicycle', 'ant'])
})

test('what was just drawn is selected, and does not get in the way of the next shape', async ({ p, image, stored }) => {
  const digit = id => `${labels.findIndex(l => l.id === id) + 1}`
  const added = list => list.filter(s => !stored.some(o => o.id === s.id))
  await p.key('r')
  await p.click(1000, 700)
  await p.click(1200, 850)
  assert.equal(await p.selected(), 1)
  await p.key(digit(green))
  await p.key('ArrowRight', 'Shift')
  let now = await until(() => api.stored(image), s => added(s)[0]?.labelId === green && added(s)[0].x > 1005, 'its new label and place')
  const first = added(now)[0]
  near(rect(first), [1010, 700, 200, 150], px(p), 'moved by ten')
  // From its corner, where the handle would be, from inside it, and by dragging
  await p.click(1210, 850)
  await p.click(1400, 950)
  await p.drag([1050, 750], [1150, 820])
  assert.equal(await p.selected(), 1, 'only the last one')
  now = await until(() => api.stored(image), s => added(s).length === 3, 'all three')
  near(rect(added(now).find(s => s.id === first.id)), rect(first), 0.01, 'the first one is as it was')
  assert.ok(added(now).some(s => Math.abs(s.x - 1210) < 3 && Math.abs(s.width - 190) < 4), 'the one from its corner')
  assert.ok(added(now).some(s => Math.abs(s.x - 1050) < 3 && Math.abs(s.width - 100) < 4), 'the one inside it')
  await p.key('Escape')
  assert.equal(await p.selected(), 0, 'Escape clears the selection')
  // With the keyboard alone
  await p.key('Enter')
  assert.equal(await p.selected(), 1)
  await p.key('p')
  for (const [x, y] of [[300, 700], [500, 700], [400, 900]]) await p.click(x, y)
  await p.key('Enter')
  assert.equal(await p.selected(), 1)
  await until(() => api.stored(image), s => added(s).length === 5 && added(s).some(s => s.type === 'polygon'), 'the polygon')
})

test('after choosing a label the shortcuts work again', async ({ p, image, next }) => {
  await (await p.page.$(`${LABEL_BAR} [aria-label="${labels[1].name}"]`)).click()
  assert.equal(await newShapeLabel(p), labels[1].name)
  assert.equal(await p.focused(), 'page')
  await p.key('f')
  await p.ready(next)
  // With the keyboard alone, in a window too narrow for all labels: the list keeps the focus until the choice is made
  await p.page.setViewport({ width: 640, height: 900 })
  try {
    await (await p.page.waitForSelector(`${LABEL_BAR} [aria-haspopup]`)).focus()
    await p.key('Enter')
    await p.page.keyboard.type(labels[3].name)
    assert.equal(await p.focused(), 'Find a label')
    await p.key('Enter')
    assert.equal(await newShapeLabel(p), labels[3].name)
    assert.equal(await p.focused(), 'page')
  } finally {
    await p.page.setViewport({ width: 1440, height: 900 })
  }
  await p.key('d')
  await p.ready(image)
})

test('edit attributes', async ({ p, image }) => {
  await p.click(880, 400)
  await p.page.evaluate(() => {
    const row = [...document.querySelectorAll('[aria-selected="true"], tr.bg-emerald-50')].find(r => r.querySelector('button'))
    const b = [...row.querySelectorAll('button')].find(b => /attributes/i.test(b.getAttribute('aria-label') || b.title))
    b.click()
  })
  await p.clickButton('Add Attribute')
  await p.page.type('input[placeholder^="key" i]', 'plate')
  await p.page.type('input[placeholder^="value" i]', 'AB 12')
  await p.clickButton('Save')
  const now = await until(() => api.stored(image), s => byKey(s, 'fixture-1').attributes?.plate === 'AB 12', 'attribute stored')
  near(rect(byKey(now, 'fixture-1')), rect(B), 0.01, 'geometry untouched')
})

test('the save state is shown', async ({ p, image }) => {
  await p.click(880, 400)
  await p.key('Delete')
  await until(() => p.text(), t => /1 pending|1 unsaved change/i.test(t), 'waiting change is announced', 3000)
  await until(() => p.text(), t => /\bSaved\b/.test(t), 'save is announced', 9000)
  await until(() => api.stored(image), s => s.length === 3, 'stored')
}, { start: { autosaveMs: 3000 } })

/* ---------- saving under bad conditions ---------- */

/** Handle save requests by hand: `act` gets the request, and answers, delays or fails it. */
async function onSave(p, act) {
  const cdp = await p.page.createCDPSession()
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*/annotations/sync', requestStage: 'Request' }, { urlPattern: '*/annotations/sync', requestStage: 'Response' }] })
  let n = 0
  cdp.on('Fetch.requestPaused', async e => {
    if (e.request.method === 'OPTIONS') return cdp.send('Fetch.continueRequest', { requestId: e.requestId }).catch(() => {})
    const answered = e.responseStatusCode !== undefined || e.responseErrorReason !== undefined
    if (!answered) n++
    const go = () => cdp.send('Fetch.continueRequest', { requestId: e.requestId }).catch(() => {})
    const fail = () => cdp.send('Fetch.failRequest', { requestId: e.requestId, errorReason: 'ConnectionReset' }).catch(() => {})
    const refuse = status => cdp.send('Fetch.fulfillRequest', { requestId: e.requestId, responseCode: status, responseHeaders: [{ name: 'Access-Control-Allow-Origin', value: '*' }, { name: 'Content-Type', value: 'application/json' }], body: btoa('{"detail":"test"}') }).catch(() => {})
    await act({ n, answered, go, fail, refuse })
  })
  return { count: () => n, stop: () => cdp.detach() }
}

const drawBoxes = async (p, spots) => {
  await p.key('r')
  for (const [x, y] of spots) { await p.click(x, y); await p.click(x + 100, y + 80) }
}
const spots = [[1000, 700], [1150, 700], [1300, 700], [1450, 700]]
const boxesAt = (list, places) => places.every(([x, y]) => list.filter(s => s.type === 'rectangle' && Math.abs(s.x - x) < 5 && Math.abs(s.y - y) < 5 && Math.abs(s.width - 100) < 5).length === 1)

test('edits made during a slow save are all stored once', async ({ p, image, stored }) => {
  await onSave(p, async ({ answered, go }) => { if (!answered) await wait(1500); await go() })
  await drawBoxes(p, spots.slice(0, 2))
  await wait(1000)
  await drawBoxes(p, spots.slice(2))
  await p.key('v')
  await p.click(1050, 740)
  await p.drag([1050, 740], [1050, 840])
  await p.click(1200, 740)
  await p.key('Delete')
  const want = [[1000, 800], spots[2], spots[3]]
  const now = await until(() => api.stored(image), s => s.length === stored.length + 3 && boxesAt(s, want), 'all edits stored', 25000)
  assert.equal(now.length, stored.length + 3)
  await p.saved()
  await wait(1500)
  assert.equal((await api.stored(image)).length, stored.length + 3, 'and only once')
})

test('a refused save is shown and retried', async ({ p, image, stored }) => {
  await onSave(p, async ({ n, answered, go, refuse }) => { if (!answered && n <= 2) await refuse(500); else await go() })
  await drawBoxes(p, spots.slice(0, 2))
  await until(() => p.text(), t => /Save failed|Sync Error|Not saved|Failed to save/i.test(t), 'failure is shown')
  const now = await until(() => api.stored(image), s => s.length === stored.length + 2, 'stored after the retry', 30000)
  assert.ok(boxesAt(now, spots.slice(0, 2)))
  await p.saved()
})

test('a save whose answer is lost is not stored twice', async ({ p, image, stored }) => {
  await onSave(p, async ({ n, answered, go, fail }) => { if (answered && n === 1) await fail(); else await go() })
  await drawBoxes(p, spots.slice(0, 2))
  await until(() => api.stored(image), s => s.length >= stored.length + 2, 'stored')
  await wait(4000)
  await p.saved()
  const now = await api.stored(image)
  assert.equal(now.length, stored.length + 2, 'no duplicates')
  assert.ok(boxesAt(now, spots.slice(0, 2)))
  // The page knows the stored ones: editing one changes it instead of adding another.
  await p.key('v')
  await p.click(1050, 740)
  await p.drag([1050, 740], [1050, 840])
  const moved = await until(() => api.stored(image), s => boxesAt(s, [[1000, 800]]), 'later edit stored')
  assert.equal(moved.length, stored.length + 2)
})

test('one change the server cannot accept does not block the others', async ({ p, image, stored }) => {
  // Somebody else deletes B while this page still shows it.
  await api.call(`/jobs/${image.job_id}/annotations/sync`, { method: 'POST', body: JSON.stringify({ images: { [image.id]: { detections: { created: [], updated: [], deleted: [byKey(stored, 'fixture-1').id] } } } }) })
  await until(() => api.stored(image), s => s.length === stored.length - 1, 'deleted elsewhere')
  await p.click(880, 400)
  await p.drag([880, 400], [980, 460])
  await drawBoxes(p, spots.slice(0, 1))
  await until(() => api.stored(image), s => boxesAt(s, spots.slice(0, 1)), 'the new box is stored anyway', 20000)
})

test('drawing and switching at once stores on the right image', async ({ p, image, next, stored }) => {
  const before = await api.stored(next)
  await drawBoxes(p, spots.slice(0, 2))
  await p.page.keyboard.press('f')
  await p.ready(next)
  await drawBoxes(p, spots.slice(2))
  await p.page.keyboard.press('d')
  const now = await until(() => api.stored(image), s => s.length === stored.length + 2, 'first image')
  assert.ok(boxesAt(now, spots.slice(0, 2)))
  const other = await until(() => api.stored(next), s => s.length === before.length + 2, 'second image')
  assert.ok(boxesAt(other, spots.slice(2)), `boxes at ${JSON.stringify(other.map(s => [s.x, s.y, s.width, s.height]))}`)
})

test('shapes on two images that share an ID stay apart', async ({ p, image, next }) => {
  await api.reset(image.job_id, image, [{ ...A, key: '1700000000000' }, { ...B, key: '1700000000001' }])
  await api.reset(next.job_id, next, [{ ...A, key: '1700000000000' }, { ...B, key: '1700000000001' }])
  await p.open(image.job_id, image)
  await wait(4000)
  await p.click(260, 250)
  await p.click(880, 400, { shift: true })
  await p.key('Delete')
  await until(() => api.stored(image), s => s.length === 0, 'deleted on this image')
  assert.equal((await api.stored(next)).length, 2, 'and only there')
})

test('leaving for another page of the app keeps pending changes', async ({ p, image, stored }) => {
  await drawBoxes(p, spots.slice(0, 2))
  // Browser back inside the single-page app: no page unload happens.
  await p.page.evaluate(() => history.back())
  await wait(600)
  await until(() => api.stored(image), s => s.length === stored.length + 2, 'stored after leaving', 8000)
}, { start: { autosaveMs: 30000 } })

test('the message about a failed save goes when saving works', async ({ p, image, stored }) => {
  let broken = true
  await onSave(p, async ({ answered, go, refuse }) => { if (!answered && broken) await refuse(500); else await go() })
  await drawBoxes(p, spots.slice(0, 1))
  await p.clickButton('Back to the jobs')
  await p.clickButton('Save & Leave')
  await until(() => p.text(), t => /could not be saved/i.test(t), 'the failure')
  assert.ok(p.page.url().includes('/annotation'), 'still on the page')
  broken = false
  await p.clickButton('Save & Leave')
  await until(() => p.page.url(), url => url.includes('/tasks/'), 'the job list')
  await wait(1200)
  assert.ok(!/could not be saved/i.test(await p.text()), 'no old message on the next page')
  assert.equal((await api.stored(image)).length, stored.length + 1)
}, { start: { autosaveMs: 30000 } })

/* ---------- whose edits they are ---------- */

/** Open the image from the job list, so that both pages belong to one document and going between them keeps what is in memory. */
async function fromJobList(p, image) {
  await p.clickButton('Back to the jobs')
  await until(() => p.page.url(), url => url.includes('/tasks/'), 'the job list')
  await p.page.evaluate(() => { window.sameDocument = true; history.back() })
  await p.ready(image)
}

/** End the session as the server would, at the next request. */
const endSession = p => p.page.evaluate(() => { for (const token of ['access_token', 'refresh_token']) localStorage.setItem(token, 'ended') })

/** Two boxes that are not stored, and the user on the dashboard. Leaving the page itself would save or ask, so the session ends and the user signs in again elsewhere. */
async function unsavedOnDashboard(p, user) {
  await drawBoxes(p, spots.slice(0, 2))
  await p.page.evaluate(() => { window.sameDocument = true })
  await endSession(p)
  await p.page.keyboard.press('f')
  await until(() => p.page.url(), url => url.includes('/login?redirect='), 'the sign-in page')
  await p.page.evaluate(() => history.replaceState({}, '', '/login'))
  await p.signIn(user)
  await until(() => p.page.url(), url => url.endsWith('/dashboard'), 'the dashboard')
  await wait(500)
}

/** Signing out is in the menu of the account, at the bottom of the main menu. */
async function signOut(p) {
  await p.page.locator('aside button[aria-haspopup=menu]').click()
  await p.page.waitForSelector('[role=menu][aria-label="Your account"]')
  await p.clickButton('Sign out')
}

/** From the landing page, where signing out ends. */
async function goToSignIn(p) {
  await until(() => p.page.evaluate(() => {
    const link = [...document.querySelectorAll('a[href="/login"]')].find(a => a.offsetParent !== null)
    link?.click()
    return !!link
  }), Boolean, 'the way to sign in')
}

const staysLoaded = async p => assert.ok(await p.page.evaluate(() => window.sameDocument), 'the app was not loaded anew')

test('signing out with edits that cannot be saved asks first, and nothing of them is sent for the next user', async ({ p, image, stored }) => {
  let broken = true
  const saves = await onSave(p, async ({ answered, go, refuse }) => { if (!answered && broken) await refuse(500); else await go() })
  await unsavedOnDashboard(p, 'admin@example.com')
  await signOut(p)
  await until(() => p.text(), t => t.includes('2 annotation changes could not be saved'), 'the question')
  await until(() => p.focused(), name => name === 'Stay signed in', 'the focus on the harmless answer')
  await p.key('Enter')
  assert.ok(p.page.url().includes('/dashboard'), 'still signed in')
  await signOut(p)
  await until(() => p.text(), t => t.includes('2 annotation changes could not be saved'), 'the question again')
  await p.clickButton('Sign out without saving')
  await goToSignIn(p)
  const before = saves.count()
  broken = false
  await p.signIn('annotator1@example.com')
  await wait(6000)
  await staysLoaded(p)
  assert.equal(saves.count(), before, 'nothing is sent')
  assert.ok(same(await api.stored(image), stored), 'nothing is stored')
}, { start: { autosaveMs: 30000 } })

test('signing out while a save is slow waits for it', async ({ p, image, stored }) => {
  await onSave(p, async ({ answered, go }) => { if (!answered) await wait(2500); await go() })
  await unsavedOnDashboard(p, 'admin@example.com')
  await signOut(p)
  await until(() => p.text(), t => t.includes('Saving your annotations'), 'why it takes a moment')
  await goToSignIn(p)
  const now = await api.stored(image)
  assert.equal(now.length, stored.length + 2)
  assert.ok(boxesAt(now, spots.slice(0, 2)))
}, { start: { autosaveMs: 30000 } })

test('when the session ends, the edits wait for the same user and no other', async ({ p, image, stored }) => {
  await fromJobList(p, image)
  await endSession(p)
  await drawBoxes(p, spots.slice(0, 2))
  await until(() => p.page.url(), url => url.includes('/login?redirect='), 'the sign-in page')
  const said = await until(() => p.text(), t => t.includes('Your session ended.'), 'why to sign in again')
  assert.ok(/\d changes? (is|are) waiting to be saved\. Keep this tab open\./.test(said), 'what is waiting')
  await p.signIn('annotator1@example.com')
  await wait(4000)
  assert.ok(same(await api.stored(image), stored), 'not stored by another user')
  await staysLoaded(p)
  // That user leaves again, and the first one is back
  await p.page.evaluate(() => history.pushState({}, '', '/dashboard'))
  await signOut(p)
  await goToSignIn(p)
  await p.signIn('admin@example.com')
  await p.page.evaluate(url => history.pushState({}, '', url), `/annotation?jobId=${image.job_id}&imageId=${image.shared_image_id}`)
  await p.ready(image)
  const now = await until(() => api.stored(image), s => s.length === stored.length + 2, 'stored once the user is back')
  assert.ok(boxesAt(now, spots.slice(0, 2)))
  await until(() => p.header(), h => h.annotations === stored.length + 2, 'and shown')
  await staysLoaded(p)
})

test('browser Back with edits that cannot be saved asks like the arrow of the page', async ({ p, image, stored }) => {
  const saves = await onSave(p, async ({ answered, go, refuse }) => { if (!answered) await refuse(500); else await go() })
  await p.clickButton('Back to the jobs')
  await until(() => p.page.url(), url => url.includes('/tasks/'), 'the job list')
  // As the router does it: from the index it knows how far to go when a step back is not allowed
  await p.page.evaluate(url => {
    window.sameDocument = true
    history.pushState({ ...history.state, key: 'page', __TSR_key: 'page', __TSR_index: (history.state?.__TSR_index ?? 0) + 1 }, '', url)
  }, `/annotation?jobId=${image.job_id}&imageId=${image.shared_image_id}`)
  await p.ready(image)
  await drawBoxes(p, spots.slice(0, 2))
  const back = async () => {
    await p.page.evaluate(() => history.back())
    await until(() => p.text(), t => t.includes('2 changes are not stored yet'), 'the question')
  }
  await back()
  await p.clickButton('Stay on Page')
  await until(() => p.text(), t => !t.includes('are not stored yet'), 'the question to go')
  await until(() => p.page.url(), url => url.includes('/annotation'), 'the page')
  assert.equal((await p.header()).annotations, stored.length + 2)
  await back()
  await p.clickButton('Save & Leave')
  await until(() => p.text(), t => t.includes('The changes could not be saved. Try again, or leave without them.'), 'the failure')
  assert.ok((await p.text()).includes('2 changes are not stored yet'), 'still asking')
  await p.clickButton('Discard Changes')
  await until(() => p.page.url(), url => url.includes('/tasks/'), 'the job list')
  const before = saves.count()
  await wait(3000)
  assert.equal(saves.count(), before, 'nothing is sent any more')
  await staysLoaded(p)
}, { start: { autosaveMs: 30000 } })

/** An image gets its annotations by itself, or ahead of time in one answer with its neighbours. */
const annotationRequests = image => ({ patterns: [{ urlPattern: `*/images/${image.id}/annotations*` }, { urlPattern: '*/annotations/batch' }] })

test('a shape drawn before the stored ones arrive survives', async ({ p, image, next, stored }) => {
  const cdp = await p.page.createCDPSession()
  await cdp.send('Fetch.enable', annotationRequests(image))
  cdp.on('Fetch.requestPaused', async e => { await wait(4000); await cdp.send('Fetch.continueRequest', { requestId: e.requestId }).catch(() => {}) })
  await p.open(next.job_id, next)
  await p.page.keyboard.press('d')
  await p.ready(image)
  await drawBoxes(p, spots.slice(0, 1))
  const now = await until(() => api.stored(image), s => s.length === stored.length + 1, 'stored')
  assert.ok(boxesAt(now, spots.slice(0, 1)))
  await until(() => p.header(), h => h.annotations === stored.length + 1, 'old and new shapes are both shown', 12000)
})

test('annotations that fail to load are not shown as an empty image', async ({ p, image, next }) => {
  const cdp = await p.page.createCDPSession()
  let broken = true
  await cdp.send('Fetch.enable', annotationRequests(image))
  cdp.on('Fetch.requestPaused', e => void (broken && e.request.method !== 'OPTIONS'
    ? cdp.send('Fetch.fulfillRequest', { requestId: e.requestId, responseCode: 500, responseHeaders: [{ name: 'Access-Control-Allow-Origin', value: '*' }] })
    : cdp.send('Fetch.continueRequest', { requestId: e.requestId })).catch(() => {}))
  await p.open(next.job_id, next)
  await p.page.keyboard.press('d')
  await until(() => p.text(), t => /could not be loaded|couldn.t load/i.test(t), 'the failure is shown', 15000)
  broken = false
  await p.clickButton('Try again')
  await until(() => p.header(), h => h?.annotations === 4, 'loaded after trying again')
})

/* ---------- finding, copying and shaping faster ---------- */

const isPressed = (p, name) => p.page.evaluate(name => document.querySelector(`button[aria-label="${name}"]`)?.getAttribute('aria-pressed'), name)
/** How large the image is shown, in percent of its real size. */
const percent = async p => +(await p.page.evaluate(() => document.querySelector('[role=group][aria-label=Zoom]').innerText)).match(/(\d+)%/)[1]
const listed = p => p.page.evaluate(() => [...document.querySelectorAll('aside tr[data-line]')].map(row => row.innerText.trim().split(/\s+/)[0]))

test('highlight mode is one click or key away, also beside the closed list', async ({ p }) => {
  assert.equal(await isPressed(p, 'Highlight mode'), 'false')
  await p.clickButton('Highlight mode')
  assert.equal(await isPressed(p, 'Highlight mode'), 'true')
  await p.clickButton('Very strong')
  assert.equal(await isPressed(p, 'Very strong'), 'true')
  const stored = await until(() => p.page.evaluate(() => JSON.parse(localStorage.getItem('annotationAppearanceSettings') ?? '{}')), s => s.dimLevel === 'very-strong', 'kept for the next visit')
  assert.equal(stored.highlightMode, true)
  await p.key('h')
  assert.equal(await isPressed(p, 'Highlight mode'), 'false')
  assert.equal(await isPressed(p, 'Very strong'), undefined, 'levels are there only while it is on')
  await p.key('b', 'Control')
  await p.clickButton('Highlight mode')
  assert.equal(await isPressed(p, 'Highlight mode'), 'true')
}, { writes: false })

test('the list can be searched, and only the list', async ({ p }) => {
  const field = 'input[aria-label="Search the annotations"]'
  const all = await listed(p)
  await p.page.type(field, 'polygon')
  await until(() => listed(p), rows => rows.length < all.length, 'fewer lines')
  assert.equal((await p.header()).annotations, 4)
  await p.page.keyboard.press('Escape')
  await until(() => listed(p), rows => rows.length === all.length, 'all lines again')
  await p.page.type(field, 'h')
  assert.equal(await isPressed(p, 'Highlight mode'), 'false', 'what is typed is no shortcut')
})

test('with a search in the suggestions, only those found are accepted, and the next one is one of them', async ({ p, image }) => {
  // An earlier run on the same stack may have left some open, and what it rejected at a place is not brought up there again
  await api.call(`/jobs/${image.job_id}/predictions/decide`, { method: 'POST', body: JSON.stringify({ action: 'reject', image_ids: [image.id] }) })
  const x = Math.random() * 0.06, y = 0.62 + Math.random() * 0.3
  const found = (label_id, i, confidence) => ({ label_id, confidence, x_min: 0.02 + i * 0.1 + x, y_min: y, x_max: 0.04 + i * 0.1 + x, y_max: y + 0.03 })
  await api.call(`/images/${image.id}/predictions`, { method: 'POST', body: JSON.stringify({
    run: { id: crypto.randomUUID(), model_id: 'test', model_name: 'Test' },
    items: [found(red, 0, 0.95), found(red, 1, 0.9), found(red, 2, 0.3), found(blue, 3, 0.95), found(blue, 4, 0.9), found(green, 5, 0.9)],
  }) })
  const open = async () => (await api.call(`/images/${image.id}/annotations`)).predictions
  const field = 'input[aria-label="Search the annotations"]'
  await reloaded(p, image)
  await until(() => p.text(), t => t.includes('Accept 5'), 'all that are sure enough')
  await p.page.type(field, labelName(red))
  await until(() => p.text(), t => t.includes('Accept 2') && t.includes('Reject the other 1'), 'only those of the label')
  await p.clickButton('Accept 2')
  await until(open, left => left.length === 4, 'two accepted')
  assert.equal((await api.stored(image)).filter(s => s.labelId === red).length, 3)
  await p.page.click(field, { count: 3 })
  await p.page.type(field, labelName(blue))
  await until(() => listed(p), rows => rows.length === 3, 'the two of the other label below its name')
  await p.page.evaluate(() => document.activeElement.blur())
  for (const _ of [1, 2, 3, 4]) { await p.key('x'); await wait(150) }
  const left = await until(open, left => left.length === 2, 'only the two found are rejected')
  assert.deepEqual(left.map(row => row.label_id).sort(), [red, green].sort())
})

test('Alt and the eye of a label show only that label, and then all again', async ({ p, image, stored }) => {
  const solo = () => p.page.evaluate(name => document.querySelector(`button[aria-label="Hide all ${name}"], button[aria-label="Show all ${name}"]`)
    .dispatchEvent(new MouseEvent('click', { bubbles: true, altKey: true })), labelName(green))
  await solo()
  await wait(200)
  await p.drag([50, 100], [1600, 750])
  assert.equal(await p.selected(), 1, 'only the polygon is there')
  await p.click(1000, 900)
  await solo()
  await wait(200)
  await p.drag([50, 100], [1600, 750])
  assert.equal(await p.selected(), 4)
  await p.saved()
  assert.ok(same(await api.stored(image), stored), 'nothing is stored')
})

test('a double-click in the list and Z bring a shape close', async ({ p }) => {
  const before = await percent(p)
  const row = await p.page.evaluate(() => {
    const { x, y, height } = [...document.querySelectorAll('aside tr[aria-selected]')].find(row => row.offsetParent !== null).getBoundingClientRect()
    return [x + 40, y + height / 2]
  })
  await p.page.mouse.click(...row, { count: 2 })
  await until(() => percent(p), now => now > before * 1.5, 'zoomed in')
  assert.equal(await p.selected(), 1)
  await p.page.waitForSelector('[data-minimap]')
  await p.key('0')
  await until(() => percent(p), now => now === before, 'fits again')
  assert.equal(await p.page.$('[data-minimap]'), null)
  await p.key('z')
  await until(() => percent(p), now => now > before * 1.5, 'zoomed in with the key')
})

test('the small map goes where it is pressed', async ({ p, image }) => {
  for (let i = 0; i < 4; i++) await p.clickButton('Show the image larger')
  const map = await (await p.page.waitForSelector('[data-minimap]')).boundingBox()
  await p.page.mouse.click(map.x + map.width * 880 / image.width, map.y + map.height * 410 / image.height)
  await wait(300)
  const canvas = await p.page.evaluate(() => { const { x, y, width, height } = document.querySelector('[role=application]').getBoundingClientRect(); return [x + width / 2, y + height / 2] })
  await p.page.mouse.click(...canvas)
  await wait(200)
  const corners = await p.corners()
  near(corners, [760, 320, 1000, 500], 1, 'the box at that place is in the middle')
})

test('several shapes are copied with their labels to the same place on the next image, in one step', async ({ p, image, next, stored }) => {
  await p.click(880, 400)
  await p.click(1300, 450, { shift: true })
  await p.key('c', 'Control')
  const rest = await api.stored(next)
  await p.key('f')
  await p.ready(next)
  await p.move(200, 900)
  await p.key('v', 'Control')
  const now = await until(() => api.stored(next), s => s.length === rest.length + 2, 'both stored on the next image')
  const added = now.filter(s => !rest.some(o => o.id === s.id))
  const box = added.find(s => s.type === 'rectangle'), polygon = added.find(s => s.type === 'polygon')
  near(rect(box), rect(B), 0.1, 'box')
  near(polygon.points.flat(), C.points.flat(), 0.1, 'polygon')
  assert.deepEqual([box.labelId, polygon.labelId], [blue, green])
  assert.equal(await p.selected(), 2)
  await p.key('z', 'Control')
  await until(() => api.stored(next), s => s.length === rest.length, 'both gone')
  assert.ok(same(await api.stored(image), stored), 'the first image is as it was')
})

test('duplicate puts a copy beside the selection', async ({ p, image, stored }) => {
  await p.click(880, 400)
  await p.key('d', 'Control')
  const now = await until(() => api.stored(image), s => s.length === stored.length + 1, 'copy stored')
  const copy = now.find(s => !stored.some(o => o.id === s.id))
  near(rect(copy), [770, 330, 240, 180], 0.1, 'copy')
  assert.equal(copy.labelId, blue)
})

test('a press on the edge of a selected polygon makes a point, which can be dragged', async ({ p, image }) => {
  await p.click(1300, 450)
  await p.drag([1350, 310], [1350, 200])
  let now = await until(() => api.stored(image), s => byKey(s, 'fixture-2').points.length === 5, 'point stored')
  near(byKey(now, 'fixture-2').points[1], [1350, 200], 2 * px(p), 'new point')
  await p.key('z', 'Control')
  now = await until(() => api.stored(image), s => byKey(s, 'fixture-2').points.length === 4, 'undone')
  near(byKey(now, 'fixture-2').points.flat(), C.points.flat(), 0.1, 'as before')
})

test('an outline can be simplified from the menu', async ({ p, image }) => {
  const circle = Array.from({ length: 200 }, (_, i) => [960 + 300 * Math.cos(i * Math.PI / 100), 540 + 300 * Math.sin(i * Math.PI / 100)])
  await api.reset(image.job_id, image, [{ type: 'polygon', labelId: green, points: circle }])
  await reloaded(p, image)
  await p.click(960, 540, { button: 'right' })
  await until(() => p.text(), t => /simplify more/i.test(t), 'menu')
  await p.page.evaluate(() => [...document.querySelectorAll('[role=menuitem]')].find(b => /simplify more/i.test(b.innerText)).click())
  const [{ points }] = await until(() => api.stored(image), ([s]) => s.points.length < 40, 'fewer points stored')
  assert.ok(points.length >= 8, `${points.length} points`)
  for (const [x, y] of points) assert.ok(Math.abs(Math.hypot(x - 960, y - 540) - 300) < 1, 'on the old outline')
})

const ring = (x, y, radius, count) => Array.from({ length: count }, (_, i) => [x + radius * Math.cos(i / count * 2 * Math.PI), y + radius * Math.sin(i / count * 2 * Math.PI)])
/** With Ctrl held, or ⌘ as on a Mac, a frame from one place to another. */
const frame = async (p, from, to, key = 'Control') => {
  await p.page.keyboard.down(key)
  await p.drag(from, to)
  await p.page.keyboard.up(key)
}

test('Ctrl and a drag choose points of the selected polygon, which are moved and removed together', async ({ p, image }) => {
  const circle = ring(900, 500, 300, 40)
  await api.reset(image.job_id, image, [{ type: 'polygon', labelId: green, points: circle }])
  await reloaded(p, image)
  await p.click(900, 500)
  await frame(p, [1100, 150], [1300, 850])
  const right = circle.filter(([x]) => x > 1100)
  await until(() => p.text(), t => t.includes(`${right.length} points`), 'the points in the frame')
  assert.equal(await p.selected(), 1, 'the polygon stays selected')
  // Any of them takes all along
  await p.drag(circle[0], [circle[0][0] + 150, circle[0][1]])
  let [now] = await until(() => api.stored(image), ([s]) => s.points[0][0] > 1300, 'the move stored')
  near(now.points.flat(), circle.flatMap(([x, y]) => [x > 1100 ? x + 150 : x, y]), 2 * px(p), 'only the chosen points moved')
  await p.key('Delete')
  ;[now] = await until(() => api.stored(image), ([s]) => s?.points.length === 40 - right.length, 'the points removed')
  await p.key('z', 'Control')
  ;[now] = await until(() => api.stored(image), ([s]) => s.points.length === 40, 'one step back')
  // The polygon is still selected, with none of its points chosen
  await frame(p, [1150, 150], [1400, 850], 'Meta')
  await until(() => p.text(), t => t.includes(`${right.length} points`), 'the same with the key of a Mac')
  // In the menu of a shape, Delete and Escape are about the menu
  await p.click(900, 500, { button: 'right' })
  const hasMenu = () => p.page.evaluate(() => document.querySelector('[role=menu]') !== null)
  await until(hasMenu, Boolean, 'the menu')
  await p.key('Escape')
  await until(hasMenu, isOpen => !isOpen, 'the menu to close')
  assert.ok((await p.text()).includes(`${right.length} points`), 'the points are still chosen')
  // Without points, the same key is about the polygon again
  await p.key('Escape')
  await p.click(900, 500)
  await p.key('Delete')
  await until(() => api.stored(image), s => s.length === 0, 'the polygon deleted')
})

const inOverlaps = (p, name) => p.page.evaluate(name => {
  const button = [...document.querySelectorAll('[role=group][aria-label=Overlaps] button')].find(b => b.innerText.trim().startsWith(name))
  if (!button) throw new Error(`no button ${name}`)
  button.click()
}, name)

test('shapes that overlap are found, and cut or merged', async ({ p, image }) => {
  // A and D share 150 x 100 pixels
  await p.key('o')
  await until(() => p.text(), t => /Overlapping\s*1\b/.test(t) && /Inside\s*0/.test(t) && /Touching\s*0/.test(t), 'the pair')
  await inOverlaps(p, 'Cut B')
  // They are as large as each other, and a box without a corner is a polygon
  let now = await until(() => api.stored(image), s => s.filter(({ type }) => type === 'polygon').length === 2 && s.length === 4, 'the cut stored')
  const cut = now.find(s => s.type === 'polygon' && !s.frontendId?.startsWith('fixture-2'))
  assert.equal(cut.points.length, 6)
  await until(() => p.text(), t => /Overlapping\s*0/.test(t) && /Touching\s*1/.test(t), 'nothing shared any more')
  await p.key('z', 'Control')
  now = await until(() => api.stored(image), s => s.filter(({ type }) => type === 'rectangle').length === 3 && s.length === 4, 'both boxes again')
  await inOverlaps(p, 'Overlapping')
  await inOverlaps(p, 'Merge')
  now = await until(() => api.stored(image), s => s.length === 3, 'one box less')
  near(rect(now.find(s => s.type === 'rectangle' && !s.frontendId?.startsWith('fixture-1'))), [200, 200, 450, 300], 1, 'the box around both')
  await p.key('o')
  await until(() => p.text(), t => !t.includes('Overlapping'), 'the bar to go')
})

test('the polygons of a whole job are simplified, and get their points back', async ({ p, image, next }) => {
  const circles = [ring(900, 500, 300, 200), ring(900, 500, 200, 150)]
  for (const [i, each] of [image, next].entries()) await api.reset(each.job_id, each, [{ type: 'polygon', labelId: green, points: circles[i] }])
  await reloaded(p, image)
  const inDialog = name => p.page.evaluate(name => [...document.querySelectorAll('[role=dialog] button')].find(b => b.innerText.trim().startsWith(name)).click(), name)
  await p.clickButton('Take points out')
  await until(() => p.text(), t => t.includes('200 points in 1 polygon on 1 image'), 'this image counted')
  await inDialog('This job')
  await until(() => p.text(), t => /Simplify \d+ polygons/.test(t) && !t.includes('on 1 image'), 'the job counted')
  await inDialog('Simplify')
  await until(() => p.text(), t => t.includes('Polygons simplified'), 'the run', 30000)
  for (const each of [image, next]) {
    const [{ points }] = await api.stored(each)
    assert.ok(points.length > 8 && points.length < 60, `${points.length} points`)
  }
  // The server does it, and the answer gets lost
  const cdp = await p.page.createCDPSession()
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*/polygons/simplify/undo', requestStage: 'Response' }] })
  cdp.on('Fetch.requestPaused', e => void (e.request.method === 'OPTIONS' ? cdp.send('Fetch.continueRequest', { requestId: e.requestId }) : cdp.send('Fetch.failRequest', { requestId: e.requestId, errorReason: 'ConnectionReset' })).catch(() => {}))
  await inDialog('Undo')
  await until(() => p.text(), t => t.includes('Not all points are back'), 'the failure', 30000)
  await cdp.send('Fetch.disable')
  await inDialog('Go on')
  await until(() => p.text(), t => t.includes('The points are back'), 'the undo', 30000)
  for (const [i, each] of [image, next].entries()) near((await api.stored(each))[0].points.flat(), circles[i].flat(), 0.01, 'as before')
  await inDialog('Close')
  // The page has what the server has, so what is drawn now keeps it
  await p.click(900, 500)
  await p.key('ArrowRight')
  await until(() => api.stored(image), ([s]) => Math.abs(s.points[0][0] - circles[0][0][0] - 1) < 0.1 && s.points.length === 200, 'an edit of the restored polygon')
}, { ownJob: true })

test('Shift and F go to the next image without annotations, and the gallery says how many have some', async ({ p, list }) => {
  const annotated = list.filter(image => image.annotation_count > 0).length
  assert.ok((await p.text()).includes(`${annotated} / ${list.length} annotated`), 'progress')
  const at = list.findIndex(({ id }) => id === p.image.id)
  const empty = [...list.slice(at + 1), ...list.slice(0, at)].find(image => image.annotation_count === 0)
  assert.ok(empty, 'there is an image without annotations')
  await p.key('F', 'Shift')
  await until(() => p.header(), h => h?.number === empty.sequence_number + 1 && h.annotations === 0, 'the empty image')
}, { writes: false })

/* ---------- the job as a whole ---------- */

const setStatus = (id, status) => api.call(`/jobs/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) })
const offersToFinish = p => p.page.evaluate(() => [...document.querySelectorAll('header button')].some(b => b.getAttribute('aria-label') === 'Mark as done'))

test('a job is handed in from the page: saved first, and asked about at its last image', async ({ p, image, stored }) => {
  const id = image.job_id
  await setStatus(id, 'in_progress')
  const last = (id === +job ? images : await api.images(id)).at(-1)
  await p.open(id, image)
  assert.ok(await offersToFinish(p))
  await drawBoxes(p, spots.slice(0, 1))
  await p.clickButton('Mark as done')
  const { total_images, annotated_images } = await api.call(`/jobs/${id}`)
  await until(() => p.text(), t => t.includes(`${total_images - annotated_images} images of ${total_images} have no annotations`), 'the question about empty images')
  assert.equal((await api.stored(image)).length, stored.length + 1, 'saved before asking')
  await p.clickButton('Keep working')
  assert.equal((await api.call(`/jobs/${id}`)).status, 'in_progress')
  await p.open(id, last)
  await p.key('f')
  await until(() => p.text(), t => t.includes('That was the last image'), 'the offer at the last image')
  await p.clickButton('Mark as done', '[role=dialog]')
  await until(() => p.page.url(), url => url.includes('/tasks/'), 'the job list')
  await until(() => p.text(), t => t.includes(`Job #${id} is done`), 'the message')
  assert.notEqual((await api.call(`/jobs/${id}`)).status, 'in_progress')
  // Sent back by the reviewer, who says why
  await api.call(`/jobs/${id}/approve`, { method: 'POST', body: JSON.stringify({ is_approved: false, rejection_reason: 'Boxes 1-3 have the wrong label' }) })
  await p.open(id, image)
  await until(() => p.text(), t => t.includes('Returned: Boxes 1-3 have the wrong label'), 'the note')
  await p.clickButton('Hide the reviewer')
  assert.ok(!(await p.text()).includes('Returned:'))
  await setStatus(id, 'in_progress')
}, { ownJob: true, start: { autosaveMs: 30000 } })

test('only those who may finish a job are offered to', async ({ p, browser, image }) => {
  const id = image.job_id
  await setStatus(id, 'in_progress')
  const { assignee_id } = await api.call(`/jobs/${id}`)
  const members = await Promise.all([1, 2].map(async n => {
    const user = `annotator${n}@example.com`
    const own = new Api(api.url)
    await own.login(user)
    return { user, id: (await own.call('/auth/me')).id }
  }))
  for (const { user, id: userId } of members) {
    const other = new AnnotationPage(browser, base, api)
    try {
      await other.start({ user })
      await other.open(id, image)
      await wait(500)
      assert.equal(await offersToFinish(other), userId === assignee_id, user)
    } finally {
      await other.close()
    }
  }
  await setStatus(id, 'review')
  await p.open(id, image)
  await wait(500)
  assert.ok(!await offersToFinish(p), 'not for a job in review')
  await setStatus(id, 'in_progress')
}, { ownJob: true })

/** Names of the buttons in the header. */
const headerButtons = p => p.page.evaluate(() => [...document.querySelectorAll('header button')].map(b => b.getAttribute('aria-label') || b.innerText.trim()))
const approve = (id, body) => api.call(`/jobs/${id}/approve`, { method: 'POST', body: JSON.stringify(body) })

test('a finished job is accepted or returned from its page', async ({ p, image }) => {
  const id = image.job_id
  await setStatus(id, 'completed')
  try {
    await p.open(id, image)
    const names = await until(() => headerButtons(p), all => all.includes('Accept'), 'the decision')
    assert.ok(names.includes('Return') && !names.includes('Mark as done'))
    assert.ok((await p.text()).includes('Completed'))
    await p.clickButton('Accept')
    await until(() => p.page.url(), url => url.includes('/tasks/'), 'the job list')
    assert.equal((await api.call(`/jobs/${id}`)).status, 'approved')
    await p.open(id, image)
    await until(() => p.text(), t => t.includes('Approved: what you change here changes accepted work.'), 'the note for a maintainer')
    const approved = await headerButtons(p)
    assert.ok(approved.includes('Return') && !approved.includes('Accept'))
    await p.clickButton('Return')
    await p.page.type('#return-reason', 'The truck on the left is missing')
    await p.clickButton('Return job')
    await until(() => p.page.url(), url => url.includes('/tasks/'), 'the job list')
    const { status, rejection_reason } = await api.call(`/jobs/${id}`)
    assert.deepEqual([status, rejection_reason], ['in_progress', 'The truck on the left is missing'])
  } finally {
    await setStatus(id, 'in_progress')
  }
}, { ownJob: true })

test('an approved job can be looked at but not changed by an annotator', async ({ p, browser, image, stored }) => {
  const id = image.job_id
  await setStatus(id, 'completed')
  await approve(id, { is_approved: true })
  const other = new AnnotationPage(browser, base, api)
  try {
    await other.start({ user: 'annotator1@example.com' })
    const saves = await onSave(other, ({ go }) => go())
    await other.open(id, image)
    await until(() => other.text(), t => t.includes('Approved: this job is finished'), 'the note')
    const buttons = await headerButtons(other)
    for (const name of ['Return', 'Accept', 'Mark as done']) assert.ok(!buttons.includes(name), name)
    await other.clickButton('More actions')
    assert.deepEqual(await other.page.$$eval('[role=menuitem]', all => all.map(item => item.innerText.trim())), ['Export'], 'nothing to delete with')
    await other.key('Escape')
    const blocked = await other.page.evaluate(() => [...document.querySelectorAll('button[aria-disabled="true"]')].map(b => b.getAttribute('aria-label')))
    for (const name of ['Rectangle', 'Polygon', 'Magic Select', 'Text Prompt', 'Bbox Prompt', 'Undo']) assert.ok(blocked.includes(name), name)
    assert.ok(!blocked.includes('Select'))
    await other.clickButton('Rectangle')
    assert.equal(await other.page.$('[role=listbox]'), null, 'no labels to choose')
    await other.click(880, 400)
    assert.equal(await other.selected(), 1, 'selecting still works')
    await other.drag([880, 400], [980, 500])
    await other.key('ArrowRight')
    await other.key('Delete')
    await other.key('c', 'Control')
    await other.key('v', 'Control')
    await other.key('1')
    await drawBoxes(other, spots.slice(0, 1))
    await other.click(880, 400, { button: 'right' })
    assert.ok(!/change label/i.test(await other.text()), 'no menu')
    assert.ok(!(await other.page.evaluate(() => [...document.querySelectorAll('aside button')].some(b => /^(delete|clear all)/i.test(b.getAttribute('aria-label') || b.innerText)))), 'nothing to delete with')
    await wait(2500)
    assert.equal(saves.count(), 0, 'nothing is sent')
    assert.equal((await other.header()).annotations, stored.length)
    assert.deepEqual(other.problems, [])
    // A maintainer may still correct it
    await p.open(id, image)
    await p.click(880, 400)
    await p.key('Delete')
    await until(() => api.stored(image), s => s.length === stored.length - 1, 'the correction')
  } finally {
    await other.close()
    await setStatus(id, 'in_progress')
  }
}, { ownJob: true })

test('from the list of a quality review to an image and back', async ({ p, image }) => {
  const { project_id } = await api.call(`/jobs/${image.job_id}`)
  const review = await api.call('/qc/sessions', { method: 'POST', body: JSON.stringify({ project_id, name: 'There and back', job_id: image.job_id }) })
  const isReview = url => url.includes('/dashboard/qc') && url.includes(review.id)
  try {
    const { items: [item] } = await api.call(`/qc/sessions/${review.id}/queue`)
    await api.call(`/qc/sessions/${review.id}/verdict`, { method: 'POST', body: JSON.stringify({ item_key: item.item_key, verdict: 'bad', image_id: item.image_id }) })
    await p.page.goto(`${base}/dashboard/qc?sessionId=${review.id}`, { waitUntil: 'domcontentloaded' })
    await until(() => p.clickButton('See what was judged').then(() => true, () => false), Boolean, 'the way to what is judged')
    await until(() => p.clickButton('Bad', '[aria-label=Show]').then(() => true, () => false), Boolean, 'the list of bad images')
    const link = 'main a[aria-label$=" in Annotation"]'
    await p.page.waitForSelector(link)
    await p.page.evaluate(selector => { window.sameDocument = true; document.querySelector(selector).click() }, link)
    await until(() => headerButtons(p), all => all.includes('Back to the review'), 'the annotation page')
    await until(() => p.text(), t => /Image \d+ of \d+/.test(t), 'the image')
    await p.key('f')
    const address = new URL(p.page.url()).searchParams
    assert.deepEqual([address.get('from'), address.get('session')], ['qc', review.id], 'the next image keeps the way back')
    await p.clickButton('Back to the review')
    await until(() => p.page.url(), isReview, 'the review')
    await p.page.waitForSelector(link)
    await staysLoaded(p)
    // From a copied address there is nothing to go back to in this tab
    await p.page.goto(`${base}/annotation?jobId=${image.job_id}&imageId=${image.shared_image_id}&from=qc&session=${review.id}`, { waitUntil: 'domcontentloaded' })
    await p.ready(image)
    await p.clickButton('Back to the review')
    await until(() => p.page.url(), isReview, 'the review again')
  } finally {
    await api.call(`/qc/sessions/${review.id}`, { method: 'DELETE' })
  }
})

test('deleting everything names what it deletes, and undo brings it back', async ({ p, image, stored }) => {
  const id = image.job_id
  const all = id === +job ? images : await api.images(id)
  const before = []
  for (const each of all) before.push(await api.stored(each))
  const shapes = before.flat().length, onImages = before.filter(list => list.length > 0).length
  await p.clickButton('More actions')
  await p.clickButton('Delete all annotations of this job')
  await until(() => p.text(), t => t.includes(`${shapes.toLocaleString('en-US')} annotations on ${onImages} images`), 'the number of annotations and images', 30000)
  await until(() => p.focused(), name => name === 'Cancel', 'the focus on the harmless answer')
  await p.key('Enter')
  assert.equal((await p.header()).annotations, stored.length)
  try {
    await p.clickButton('More actions')
    await p.clickButton('Delete all annotations of this job')
    await until(() => p.text(), t => t.includes('This deletes'), 'the question')
    await p.clickButton(`Delete ${shapes.toLocaleString('en-US')} annotations`)
    await until(async () => (await api.call(`/jobs/${id}`)).annotated_images, n => n === 0, 'everything to be deleted', 60000)
    assert.equal((await api.labels(id)).length, labels.length)
    await p.key('z', 'Control')
    const now = await until(() => api.stored(image), s => s.length === stored.length, 'this image to be restored')
    near(rect(byKey(now, 'fixture-1')), rect(B), 0.01, 'at its place')
  } finally {
    await p.saved().catch(() => {})
    for (const [i, each] of all.entries()) if (before[i].length > 0) await api.reset(id, each, before[i].map(s => ({ ...s, key: s.frontendId })))
  }
}, { ownJob: true, start: { autosaveMs: 800 } })

/* ---------- run ---------- */

// Neighbouring 1920x1080 images, so switching between them is covered with the same coordinates.
const pairsOf = list => {
  const pairs = []
  for (let i = 0; i + 1 < list.length; i++) if (list[i].width === 1920 && list[i + 1].width === 1920) pairs.push([list[i], list[++i]])
  return pairs
}
const pairs = (await Promise.all(jobs.map(j => j === job ? images : api.images(j)))).flatMap(pairsOf)
const ownPairs = (await Promise.all(arg('own-jobs', '93,94,95,96,97,98').split(',').map(j => api.images(j)))).map(list => pairsOf(list)[0])
const chosen = tests.filter(t => (!only.length || only.some(o => t.name.includes(o))) && !(flag('read-only') && t.writes))
for (const t of chosen.filter(t => t.writes)) t.images = (t.ownJob ? ownPairs : pairs).shift()
// In a job that no test writes to, since those run at the same time
const untouched = await api.images(arg('look-job', '92'))
const looks = untouched.slice(10, 20)
const expected = await Promise.all(looks.map(async i => (await api.stored(i)).length))

async function run(t, browser) {
  const started = performance.now()
  const p = new AnnotationPage(browser, base, api)
  try {
    let context
    if (t.writes) {
      if (!t.images) throw new Error(`no image left for this test: name more jobs with ${t.ownJob ? '--own-jobs' : '--jobs'}`)
      const [image, next] = t.images
      await api.reset(next.job_id, next, [A])
      context = { image, next, stored: await api.reset(image.job_id, image, [A, B, C, D]) }
    } else {
      context = { image: looks[0], list: untouched }
    }
    await p.start(t.start)
    await p.open(context.image.job_id, context.image)
    await until(() => p.header(), h => h.annotations === (context.stored?.length ?? expected[0]), 'shapes on opening')
    await t.run({ p, browser, ...context })
    assert.deepEqual(p.problems, [])
    console.log(`ok    ${t.name} (${Math.round((performance.now() - started) / 100) / 10} s)`)
    return true
  } catch (error) {
    console.log(`FAIL  ${t.name}\n      ${[...error.message.split('\n'), ...p.notes.slice(-8)].join('\n      ')}`)
    if (arg('shots')) await p.page?.screenshot({ path: `${arg('shots')}/${t.name.replace(/\W+/g, '-')}.png` }).catch(() => {})
    return false
  } finally {
    await p.close().catch(() => {})
  }
}

const failed = await runAll(chosen, { workers: +arg('workers', '8'), launch, run })
console.log(failed ? `${failed} of ${chosen.length} failed` : `all ${chosen.length} passed`)
process.exit(failed ? 1 : 0)
