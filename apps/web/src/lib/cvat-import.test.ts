import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { contentText, notesOf, outcomeText, projectStateText } from './cvat-import.ts'
import type { ImportReport, ImportedProject } from './cvat-import-client.ts'

const report = (more: Partial<ImportReport> = {}): ImportReport => ({ counts: {}, download: null, missing: { count: 0, files: [] }, left_out: [], other_sizes: 0, unknown_people: [], ...more })
const project = (more: Partial<ImportedProject>): ImportedProject => ({ cvat_id: 1, name: 'a', state: 'waiting', step: null, done: 0, total: 0, message: null, report: null, project_id: null, ...more })

describe('contentText', () => {
  test('names what there is', () => {
    assert.equal(contentText(report({ counts: { tasks: 1, images: 1864, boxes: 6074, polygons: 1 } })), '1 task · 1,864 images · 6,074 boxes · 1 polygon')
    assert.equal(contentText(report({ counts: { tasks: 2, images: 1, boxes: 1 } })), '2 tasks · 1 image · 1 box')
  })
})

describe('notesOf', () => {
  test('says nothing about a project without anything special', () => {
    assert.deepEqual(notesOf({ report: report(), state: 'checked' }, true), [])
  })

  test('puts what matters first', () => {
    const notes = notesOf(
      { state: 'checked', report: report({
        counts: { turned_images: 34 },
        download: { files: 369, bytes: 1_400_000_000 },
        missing: { count: 1, files: ['a.jpg'] },
        left_out: [
          { kind: 'polyline', reason: 'no place for a polyline', count: 10 },
          { kind: 'rectangle', reason: 'no area inside the image', count: 1 },
        ],
        unknown_people: ['ann', 'bob'],
      }) },
      true
    )
    assert.deepEqual(notes.map(({ text }) => text), [
      'CVAT has lost 1 picture of the few that were tried, so there may be more',
      '2 people without an account here, so their jobs have nobody',
      '10 polylines stay behind',
      '1 box without an area inside the image stays behind',
      '369 pictures to download, about 1.3 GB',
      '34 photos turned upright, with the labels',
    ])
    assert.equal(notes.filter(({ isWarning }) => isWarning).length, 4)
  })
})

test('a project that failed tells only what was lost', () => {
  const lost = report({ missing: { count: 2, files: ['a.jpg', 'b.jpg'] }, unknown_people: ['ann'] })
  assert.deepEqual(notesOf({ report: lost, state: 'failed' }, false), [{ text: 'CVAT has lost 2 pictures', isWarning: true, names: ['a.jpg', 'b.jpg'], count: 2 }])
})

test('projectStateText tells the step', () => {
  assert.equal(projectStateText(project({ state: 'working', step: 'pictures', done: 1200, total: 14651 }), false), 'Downloading 1,200 of 14,651')
  assert.equal(projectStateText(project({ state: 'working', step: 'storing' }), true), 'Reading the labels')
  assert.equal(projectStateText(project({ state: 'here' }), false), 'Here already')
})

test('outcomeText counts what came of the projects', () => {
  assert.equal(outcomeText({ project_count: 5, states: { imported: 3, failed: 1, waiting: 1 } }), '5 projects: 3 imported, 1 failed')
  assert.equal(outcomeText({ project_count: 1, states: { waiting: 1 } }), '1 project')
})
