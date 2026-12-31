import assert from 'node:assert/strict'
import { test } from 'node:test'
import { axisSteps, dateOf, fitSquares, moveSquare, qualityFinding, weekFinding, type DayCount } from './home-figures.ts'

/** Fourteen days with these sums in the first and the second seven. */
const weeks = (before: number, now: number): DayCount[] =>
  Array.from({ length: 14 }, (_, index) => ({ date: `2026-10-${index + 10}`, mine: index === 6 ? before : 0, others: index === 13 ? now : 0 }))

test('compares seven days with the seven before', () => {
  assert.equal(weekFinding([{ date: '2026-10-09', mine: 9000, others: 0 }, ...weeks(1139, 1105)]), `${(1105).toLocaleString()} in the last 7 days, 3% less than in the 7 before`)
  assert.equal(weekFinding(weeks(100, 150)), '150 in the last 7 days, 50% more than in the 7 before')
  assert.equal(weekFinding(weeks(76, 890)), '890 in the last 7 days, up from 76 in the 7 before')
  assert.equal(weekFinding(weeks(100, 100)), '100 in the last 7 days, as many as in the 7 before')
  assert.equal(weekFinding(weeks(1000, 999)), '999 in the last 7 days, about as many as in the 7 before')
  assert.equal(weekFinding(weeks(0, 12)), '12 in the last 7 days, none in the 7 before')
  assert.equal(weekFinding(weeks(12, 0)), 'None in the last 7 days, 12 in the 7 before')
  assert.equal(weekFinding(weeks(0, 0)), 'None in the last 7 days')
})

test('reads a date as a day of the calendar', () => {
  const date = dateOf('2026-10-09')
  assert.deepEqual([date.getFullYear(), date.getMonth(), date.getDate(), date.getHours()], [2026, 9, 9, 0])
})

test('gives an axis round numbers up to the highest value', () => {
  assert.deepEqual(axisSteps(297), [0, 100, 200, 300])
  assert.deepEqual(axisSteps(300), [0, 100, 200, 300])
  assert.deepEqual(axisSteps(301), [0, 100, 200, 300, 400])
  assert.deepEqual(axisSteps(3), [0, 1, 2, 3])
  assert.deepEqual(axisSteps(1), [0, 1])
  assert.deepEqual(axisSteps(0), [0, 1])
  assert.deepEqual(axisSteps(12_345), [0, 5000, 10_000, 15_000])
})

test('says how much of what was checked is good', () => {
  const says = (good: number, refine = 0, bad = 0, disputed = 0) => qualityFinding({ good, refine, bad, disputed })
  assert.equal(says(241, 38, 21, 12), '77% of the judged images and crops are good')
  assert.equal(says(999, 1), '99% of the judged images and crops are good')
  assert.equal(says(1, 0, 999), '1% of the judged images and crops are good')
  assert.equal(says(5), 'All judged images and crops are good')
  assert.equal(says(0, 2), 'None of the judged images and crops is good')
  assert.equal(says(0), 'Nothing has been judged yet')
})

test('draws the squares as large as the fullest day allows', () => {
  assert.deepEqual(fitSquares(7, 59, 112), { size: 21, gap: 3, perRow: 2, most: 8 })
  assert.equal(fitSquares(9, 59, 112).size, 17)
  assert.equal(fitSquares(32, 59, 112).size, 12)
  assert.deepEqual(fitSquares(200, 59, 112), { size: 9, gap: 2, perRow: 5, most: 50 })
  // A phone has room for one large square in a row
  assert.deepEqual(fitSquares(3, 23.8, 112), { size: 21, gap: 3, perRow: 1, most: 4 })
})

test('the arrow keys go from square to square, over days without any', () => {
  const counts = [5, 0, 1, 4]
  const go = (day: number, index: number, key: string) => moveSquare(counts, 2, { day, index }, key)
  assert.deepEqual(go(0, 0, 'ArrowRight'), { day: 0, index: 1 })
  assert.deepEqual(go(0, 3, 'ArrowRight'), { day: 2, index: 0 })
  assert.deepEqual(go(3, 2, 'ArrowLeft'), { day: 2, index: 0 })
  assert.deepEqual(go(2, 0, 'ArrowLeft'), { day: 0, index: 1 })
  assert.deepEqual(go(0, 4, 'ArrowUp'), { day: 0, index: 4 })
  assert.deepEqual(go(0, 3, 'ArrowUp'), { day: 0, index: 4 })
  assert.deepEqual(go(0, 4, 'ArrowDown'), { day: 0, index: 2 })
  assert.deepEqual(go(0, 0, 'ArrowLeft'), { day: 0, index: 0 })
  assert.deepEqual(go(3, 1, 'ArrowRight'), { day: 3, index: 1 })
  assert.deepEqual(go(3, 3, 'Home'), { day: 0, index: 0 })
  assert.deepEqual(go(0, 0, 'End'), { day: 3, index: 3 })
})
