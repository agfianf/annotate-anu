import assert from 'node:assert/strict'
import { test } from 'node:test'
import { barMarks, byObjects, cutOf, drawnBox, imageSizes, joinBars, labelFinding, lookCaption, namedPairs, perImageFinding, placeFinding, problemFinding, rangeWords, sizeFinding, sourceFinding, tagFinding, type LabelFigure, type PerImage } from './overview-figures.ts'
import type { LookSample, LookShape } from './overview-client.ts'

const shape = (box: LookShape['box'], label_name: string | null = 'Car'): LookShape => ({ box, label_id: label_name && 'car', label_name, color: '#06b6d4' })
const sample = (given: Partial<LookSample>): LookSample => ({ image_id: 'a', shared_image_id: 'b', width: 1000, height: 500, job: { id: 15, number: 2, task_id: 3, task_name: 'Night drive' }, shapes: [], value: null, detail: null, ...given })
const label = (name: string, objects: number): LabelFigure => ({ id: name, name, color: '#06b6d4', objects, size: null })

test('says what is wrong with a sample', () => {
  const car = [shape([0, 0, 0.006, 0.01])]
  assert.equal(lookCaption('twice', sample({ shapes: [...car, ...car], value: 0.94 })), 'Car twice, 94% the same')
  assert.equal(lookCaption('twice', sample({ shapes: [...car, ...car], value: 0.999 })), 'Car twice, 99% the same')
  assert.equal(lookCaption('twice', sample({ shapes: [shape([0, 0, 1, 1], null)], value: 1 })), 'The same shape twice, 100% the same')
  assert.equal(lookCaption('large', sample({ shapes: car, value: 52.3 })), 'Car, 52 times the usual')
  assert.equal(lookCaption('large', sample({ shapes: car, value: 6.44 })), 'Car, 6.4 times the usual')
  assert.equal(lookCaption('speck', sample({ shapes: car, value: 0.004 })), 'Car, 6 × 5 px')
  assert.equal(lookCaption('speck', sample({ shapes: car, value: 0.004, width: null })), 'Car, less than 1% of the usual')
  assert.equal(lookCaption('speck', sample({ shapes: car, value: 0.08, width: null })), 'Car, 8% of the usual')
  assert.equal(lookCaption('unsure', sample({ shapes: car, value: 0.12 })), 'Car, 12% sure')
  assert.equal(lookCaption('unsure', sample({ shapes: [shape([0, 0, 1, 1], null)], value: 0.001 })), 'No label, 1% sure')
  assert.equal(lookCaption('bad_image', sample({ detail: 'duplicate' })), 'Same as another one')
  assert.equal(lookCaption('empty', sample({})), null)
})

const near = (one: number, other: number) => assert.ok(Math.abs(one - other) < 1e-9, `${one} is not ${other}`)

test('cuts a shape out with room around it, in the shape of the tile', () => {
  // On an image twice as wide as high, this is 0.2 by 0.2 of its height
  const cut = cutOf([shape([0.45, 0.4, 0.1, 0.2])], 2, 1)
  near(cut.width * 2, cut.height)
  near(cut.height, 0.32)
  near(cut.left + cut.width / 2, 0.5)
  near(cut.top + cut.height / 2, 0.5)
})

test('a cut stays within the image as long as it can', () => {
  const corner = cutOf([shape([0.9, 0.9, 0.1, 0.1])], 1, 1)
  near(corner.left + corner.width, 1)
  near(corner.top + corner.height, 1)
  // Almost as high as the image: with room around it, it would leave the image, so there is less room
  const tall = cutOf([shape([0.4, 0.05, 0.1, 0.9])], 2, 1)
  assert.deepEqual([tall.top, tall.height], [0, 1])
  // As wide as the image: all of it is there, with nothing above and below
  const wide = cutOf([shape([0, 0.2, 1, 0.5])], 2, 1)
  assert.deepEqual([wide.left, wide.width, wide.top, wide.height], [0, 1, -0.5, 2])
})

test('a speck is cut out with much around it, and still drawn as a box', () => {
  const cut = cutOf([shape([0.5, 0.5, 0.001, 0.001])], 1.5, 1)
  near(cut.width, 0.1)
  const box = drawnBox([0.5, 0.5, 0.001, 0.001], cut)
  assert.ok(box.width > cut.width * 0.06)
  near(box.x + box.width / 2, 0.5005)
  assert.deepEqual(drawnBox([0.1, 0.2, 0.5, 0.5], cut), { x: 0.1, y: 0.2, width: 0.5, height: 0.5 })
})

test('an image without shapes shows its middle', () => {
  const wide = cutOf([], 2, 1)
  assert.deepEqual(wide, { left: 0.25, top: 0, width: 0.5, height: 1 })
  const tall = cutOf([], 0.5, 1)
  assert.deepEqual(tall, { left: 0, top: 0.25, width: 1, height: 0.5 })
})

test('compares the most and the least frequent label', () => {
  const say = (...counts: number[]) => labelFinding(byObjects(counts.map((count, place) => label('ABCD'[place], count))))
  assert.equal(say(220, 11240, 900), 'B has 51 times as many objects as A')
  assert.equal(say(100, 240), 'B has 2.4 times as many objects as A')
  assert.equal(say(100, 105), 'All labels have about as many objects')
  assert.equal(say(7), 'All objects are A')
  assert.equal(say(7, 0, 9), 'B has no object yet')
  assert.equal(say(7, 0, 0), 'Only A has objects so far')
  assert.equal(say(7, 0, 0, 3), '2 labels have no object yet')
})

