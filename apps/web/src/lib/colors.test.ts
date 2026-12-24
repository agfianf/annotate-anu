import assert from 'node:assert/strict'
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

test('the text of a soft chip is easy to read on every preset', () => {
  for (const color of PRESET_COLORS) {
    const { ground, text } = softColors(color)
    assert.ok(contrast(ground, text) >= 7, `${color}: ${contrast(ground, text)}`)
  }
})

test('something that is no colour becomes a grey chip', () => {
  assert.deepEqual(softColors(''), softColors(DEFAULT_TAG_COLOR))
  assert.deepEqual(softColors('red'), softColors(DEFAULT_TAG_COLOR))
})
