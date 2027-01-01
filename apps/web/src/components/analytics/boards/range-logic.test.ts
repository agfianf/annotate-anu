import assert from 'node:assert/strict'
import { test } from 'node:test'
import { barsFilter } from './board-logic'
import { COUNT, countTicks, fieldText, fileMeasure, handlePlaces, movedFilter, PERCENT, PIXELS, readNumber, SCORE, typedFilter, valueTicks, withUnit, written } from './range-logic'

const MEGABYTES = fileMeasure(20 * 1024 ** 2)
const even = (end: number, count: number) => Array.from({ length: count + 1 }, (_, place) => (end * place) / count)
const texts = (ticks: { text: string }[]) => ticks.map(({ text }) => text)

/** Whole pixels, as the API describes them. */
const width = { edges: [0, 100, 200, 300, 400], highs: [99, 199, 299, 399] }

test('a chart has two or three round counts at its side', () => {
  for (const [most, ticks] of [[0, []], [1, [1]], [2, [1, 2]], [3, [1, 2, 3]], [4, [2, 4]], [9, [4, 8]], [18, [5, 10, 15]], [99, [40, 80]], [369, [100, 200, 300]], [8200, [4000, 8000]]] as const) {
    assert.deepEqual(countTicks(most), ticks, String(most))
  }
  for (let most = 2; most < 3000; most++) {
    const ticks = countTicks(most)
    assert.ok(ticks.length >= 2 && ticks.length <= 3 && ticks.at(-1)! <= most && ticks.every(Number.isInteger), `${most}: ${ticks}`)
  }
})

test('the values below a chart are round, and the first one has the unit', () => {
  assert.deepEqual(texts(valueTicks(even(4000, 24), PIXELS)), ['0 px', '1,000', '2,000', '3,000', '4,000'])
  assert.deepEqual(texts(valueTicks(even(1920, 24), PIXELS)), ['0 px', '500', '1,000', '1,500'])
  assert.deepEqual(texts(valueTicks(even(1, 40), SCORE)), ['0', '0.25', '0.5', '0.75', '1'])
  assert.deepEqual(texts(valueTicks(even(1, 25), PERCENT)), ['0%', '25', '50', '75', '100'])
  assert.deepEqual(texts(valueTicks(even(20 * 1024 ** 2, 20), MEGABYTES, { isOpen: true })), ['0 MB', '5', '10', '15', '20+'])
  assert.deepEqual(texts(valueTicks(even(0.5, 25), SCORE, { only: [0.1, 0.2, 0.3, 0.4], words: ['gray', 'vivid'] })), ['gray', '0.1', '0.2', '0.3', 'vivid'])
})

test('no scale of whole pixels is left without values, and none are between two pixels', () => {
  for (let end = 24; end < 20_000; end += 24) {
    const ticks = valueTicks(even(end, 24), PIXELS)
    assert.ok(ticks.length >= 3 && ticks.length <= 5, `${end}: ${texts(ticks)}`)
    assert.ok(texts(ticks).every((text) => /^[\d,]+( px)?$/.test(text)), `${end}: ${texts(ticks)}`)
  }
})

test('on a scale that is not even a value that would touch another is left out, the least important one first', () => {
  const sizes = Array.from({ length: 37 }, (_, place) => 4 * 2 ** (place / 4))
  const ticks = valueTicks(sizes, PIXELS, { only: [32, 96, 4, 400, 1000, 30] })
  assert.deepEqual(texts(ticks), ['4 px', '32', '96', '400', '1,000'])
  assert.deepEqual(ticks.map(({ at }) => at), [...ticks.map(({ at }) => at)].sort((one, other) => one - other))
})

test('a bar for a single number has it below its middle', () => {
  const objects = Array.from({ length: 32 }, (_, place) => place)
  const [none, ten, , most] = valueTicks(objects, COUNT, { only: [0, 10, 20, 30], isOpen: true })
  assert.deepEqual([none.at, ten.at], [0.5 / 31, 10.5 / 31])
  assert.equal(most.text, '30+')
})

test('the handles stand at the ends of the chosen bars, and within a bar for a typed number', () => {
  assert.deepEqual(handlePlaces('width', width, {}), [0, 1])
  for (let first = 0; first < 4; first++) {
    for (let last = first; last < 4; last++) assert.deepEqual(handlePlaces('width', width, barsFilter('width', width, first, last)), [first / 4, (last + 1) / 4])
  }
  assert.deepEqual(handlePlaces('width', width, { width_min: 150, width_max: 320 }), [0.375, 0.8])
  // A bar for one number ends after it
  assert.deepEqual(handlePlaces('object_count', { edges: [0, 1, 2, 3], highs: [0, 1, 2] }, { object_count_min: 1, object_count_max: 1 }), [1 / 3, 2 / 3])
})

