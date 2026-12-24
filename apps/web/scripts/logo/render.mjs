/**
 * Draws every picture of the logo from the 3D model in `src/components/crystal`. Run it after a change to the model:
 *
 *   node scripts/logo/render.mjs            all of them
 *   node scripts/logo/render.mjs favicon    only those with "favicon" in their path
 *
 * It needs a GPU to be quick. Without one it still works, but takes minutes. The turning one also needs `ffmpeg`.
 */
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import puppeteer from 'puppeteer'
import { createServer } from 'vite'

const web = path.resolve(import.meta.dirname, '../..'), only = process.argv[2] ?? ''
/** The crystal fills its square at this zoom. */
const FULL = 1.05
const TINY = { small: true, zoom: FULL }

const files = []
for (const ground of ['white', 'black']) {
  for (const size of [48, 96, 192]) files.push({ to: `public/logo/small-${ground}-${size}.webp`, still: { ...TINY, size, ground, samples: 256 } })
  for (const size of [256, 512, 1024]) files.push({ to: `public/logo/large-${ground}-${size}.webp`, still: { size, ground } })
}
const icon = size => ({ ...TINY, size, samples: 512, heavier: 1.1 })
files.push(
  { to: 'public/favicon-16x16.png', still: icon(16) },
  { to: 'public/favicon-32x32.png', still: icon(32) },
  { to: 'public/favicon.ico', stills: [16, 32, 48].map(icon) },
  // Phones put their own shape around this one, and black behind what is clear.
  { to: 'public/apple-touch-icon.png', still: { size: 360, zoom: FULL }, page: { width: 180, height: 180, html: src => `<img src="${src}" style="width:140px;margin:20px">` } },
  // One turn, for browsers that cannot draw the live one.
  { to: 'public/logo/turn-white.webm', still: { size: 320, samples: 24 }, rate: 24 },
  { to: '../../assets/logo.png', still: { size: 512 } },
  { to: '../../assets/logo-dark.png', still: { size: 512, ground: 'black' } },
  {
    to: 'public/share.png', still: { size: 1000 }, page: {
      width: 1200, height: 630,
      html: src => `<style>
        @font-face { font-family: Instrument; src: url(/node_modules/@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2); font-weight: 400 700 }
        body { display: flex; align-items: center; font-family: Instrument; color: #0e0e10; letter-spacing: -0.04em }
        img { width: 540px; margin-left: 28px } div { width: 560px; margin-left: 34px }
        b { display: block; font-size: 74px; font-weight: 650; line-height: 1 } p { margin: 26px 0 0; font-size: 36px; line-height: 1.25; letter-spacing: -0.025em; color: #5c5c66 }
      </style><img src="${src}"><div><b>AnnotateANU</b><p>Auto-annotate images with any vision model</p></div>`,
    },
  },
)

const bytes = url => Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')

/** An icon file is a list of PNG files with an index in front. */
function ico(pictures) {
  const index = Buffer.alloc(6 + 16 * pictures.length)
  index.writeUInt16LE(1, 2)
  index.writeUInt16LE(pictures.length, 4)
  let at = index.length
  pictures.forEach(({ size, png }, i) => {
    const row = 6 + 16 * i
    index.writeUInt8(size, row)
    index.writeUInt8(size, row + 1)
    index.writeUInt16LE(1, row + 4)
    index.writeUInt16LE(32, row + 6)
    index.writeUInt32LE(png.length, row + 8)
    index.writeUInt32LE(at, row + 12)
    at += png.length
  })
  return Buffer.concat([index, ...pictures.map(({ png }) => png)])
}

/** One turn as a video that is clear around the crystal. */
async function film(draw, still, rate) {
  const folder = await mkdtemp(path.join(tmpdir(), 'turn-'))
  try {
    for (const [i, yaw] of (await draw.turn(rate)).entries()) await writeFile(path.join(folder, `${String(i).padStart(4, '0')}.png`), bytes(await draw({ ...still, yaw })))
    const out = path.join(folder, 'turn.webm')
    const vp9 = ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-crf', '50', '-b:v', '0', '-deadline', 'good', '-cpu-used', '3', '-auto-alt-ref', '0', '-row-mt', '1', '-threads', '8', '-g', '240']
    execFileSync('ffmpeg', ['-v', 'error', '-framerate', String(rate), '-i', path.join(folder, '%04d.png'), ...vp9, out], { stdio: 'inherit' })
    return await readFile(out)
  } finally {
    await rm(folder, { recursive: true })
  }
}

const vite = await createServer({ root: web, logLevel: 'error', server: { host: '127.0.0.1', port: 0, hmr: false, watch: null } })
await vite.listen()
const { port } = vite.httpServer.address()
const browser = await puppeteer.launch({ args: ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist', ...(process.env.CI ? ['--no-sandbox'] : [])] })
try {
  const lab = await browser.newPage()
  lab.on('pageerror', error => console.error(error.message))
  lab.on('console', message => message.type() === 'error' && console.error(message.text()))
  await lab.goto(`http://127.0.0.1:${port}/scripts/logo/still.html`)
  await lab.waitForFunction('window.still')
  const draw = still => lab.evaluate(options => window.still(options), still)
  draw.turn = rate => lab.evaluate(rate => window.turn(rate), rate)
  const webp = url => lab.evaluate(async src => {
    const image = new Image()
    image.src = src
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    canvas.getContext('2d').drawImage(image, 0, 0)
    return canvas.toDataURL('image/webp', 0.9)
  }, url)

  for (const { to, still, stills, page, rate } of files.filter(file => file.to.includes(only))) {
    let out
    if (stills) {
      const pictures = []
      for (const one of stills) pictures.push({ size: one.size, png: bytes(await draw(one)) })
      out = ico(pictures)
    } else if (rate) out = await film(draw, still, rate)
    else {
      const url = await draw(still)
      if (page) {
        const sheet = await browser.newPage()
        await sheet.setViewport({ width: page.width, height: page.height })
        await sheet.goto(`http://127.0.0.1:${port}/scripts/logo/still.html`)
        await sheet.setContent(`<style>* { box-sizing: border-box } body { margin: 0; height: ${page.height}px; background: #fff }</style>${page.html(url)}`)
        await sheet.evaluate(() => Promise.all([document.fonts.ready, ...[...document.images].map(image => image.decode())]))
        out = Buffer.from(await sheet.screenshot({ type: 'png' }))
        await sheet.close()
      } else out = bytes(to.endsWith('.webp') ? await webp(url) : url)
    }
    const file = path.resolve(web, to)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, out)
    console.log(`${path.relative(web, file)}  ${(out.length / 1024).toFixed(1)} KB`)
  }
} finally {
  await browser.close()
  await vite.close()
}
