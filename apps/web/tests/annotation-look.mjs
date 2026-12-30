// Compares how two builds draw the same image and annotations, pixel by pixel. Reads only.
// node tests/annotation-look.mjs --base http://localhost:28743 --against http://localhost:28722 --api http://localhost:28721 [--job 1] [--image 3] [--shots dir]
import { writeFile } from 'node:fs/promises'
import { AnnotationPage, Api, arg, launch, wait } from './annotation-driver.mjs'

const LOOKS = {
  outlines: {},
  filled: { fillOpacity: 40, selectedOpacity: 70 },
  labels: { showLabels: true, strokeWidth: 4 },
  highlight: { highlightMode: true, dimLevel: 'strong', fillOpacity: 20 },
  'boxes only': { showPolygons: false, fillOpacity: 30 },
}
/** Shapes that are not finished, in shares of the image. The buttons and texts over the canvas are hidden for them, which may differ between builds. */
const DRAFTS = {
  crosshair: async (p, at) => { await p.key('r'); await p.move(...at(0.4, 0.4)) },
  'half a box': async (p, at) => { await p.key('r'); await p.click(...at(0.2, 0.2)); await p.move(...at(0.6, 0.5)) },
  'half a polygon': async (p, at) => { await p.key('p'); for (const place of [[0.2, 0.2], [0.6, 0.25], [0.7, 0.6]]) await p.click(...at(...place)); await p.move(...at(0.3, 0.7)) },
  'closing a polygon': async (p, at) => { await p.key('p'); for (const place of [[0.2, 0.2], [0.6, 0.25], [0.7, 0.6]]) await p.click(...at(...place)); await p.move(...at(0.2, 0.2)) },
  'selection frame': async (p, at) => { await p.page.mouse.move(...await p.at(...at(0.002, 0.002))); await p.page.mouse.down(); for (const share of [0.1, 0.2, 0.3]) await p.move(...at(share, share)) },
}
const defaults = {
  fillOpacity: 0, selectedOpacity: 30, strokeWidth: 2, showLabels: false, showPolygons: true, showRectangles: true, showHoverTooltips: true,
  highlightMode: false, dimLevel: 'medium', tinyThresholdSettings: { unit: 'percentage', percentageWarning: 2, percentageCritical: 0.5, pixelsWarning: 2000, pixelsCritical: 500 },
}

const api = new Api(arg('api', 'http://localhost:28721'))
await api.login()
const image = (await api.images(arg('job', '1')))[+arg('image', '3')]
const middle = (await api.stored(image)).find(s => s.type === 'rectangle')
const browser = await launch()
const judge = await browser.newPage()

async function shoot(base, look, zoomed) {
  const p = new AnnotationPage(browser, base, api)
  await p.start({ appearance: { ...defaults, ...look } })
  await p.open(arg('job', '1'), image)
  await wait(3000)
  if (look.select) await p.click(middle.x + middle.width / 2, middle.y + middle.height / 2)
  if (!look.draw) await p.page.mouse.move(700, 20)
  const [x0, y0] = await p.at(0, 0)
  const [x1, y1] = await p.at(image.width, image.height)
  if (zoomed) {
    for (let i = 0; i < 3; i++) await p.page.click('button[title*="Zoom In" i], button[aria-label*="Zoom In" i]')
    await p.page.mouse.move(700, 20)
  }
  if (look.draw) {
    await p.page.addStyleTag({ content: '[role=application] ~ * { visibility: hidden !important }' })
    await look.draw(p, (x, y) => [x * image.width, y * image.height])
  }
  await wait(600)
  // Without the last option the page is resized for the picture, and the pointer leaves the canvas
  const shot = await p.page.screenshot({ encoding: 'base64', captureBeyondViewport: false, clip: { x: Math.round(x0) + 1, y: Math.round(y0) + 1, width: Math.floor(x1 - x0) - 3, height: Math.floor(y1 - y0) - 3 } })
  await p.close()
  return shot
}

for (const [name, look] of Object.entries({ ...LOOKS, selected: { select: true, fillOpacity: 10, showLabels: true },
  ...Object.fromEntries(Object.entries(DRAFTS).map(([name, draw]) => [name, { draw, fillOpacity: 40, strokeWidth: 3 }])),
})) {
  const shots = await Promise.all([arg('base'), arg('against')].map(base => shoot(base, look)))
  const { different, total, worst, picture } = await judge.evaluate(async sources => {
    const pixels = await Promise.all(sources.map(async source => {
      const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${source}`)).blob())
      const ctx = new OffscreenCanvas(picture.width, picture.height).getContext('2d')
      ctx.drawImage(picture, 0, 0)
      return ctx.getImageData(0, 0, picture.width, picture.height)
    }))
    const [a, b] = pixels
    let different = 0, worst = 0
    const canvas = document.createElement('canvas')
    canvas.width = a.width
    canvas.height = a.height
    const marks = new ImageData(a.width, a.height)
    for (let i = 0; i < a.data.length; i += 4) {
      const d = Math.max(...[0, 1, 2].map(c => Math.abs(a.data[i + c] - b.data[i + c])))
      worst = Math.max(worst, d)
      if (d > 48) different++
      marks.data.set([d > 48 ? 255 : a.data[i] / 4, a.data[i + 1] / 4, a.data[i + 2] / 4, 255], i)
    }
    canvas.getContext('2d').putImageData(marks, 0, 0)
    return { different, total: a.data.length / 4, worst, picture: canvas.toDataURL().split(',')[1] }
  }, shots)
  console.log(`${name.padEnd(12)} ${(different / total * 100).toFixed(3)} % of pixels differ visibly, largest difference ${worst}`)
  if (arg('shots')) for (const [kind, data] of [['new', shots[0]], ['old', shots[1]], ['diff', picture]]) await writeFile(`${arg('shots')}/look-${name.replace(' ', '-')}-${kind}.png`, Buffer.from(data, 'base64'))
}
await browser.close()