test('a handle that is moved leaves the number of the other one as it was typed', () => {
  const typed = { width_min: 150, width_max: 320 }
  assert.deepEqual(movedFilter('width', width, [1, 3], [1, 2], typed), { width_min: 150, width_max: 299 })
  assert.deepEqual(movedFilter('width', width, [1, 3], [2, 3], typed), { width_min: 200, width_max: 320 })
  assert.deepEqual(movedFilter('width', width, [1, 2], [2, 3], typed), { width_min: 200, width_max: undefined })
})

test('numbers are read as people write them', () => {
  for (const [text, number] of [['1200', 1200], ['1,200', 1200], ['12,345,678', 12345678], ['0.5', 0.5], ['0,5', 0.5], ['1,25', 1.25], [' 1 200 ', 1200], ['4:2', 2], ['-0.3', -0.3], ['', null], ['wide', null], ['4:0', null]] as const) assert.equal(readNumber(text), number, text)
})

test('a point or a comma is between thousands only where it can be', () => {
  // Pixels have no decimals, so "1.200" is what an Indonesian or German browser writes on the axis
  for (const [text, number] of [['1.200', 1200], ['1.234.567,5', 1234567.5], ['1,234,567.5', 1234567.5], ['0,125', 0.125], ['0.125', 0.125], ["1'200", 1200]] as const) assert.equal(readNumber(text, 0, '.'), number, text)
  // Megabytes have two
  for (const [text, thousands, number] of [['1.200', '.', 1200], ['1.200', ',', 1.2], ['1,200', ',', 1200], ['1,200', '.', 1.2], ['1,25', ',', 1.25]] as const) assert.equal(readNumber(text, 2, thousands), number, `${text} where ${thousands} is between thousands`)
  // A ratio has three, and its field writes them with a point everywhere
  for (const thousands of [',', '.']) for (const text of ['1.333', '1,333']) assert.equal(readNumber(text, 3, thousands), 1.333, text)
  assert.deepEqual(typedFilter('width', ['1.200', ''], {}, PIXELS), { filter: { width_min: 1200, width_max: undefined } })
  assert.deepEqual(typedFilter('aspect_ratio', ['1,333', ''], {}, SCORE), { filter: { aspect_ratio_min: 1.333, aspect_ratio_max: undefined } })
})

test('typed numbers go into the filter as they are, and an empty field is open', () => {
  assert.deepEqual(typedFilter('width', ['150', '1,000'], {}, PIXELS), { filter: { width_min: 150, width_max: 1000 } })
  assert.deepEqual(typedFilter('width', ['', '320'], { width_min: 150 }, PIXELS), { filter: { width_min: undefined, width_max: 320 } })
  assert.deepEqual(typedFilter('file_size', ['1.5', ''], {}, MEGABYTES), { filter: { file_size_min: 1.5 * 1024 ** 2, file_size_max: undefined } })
  assert.deepEqual(typedFilter('polygon_fill', ['40', '60'], {}, PERCENT), { filter: { polygon_fill_min: 0.4, polygon_fill_max: 0.6 } })
  assert.ok('problem' in typedFilter('width', ['300', '200'], {}, PIXELS))
  assert.ok('problem' in typedFilter('width', ['wide', ''], {}, PIXELS))
})

test('a field nobody changed keeps its number, although it shows a rounded one', () => {
  const now = { brightness_min: 0.1, brightness_max: 0.14999999999999997 }
  const shown = [fieldText(now.brightness_min, SCORE), fieldText(now.brightness_max, SCORE)] as const
  assert.deepEqual(shown, ['0.1', '0.15'])
  assert.deepEqual(typedFilter('brightness', shown, now, SCORE), { filter: now })
  assert.deepEqual(typedFilter('brightness', ['0.05', shown[1]], now, SCORE), { filter: { ...now, brightness_min: 0.05 } })
})

test('what a chart says has its unit', () => {
  assert.deepEqual([withUnit(1234.4, PIXELS), withUnit(0.4, PERCENT), withUnit(2 * 1024 ** 2 - 1, MEGABYTES), written(0.14999999, SCORE)], ['1,234 px', '40%', '2 MB', '0.15'])
})
