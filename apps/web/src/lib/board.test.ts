import assert from 'node:assert/strict'
import { test } from 'node:test'
import { add, change, fill, isSameBoard, keepHidden, move, moveInOrder, remove, step, stepInOrder, widen, type Side } from './board.ts'
import type { BoardPanel } from './overview-client'

/** `a8 b4` is panel a with 8 twelfths and then b with 4. */
const board = (text: string): BoardPanel[] => text.split(' ').filter(Boolean).map((part) => ({ id: part[0], span: Number(part.slice(1)) }))
/** The same with a line between the rows. */
const text = (panels: readonly BoardPanel[]) => {
  let width = 0
  return panels.map(({ id, span }) => `${(width += span) > 12 ? ((width = span), '| ') : ''}${id}${span}`).join(' ')
}
const order = (panels: readonly BoardPanel[]) => panels.map(({ id }) => id).join('')
const SIDES: Side[] = ['left', 'right', 'above', 'below']

/** Every way to fill a row with one to four panels. */
const ROWS: number[][] = [[12]]
for (let a = 3; a <= 9; a++) {
  for (let b = 3; a + b <= 12; b++) {
    if (a + b === 12) ROWS.push([a, b])
    for (let c = 3; a + b + c <= 12; c++) {
      if (a + b + c === 12) ROWS.push([a, b, c])
      if (a + b + c === 9) ROWS.push([a, b, c, 3])
    }
  }
}
/** Each of these rows alone, and with each of them over it. */
const BOARDS = [...ROWS.map((row) => [row]), ...ROWS.flatMap((first) => ROWS.map((second) => [first, second]))].map((rows) => rows.flat().map((span, index) => ({ id: 'abcdefgh'[index], span })))

function assertFull(panels: readonly BoardPanel[], ids: string, from: string) {
  assert.equal([...order(panels)].sort().join(''), [...ids].sort().join(''), `${from}: a panel is missing or there twice`)
  let width = 0
  for (const { id, span } of panels) {
    assert.ok(span >= 3 && span <= 12, `${from}: ${id} is ${span} wide in ${text(panels)}`)
    width += span
    assert.ok(width <= 12, `${from}: a row is too full in ${text(panels)}`)
    if (width === 12) width = 0
  }
  assert.equal(width, 0, `${from}: the last row is not full in ${text(panels)}`)
}

test('there is a board for every combination', () => {
  assert.equal(ROWS.length, 1 + 7 + 10 + 1)
  assert.equal(BOARDS.length, 19 + 19 * 19)
})

test('the last panel of a row that is not full takes the rest', () => {
  assert.equal(text(fill(board('a8 b4 c12 d7 e5'))), 'a8 b4 | c12 | d7 e5')
  assert.equal(text(fill(board('a8 b12 c4'))), 'a12 | b12 | c12')
  assert.equal(text(fill(board('a4 b4 c7'))), 'a4 b8 | c12')
  assert.deepEqual(fill([]), [])
})

test('widths that make no sense and panels that are there twice do no harm', () => {
  assert.equal(text(fill(board('a0 b99 c-4 d5 a4'))), 'a12 | b12 | c3 d9')
  assert.equal(text(fill([{ id: 'a', span: Number.NaN }, { id: 'b', span: 6.4 }])), 'a12 | b12')
})

test('a full board stays what it is, with the same panels', () => {
  for (const panels of BOARDS) fill(panels).forEach((panel, index) => assert.equal(panel, panels[index]))
})

test('the next width is taken from the neighbour', () => {
  assert.equal(text(widen(board('a7 b5'), 'a')), 'a8 b4')
  assert.equal(text(widen(board('a7 b5'), 'b')), 'a6 b6')
  assert.equal(text(widen(board('a8 b4'), 'a')), 'a12 | b12')
  assert.equal(text(widen(board('a4 b8'), 'b')), 'a12 | b12')
  assert.equal(text(widen(board('a4 b4 c4'), 'a')), 'a5 b3 c4')
  assert.equal(text(widen(board('a5 b3 c4'), 'a')), 'a6 b3 c3')
  // Two cannot give any more, so the one farthest away gets a row of its own
  assert.equal(text(widen(board('a6 b3 c3'), 'a')), 'a7 b5 | c12')
  assert.equal(text(widen(board('a3 b3 c6'), 'c')), 'a12 | b5 c7')
})