const perImage = (...images: number[]): PerImage[] => images.map((count, place) => ({ from: place === 0 ? 0 : place * 5 - 4, to: place === 0 ? 0 : place === images.length - 1 ? null : place * 5, images: count }))

test('names the fewest bars with more than half of the images', () => {
  assert.equal(perImageFinding(perImage(5, 20, 40, 30, 5)), 'Most images have 6 to 15 objects')
  assert.equal(perImageFinding(perImage(0, 60, 40, 0, 0)), 'Most images have 1 to 5 objects')
  assert.equal(perImageFinding(perImage(0, 0, 0, 0, 9)), 'All images have 16 or more objects')
  assert.equal(perImageFinding(perImage(9, 1, 0, 0, 0)), 'Most images have no objects')
  assert.equal(perImageFinding([{ from: 1, to: 1, images: 4 }]), 'All images have 1 object')
  assert.equal(perImageFinding([]), 'No image has an object yet')
  assert.equal(rangeWords({ from: 1000, to: null }), `${(1000).toLocaleString()} or more`)
})

test('leaves out the names of bars that would touch', () => {
  assert.deepEqual(barMarks(['1', '2'], 30), [{ at: 0.25, text: '1' }, { at: 0.75, text: '2' }])
  assert.deepEqual(barMarks(['11–15', '16–20', '21–25', '26–30'], 14).map(({ text }) => text), ['16–20', '26–30'])
})

test('says where most objects came from', () => {
  assert.equal(sourceFinding({ people: 12910, model: 5510, imported: 0 }), 'Seven of ten objects were drawn by people')
  assert.equal(sourceFinding({ people: 0, model: 5, imported: 0 }), 'All objects were drawn by a model')
  assert.equal(sourceFinding({ people: 1, model: 5, imported: 994 }), 'Nearly all objects were imported')
  assert.equal(sourceFinding({ people: 0, model: 0, imported: 0 }), 'Nothing is annotated yet')
})

test('names the labels of a pair, and leaves out those of labels that are gone', () => {
  const labels = [label('Car', 9), label('Bus', 3)]
  assert.deepEqual(namedPairs({ labels, pairs: [{ labels: ['Car', 'gone'], images: 9 }, { labels: ['Bus', 'Car'], images: 2 }] }), [{ id: 'Bus,Car', labels: ['Bus', 'Car'], name: 'Bus and Car', images: 2 }])
})

/** A grid of 8 by 8 with this in the cells for which it holds. */
const heat = (isIn: (x: number, y: number) => boolean) => ({ columns: 8, rows: 8, objects: 1, cells: Array.from({ length: 64 }, (_, cell) => (isIn(cell % 8, Math.floor(cell / 8)) ? 10 : 0)) })

test('says where the objects are', () => {
  assert.equal(placeFinding(heat(() => true)), 'Objects are spread over the whole image')
  assert.equal(placeFinding(heat((x, y) => x >= 3 && x < 5 && y >= 3 && y < 5)), 'Most objects are in the middle')
  assert.equal(placeFinding(heat((x, y) => x < 2 && y < 2)), 'Most objects are at the top left')
  assert.equal(placeFinding(heat((x, y) => x < 2 && y >= 3 && y < 5)), 'Most objects are on the left')
  assert.equal(placeFinding(heat((x, y) => x >= 3 && x < 5 && y >= 6)), 'Most objects are at the bottom')
  assert.equal(placeFinding(heat((x) => x >= 6)), 'Most objects are on the right')
  assert.equal(placeFinding(heat((_, y) => y === 3 || y === 4)), 'Most objects are in the middle, from left to right')
  assert.equal(placeFinding(heat(() => false)), 'Nothing is annotated yet')
})

test('joins bars without losing one, and keeps what the filter takes', () => {
  assert.deepEqual(joinBars({ edges: [0, 1, 2, 3, 4, 5], highs: [0.9, 1.9, 2.9, 3.9, 4.9], counts: [1, 2, 3, 4, 5] }, 2), { edges: [0, 2, 4, 5], highs: [1.9, 3.9, 4.9], counts: [3, 7, 5] })
})

test('names the problems of the images', () => {
  assert.equal(problemFinding([]), 'No image is too dark, too bright, blurred or the same as another')
  assert.equal(problemFinding([{ id: 'blur', images: 1 }, { id: 'low_contrast', images: 7 }]), 'One image is blurred')
  assert.equal(problemFinding([{ id: 'blur', images: 4 }, { id: 'low_brightness', images: 6 }]), 'Some images are too dark or blurred')
})

test('speaks of tags and sizes', () => {
  assert.equal(tagFinding([{ name: 'day', images: 1240 }], 2000), '62% of the images have the tag day')
  assert.equal(tagFinding([{ name: 'day', images: 1999 }], 2000), '99% of the images have the tag day')
  assert.equal(tagFinding([{ name: 'day', images: 5 }], 5), 'Every image has the tag day')
  const { sizes, others } = imageSizes({ points: [[1280, 720, 160], [1920, 1080, 1810], [640, 480, 5]], total: 2000 }, 2)
  assert.deepEqual([sizes.map(({ width }) => width), others], [[1920, 1280], 30])
  const wide = '1920 × 1080'
  assert.equal(sizeFinding(sizes, 2000), `91% of the images are ${wide}`)
  assert.equal(sizeFinding(sizes, 1850), `Nearly all images are ${wide}`)
  assert.equal(sizeFinding(sizes, 1810), `All images are ${wide}`)
})
