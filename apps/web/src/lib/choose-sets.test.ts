import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chosenOf, emptyingOf, headOf, manageable, moveOf, stayedWords } from './choose-sets.ts'

const set = (id: string, can_manage = true) => ({ id, can_manage })
const ids = (...all: string[]) => new Set(all)

test('only what somebody may manage can be chosen, and only as long as it is there', () => {
  const sets = [set('a'), set('b', false), set('c')]
  assert.deepEqual(manageable(sets), [set('a'), set('c')])
  assert.deepEqual(chosenOf(sets, ids('a', 'b', 'deleted')), [set('a')])
  assert.deepEqual(chosenOf([set('a', false)], ids('a')), [], 'a maintainer who is none any more')
})

test('the checkbox of a part stands for those in it that somebody may choose', () => {
  const part = [set('a'), set('b', false), set('c')]
  assert.deepEqual(headOf(part, ids()), { isOff: false, isAll: false, isSome: false })
  assert.deepEqual(headOf(part, ids('a')), { isOff: false, isAll: false, isSome: true })
  assert.deepEqual(headOf(part, ids('a', 'c')), { isOff: false, isAll: true, isSome: false })
  assert.deepEqual(headOf(part, ids('other part')), { isOff: false, isAll: false, isSome: false })
  assert.deepEqual(headOf([set('b', false)], ids('b')), { isOff: true, isAll: false, isSome: false })
  assert.deepEqual(headOf([], ids()), { isOff: true, isAll: false, isSome: false })
})

test('the whole archive is all of it, or all that is theirs, or nothing', () => {
  assert.deepEqual(emptyingOf([set('a'), set('b')]), { sets: [set('a'), set('b')], words: 'Delete whole archive' })
  assert.deepEqual(emptyingOf([set('a'), set('b', false)]), { sets: [set('a')], words: 'Delete all of yours' })
  assert.equal(emptyingOf([set('b', false)]), null)
  assert.equal(emptyingOf([]), null)
})

test('the bar archives the open ones, and brings back when all are in the archive', () => {
  const open = { archived_at: null }, archived = { archived_at: '2027-01-01T00:00:00Z' }
  assert.deepEqual(moveOf([open, archived]), { sets: [open], isArchiving: true })
  assert.deepEqual(moveOf([archived, archived]), { sets: [archived, archived], isArchiving: false })
})

test('what was not archived is told with its number', () => {
  assert.equal(stayedWords(1, 1, true), 'The set is not archived.')
  assert.equal(stayedWords(1, 12, true), '1 of the 12 sets is not archived.')
  assert.equal(stayedWords(1200, 1201, false), '1,200 of the 1,201 sets are still in the archive.')
  assert.equal(stayedWords(3, 3, true), 'None of the 3 sets is archived.')
  assert.equal(stayedWords(3, 3, false), 'All 3 sets are still in the archive.')
})