test('from the full width it begins again with the neighbour beside it', () => {
  assert.equal(text(widen(board('a12 b12'), 'a')), 'a4 b8')
  assert.equal(text(widen(board('a12 b7 c5'), 'a')), 'a4 b8 | c12')
  assert.equal(text(widen(board('a12 b12'), 'b')), 'a8 b4')
  assert.equal(text(widen(board('a7 b5 c12'), 'c')), 'a12 | b8 c4')
  assert.equal(text(widen(board('a12'), 'a')), 'a12')
})

test('a width keeps every row full and the order as it is, in every combination', () => {
  for (const panels of BOARDS) {
    for (const { id } of panels) {
      const next = widen(panels, id)
      assertFull(next, order(panels), `${text(panels)}, wider ${id}`)
      assert.equal(order(next), order(panels))
    }
  }
})

test('pressing on and on goes through every width', () => {
  for (const panels of BOARDS.filter(({ length }) => length > 1)) {
    for (const { id } of panels) {
      const seen = new Set<number>()
      let next = panels
      for (let press = 0; press < 12; press++) {
        next = widen(next, id)
        seen.add(next.find((panel) => panel.id === id)!.span)
      }
      assert.deepEqual([...seen].sort((a, b) => a - b), [4, 5, 6, 7, 8, 12], `${text(panels)}, ${id}`)
    }
  }
})

test('a panel goes beside another one, or into a row of its own', () => {
  const start = board('a8 b4 c12 d7 e5')
  assert.equal(text(move(start, 'c', 'a', 'above')), 'c12 | a8 b4 | d7 e5')
  assert.equal(text(move(start, 'b', 'c', 'right')), 'a12 | c8 b4 | d7 e5')
  assert.equal(text(move(start, 'b', 'c', 'left')), 'a12 | b4 c8 | d7 e5')
  assert.equal(text(move(start, 'c', 'a', 'left')), 'c4 a4 b4 | d7 e5')
  assert.equal(text(move(start, 'a', 'b', 'right')), 'b4 a8 | c12 | d7 e5')
  assert.equal(text(move(start, 'e', 'd', 'above')), 'a8 b4 | c12 | e12 | d12')
  assert.equal(text(move(start, 'd', 'd', 'below')), 'a8 b4 | c12 | e12 | d12')
  assert.equal(text(move(start, 'd', 'd', 'left')), text(start))
  // A fifth does not fit, so the row parts
  assert.equal(text(move(board('a3 b3 c3 d3 e12'), 'e', 'b', 'right')), 'a3 b9 | e12 | c3 d9')
})

test('a move keeps every row full and leaves the other rows alone, in every combination', () => {
  const others = board('x5 y7')
  for (const panels of BOARDS) {
    for (const { id } of panels) {
      for (const target of panels) {
        for (const side of SIDES) {
          const name = `${text(panels)}, ${id} ${side} ${target.id}`
          const next = move([...panels, ...others], id, target.id, side)
          assertFull(next, `${order(panels)}xy`, name)
          assert.equal(text(next.slice(-2)), 'x5 y7', name)
          if (id === target.id || (side !== 'left' && side !== 'right')) continue
          const [from, to] = [id, target.id].map((one) => order(next).indexOf(one))
          assert.equal(from - to, side === 'left' ? -1 : 1, name)
        }
      }
    }
  }
})

test('the buttons step through a row, out of it and past the others', () => {
  let panels = board('a8 b4 c12 d7 e5')
  const presses = (id: string, by: -1 | 1, results: string[]) => {
    for (const result of results) assert.equal(text((panels = step(panels, id, by))), result)
  }
  presses('a', 1, ['b4 a8 | c12 | d7 e5', 'b12 | a12 | c12 | d7 e5', 'b12 | c12 | a12 | d7 e5', 'b12 | c12 | d7 e5 | a12', 'b12 | c12 | d7 e5 | a12'])
  presses('a', -1, ['b12 | c12 | a12 | d7 e5', 'b12 | a12 | c12 | d7 e5', 'a12 | b12 | c12 | d7 e5', 'a12 | b12 | c12 | d7 e5'])
})

