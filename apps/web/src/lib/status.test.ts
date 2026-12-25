import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startsWhenOpened } from './status.ts'

test('opening a job begins the work, and returned work only for who has to do it', () => {
  const starts = (status: string, assignee_id: string | null, userId?: string) => startsWhenOpened({ status, assignee_id }, userId)
  assert.deepEqual([starts('pending', null, 'me'), starts('assigned', 'you', 'me')], [true, true])
  assert.deepEqual([starts('rejected', 'me', 'me'), starts('rejected', 'you', 'me'), starts('rejected', null, 'me'), starts('rejected', null)], [true, false, false, false])
  assert.ok(!['in_progress', 'completed', 'review', 'approved'].some((status) => starts(status, 'me', 'me')))
})
