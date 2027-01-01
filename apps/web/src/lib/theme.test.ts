import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { ANIMATION_COLORS } from './motion-config.ts'

const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8')

/** A hex colour or the "240 7% 6%" of an hsl() variable, as light from 0 to 1. */
function luminance(value: string): number {
  let rgb: number[]
  if (value.startsWith('#')) rgb = [1, 3, 5].map(at => parseInt(value.slice(at, at + 2), 16) / 255)
  else {
    const [h, s, l] = value.split(' ').map(parseFloat)
    rgb = [0, 8, 4].map(n => {
      const k = (n + h / 30) % 12
      return l / 100 - (s / 100) * Math.min(l / 100, 1 - l / 100) * Math.max(-1, Math.min(k - 3, 9 - k, 1))
    })
  }
  const [r, g, b] = rgb.map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

const DARK = css.slice(css.indexOf(":root[data-theme='dark'] {"), css.indexOf('\n}', css.indexOf(":root[data-theme='dark'] {")))

const find = (name: string, block: string) => block.match(new RegExp(`(?:^|;)\\s*--${name}:\\s*([^;]+);`, 'm'))?.[1]

/** The light value. `var(--red-text, #d8000b)` is what the dark theme sets, and then the light value. */
function token(name: string): string {
  const value = find(name, css)
  assert.ok(value, `--${name} is missing in index.css`)
  return value.match(/^var\(--[\w-]+, (#\w{6})\)$/)?.[1] ?? value
}

function dark(name: string): string {
  const value = find(name, DARK)
  assert.ok(value, `--${name} is missing in the dark theme`)
  return value
}

function contrast(a: string, b: string): number {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (light + 0.05) / (dark + 0.05)
}

const WHITE = '#ffffff'
const brand = (shade: number) => token(`color-brand-${shade}`)
const success = (shade: number) => token(`color-success-${shade}`)

test('text and its ground differ enough to read (WCAG AA, 4.5 to 1)', () => {
  const pairs: [string, string, string][] = [
    ['link on white', brand(500), WHITE],
    ['link on the page', brand(500), token('canvas')],
    ['link on a hovered row', brand(500), brand(50)],
    ['brand-600 on a selected chip', brand(600), brand(100)],
    ['brand-700 on a selected chip', brand(700), brand(100)],
    ['white on brand-500', WHITE, brand(500)],
    ['white on brand-600', WHITE, brand(600)],
    ['white on a main button', WHITE, token('primary')],
    ['white on a hovered main button', WHITE, token('primary-hover')],
    ['ink on the page', token('foreground'), token('canvas')],
    ['quiet text on the page', token('muted-foreground'), token('canvas')],
    ['quiet text on a line of squared paper', token('muted-foreground'), token('paper-line')],
    ['success-500 as text', token('text-color-success-500'), WHITE],
    ['success-600 on white', success(600), WHITE],
    ['success-700 on a success chip', success(700), success(100)],
    ['white on success-600', WHITE, success(600)],
  ]
  for (const [name, text, ground] of pairs) {
    const ratio = contrast(text, ground)
    assert.ok(ratio >= 4.5, `${name}: ${ratio.toFixed(2)} to 1`)
  }
})

const HUES = ['brand', 'success', 'green', 'teal', 'cyan', 'sky', 'blue', 'indigo', 'violet', 'purple', 'red', 'orange', 'amber', 'yellow']

test('the dark theme can be read too (4.5 to 1)', () => {
  const card = dark('background')
  const pairs: [string, string, string][] = [
    ['words on a main button', dark('primary-foreground'), dark('primary')],
    ['words on a hovered main button', dark('primary-foreground'), dark('primary-hover')],
    ['quiet text on a card', dark('muted-foreground'), card],
    ['quiet text on the page', dark('muted-foreground'), dark('canvas')],
    ['quiet text on a line of squared paper', dark('text-3'), dark('paper-line')],
  ]
  for (const shade of [1, 2, 3, 4]) {
    for (const [where, ground] of [['a card', card], ['the page', dark('canvas')], ['a hovered row', dark('color-gray-100')]]) pairs.push([`text-${shade} on ${where}`, dark(`text-${shade}`), ground])
  }
  for (const hue of HUES) {
    for (const [where, ground] of [['a card', card], ['its own 50', dark(`color-${hue}-50`)], ['its own 100', dark(`color-${hue}-100`)]]) {
      pairs.push([`${hue} text on ${where}`, dark(`${hue}-text`), ground], [`strong ${hue} text on ${where}`, dark(`${hue}-text-strong`), ground])
    }
  }
  for (const [name, text, ground] of pairs) {
    const ratio = contrast(text, ground)
    assert.ok(ratio >= 4.5, `${name}: ${ratio.toFixed(2)} to 1`)
  }
  for (const edge of ['edge-control', 'brand-edge']) assert.ok(contrast(dark(edge), card) >= 3, edge)
})

test('every colour in use has a dark side', () => {
  const src = new URL('..', import.meta.url)
  const missing = new Set<string>()
  for (const file of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
    if (!/\.tsx?$/.test(file) || file.endsWith('.test.ts')) continue
    for (const [name, role, hue, shade] of readFileSync(new URL(file, src), 'utf8').matchAll(/\b(text|bg|border|ring|from|to|via)-([a-z]+)-(\d{2,3})\b/g)) {
      if (role === 'text' ? +shade >= 500 && !find(`text-color-${hue}-${shade}`, css) : +shade <= 300 && !find(`color-${hue}-${shade}`, DARK)) missing.add(name)
    }
  }
  assert.deepEqual([...missing], [])
})

test('the focus ring shows on white and on the page (3 to 1)', () => {
  assert.equal(token('color-ring'), 'var(--color-brand-500)')
  for (const ground of [WHITE, token('canvas'), dark('background'), dark('canvas')]) assert.ok(contrast(brand(500), ground) >= 3)
})

test('animations use the brand colour of the stylesheet', () => {
  assert.equal(ANIMATION_COLORS.primary, brand(500))
})

test('every brand and success shade in use exists', () => {
  const src = new URL('..', import.meta.url)
  const used = new Set<string>()
  for (const file of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
    if (!/\.(tsx?|css)$/.test(file)) continue
    for (const [shade] of readFileSync(new URL(file, src), 'utf8').matchAll(/\b(?:brand|success)-\d{2,3}\b/g)) used.add(shade)
  }
  for (const shade of used) token(`color-${shade}`)
})
