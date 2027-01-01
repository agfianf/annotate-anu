import assert from 'node:assert/strict'
import { test } from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import { annotationBoardQuery, imageBoardQuery, imageValuesQuery, objectBoardQuery, refreshBoards } from './board-queries'

const ofReview = { review: ['unreviewed' as const] }

function stale(filter?: 'review') {
  const client = new QueryClient()
  const queries = {
    images: imageBoardQuery('1', {}, false),
    annotations: annotationBoardQuery('1', {}),
    objects: objectBoardQuery('1', {}, false),
    'images by review': imageBoardQuery('1', ofReview, false),
    'annotations by review': annotationBoardQuery('1', ofReview),
    'objects by review': objectBoardQuery('1', ofReview, true),
    values: imageValuesQuery('1', ['a']),
    'another project': annotationBoardQuery('12', ofReview),
  }
  for (const { queryKey } of Object.values(queries)) client.setQueryData(queryKey as readonly unknown[], {})
  refreshBoards(client, '1', filter)
  return Object.entries(queries).filter(([, { queryKey }]) => client.getQueryState(queryKey as readonly unknown[])?.isInvalidated).map(([name]) => name)
}

test('a change refreshes every board of its project', () => {
  assert.deepEqual(stale(), ['images', 'annotations', 'objects', 'images by review', 'annotations by review', 'objects by review', 'values'])
})

test('a verdict refreshes the boards that are filtered by verdicts', () => {
  assert.deepEqual(stale('review'), ['images by review', 'annotations by review', 'objects by review'])
})

test('the board of the images asks again while channels are to be read, and gives up without a worker', () => {
  const interval = imageBoardQuery('1', {}, false).refetchInterval as unknown as (query: { state: { data?: { channels_waiting: number }; dataUpdateCount: number } }) => number | false
  const after = (channels_waiting: number, dataUpdateCount: number) => interval({ state: { data: { channels_waiting }, dataUpdateCount } })
  assert.deepEqual([after(3, 1), after(0, 1), after(3, 39), after(3, 40), interval({ state: { dataUpdateCount: 0 } })], [3000, false, 3000, false, false])
})