test('a step keeps every row full, in every combination', () => {
  for (const panels of BOARDS) for (const { id } of panels) for (const by of [-1, 1] as const) assertFull(step(panels, id, by), order(panels), `${text(panels)}, ${id} by ${by}`)
})

test('where all are below each other, a step or a drop passes exactly those in between', () => {
  for (const panels of BOARDS) {
    const before = order(panels)
    for (const { id } of panels) {
      const from = before.indexOf(id)
      for (const by of [-1, 1] as const) {
        const next = stepInOrder(panels, id, by)
        const [low, high] = [Math.min(from, from + by), Math.max(from, from + by)]
        const expected = low < 0 || high >= before.length ? before : before.slice(0, low) + before[high] + before[low] + before.slice(high + 1)
        assertFull(next, before, `${text(panels)}, ${id} by ${by}`)
        assert.equal(order(next), expected, `${text(panels)}, ${id} by ${by}`)
      }
      for (const target of before.replace(id, '')) {
        const without = before.replace(id, '')
        for (const isAfter of [false, true]) {
          const at = without.indexOf(target) + (isAfter ? 1 : 0)
          const next = moveInOrder(panels, id, target, isAfter)
          assertFull(next, before, `${text(panels)}, ${id} at ${target}`)
          assert.equal(order(next), without.slice(0, at) + id + without.slice(at), `${text(panels)}, ${id} ${isAfter ? 'after' : 'before'} ${target}`)
        }
      }
    }
  }
})

test('a new panel comes first, and two that share a row do', () => {
  const usual = (id: string) => (id === 'n' ? 6 : 12)
  const one = add(board('a8 b4'), { id: 'n', span: 6 }, usual)
  assert.equal(text(one), 'n12 | a8 b4')
  assert.equal(text(add(one, { id: 's', span: 6 }, usual)), 's6 n6 | a8 b4')
  assert.equal(text(add(one, { id: 's', span: 7 }, usual)), 's12 | n12 | a8 b4')
  assert.equal(text(add(one, { id: 'n', span: 6 }, usual)), text(one))
  assert.equal(text(add([], { id: 'n', span: 6 })), 'n12')
})

test('the rest of a row fills the place of a panel that is taken off', () => {
  assert.equal(text(remove(board('a8 b4 c12'), 'a')), 'b12 | c12')
  assert.equal(text(remove(board('a4 b4 c4'), 'b')), 'a4 c8')
  assert.equal(text(remove(board('a8 b4 c12'), 'c')), 'a8 b4')
  assert.deepEqual(remove(board('a12'), 'a'), [])
  for (const panels of BOARDS) for (const { id } of panels) assertFull(remove(panels, id), order(panels).replace(id, ''), `${text(panels)}, without ${id}`)
})

test('panels that this app does not know stay where they were', () => {
  const isShown = (id: string) => !'xyz'.includes(id)
  const saved = board('x12 a8 y4 b12 z12')
  const shown = (panels: BoardPanel[]) => panels.filter(({ id }) => isShown(id))
  const kept = (panels: BoardPanel[]) => order(keepHidden(saved, panels, isShown))
  assert.equal(kept(shown(saved)), 'xaybz')
  assert.equal(kept(move(shown(saved), 'b', 'a', 'above')), 'xbzay')
  assert.equal(kept(remove(shown(saved), 'b')), 'xayz')
  assert.equal(kept(add(shown(saved), { id: 'n', span: 6 })), 'xnaybz')
  assert.equal(kept([]), 'xyz')
  assert.equal(keepHidden(saved, [], isShown)[1].span, 4)
})

test('a filter that is chosen is a change like the others', () => {
  const start = board('a8 b4')
  const next = change(start, 'b', { filter_id: 'f' })
  assert.equal(next[1].filter_id, 'f')
  assert.ok(!isSameBoard(start, next))
  assert.ok(isSameBoard(start, board('a8 b4')))
  assert.ok(!isSameBoard(start, board('b4 a8')))
  assert.ok(!isSameBoard(start, board('a7 b5')))
})
