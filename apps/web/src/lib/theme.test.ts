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

function token(name: string): string {
  const value = css.match(new RegExp(`^\\s*--${name}:\\s*([^;]+);`, 'm'))?.[1]
  assert.ok(value, `--${name} is missing in index.css`)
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

test('the focus ring shows on white and on the page (3 to 1)', () => {
  assert.equal(token('color-ring'), 'var(--color-brand-500)')
  for (const ground of [WHITE, token('canvas')]) assert.ok(contrast(brand(500), ground) >= 3)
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
