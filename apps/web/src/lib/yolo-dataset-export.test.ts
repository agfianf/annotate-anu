import assert from 'node:assert/strict'
import { test } from 'node:test'
import JSZip from 'jszip'
import type { Annotation, ImageData, Label } from '../types/annotations'
import { buildYOLODatasetZip } from './yolo-dataset-export.ts'
import { withUniqueNames } from './yolo-export.ts'

const image = (id: string, name: string) => ({ id, name, width: 100, height: 100, blob: new Blob() }) as ImageData
const box = (id: string, imageId: string, x: number) => ({ id, imageId, labelId: 'car', type: 'rectangle', x, y: 0, width: 10, height: 10 }) as Annotation
const labels = [{ id: 'car', name: 'car', color: '#000', createdAt: 0 }] as Label[]
const options = { task: 'detect', ratios: { train: 1, val: 0, test: 0 }, seed: 1, datasetName: 'set', includeEmptyImages: false } as const

test('images that share a name are told apart, whatever their extension', () => {
  const names = withUniqueNames(['a.jpg', 'a.jpg', 'a.png', 'a_2.jpg', 'b', 'x.y.jpg'].map((name, i) => image(`${i}`, name))).map(({ name }) => name)
  assert.deepEqual(names, ['a.jpg', 'a_2.jpg', 'a_3.png', 'a_2_2.jpg', 'b', 'x.y.jpg'])
})

test('the dataset holds the file of every image, read where it is kept', async () => {
  const images = [image('1', 'a.jpg'), image('2', 'a.jpg'), image('3', 'empty.jpg')]
  const progress: number[] = []
  const { blob, summary } = await buildYOLODatasetZip(
    images, [box('p', '1', 0), box('q', '2', 50)], labels, options,
    async ({ id }) => new Blob([`file ${id}`]), { signal: new AbortController().signal, onProgress: done => progress.push(done) },
  )
  const zip = await JSZip.loadAsync(await blob.arrayBuffer())
  assert.equal(await zip.file('images/train/a.jpg')!.async('string'), 'file 1')
  assert.equal(await zip.file('images/train/a_2.jpg')!.async('string'), 'file 2')
  assert.match(await zip.file('labels/train/a.txt')!.async('string'), /^0 0\.05/)
  assert.match(await zip.file('labels/train/a_2.txt')!.async('string'), /^0 0\.55/)
  assert.equal(zip.file('images/train/empty.jpg'), null)
  assert.equal(summary.totalImages, 2)
  assert.deepEqual(progress, [1, 2])
})

test('an image that cannot be read fails the export instead of leaving a hole in it', async () => {
  await assert.rejects(buildYOLODatasetZip([image('1', 'a.jpg')], [box('p', '1', 0)], labels, options, async () => { throw new Error('gone') }, { signal: new AbortController().signal }), /gone/)
})
