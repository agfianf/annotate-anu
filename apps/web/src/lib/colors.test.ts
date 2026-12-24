import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { DEFAULT_TAG_COLOR, PRESET_COLORS, softColors } from './colors.ts'

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

const contrast = (one: string, other: string) => {
  const [dark, light] = [luminance(one), luminance(other)].sort((a, b) => a - b)
  return (light + 0.05) / (dark + 0.05)
}

const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8')

/** What the browser makes of `color-mix(in srgb, <colour> var(--share), var(--other))` with the values of one theme. */
function mixed(value: string, theme: 'light' | 'dark'): string {
  const block = css.slice(css.indexOf(theme === 'light' ? '\n:root {' : "\n:root[data-theme='dark'] {"))
  const token = (name: string) => block.match(new RegExp(`\\s${name}:\\s*([^;]+);`))![1]
  const [, color, share, other] = value.match(/^color-mix\(in srgb, (#\w{6}) var\((--[\w-]+)\), var\((--[\w-]+)\)\)$/)!
  const part = parseFloat(token(share)) / 100
  const at = (hex: string, i: number) => parseInt(hex.slice(i, i + 2), 16)
  return `#${[1, 3, 5].map(i => Math.round(at(color, i) * part + at(token(other), i) * (1 - part)).toString(16).padStart(2, '0')).join('')}`
}

test('the text of a soft chip is easy to read on every preset, in both themes', () => {
  for (const color of PRESET_COLORS) {
    for (const theme of ['light', 'dark'] as const) {
      const { ground, text } = softColors(color)
      const ratio = contrast(mixed(ground, theme), mixed(text, theme))
      assert.ok(ratio >= 5, `${color}, ${theme}: ${ratio}`)
      if (theme === 'light') assert.ok(ratio >= 7, `${color}: ${ratio}`)
    }
  }
})

test('something that is no colour becomes a grey chip', () => {
  assert.deepEqual(softColors(''), softColors(DEFAULT_TAG_COLOR))
  assert.deepEqual(softColors('red'), softColors(DEFAULT_TAG_COLOR))
})
