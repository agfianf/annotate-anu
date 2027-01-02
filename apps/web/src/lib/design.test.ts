import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

/* Holds some of the rules of DESIGN.md. */

const src = new URL('../', import.meta.url)
const files = (readdirSync(src, { recursive: true }) as string[])
  .map((path) => path.replaceAll('\\', '/'))
  .filter((path) => /\.tsx?$/.test(path) && !path.endsWith('.test.ts'))

const places = (pattern: RegExp) =>
  files.flatMap((path) => {
    const code = readFileSync(new URL(path, src), 'utf8').replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*/g, '')
    return [...code.matchAll(pattern)].map((match) => `${path}: ${match[0]}`)
  })

const holds = (found: string[], rule: string) => assert.ok(found.length === 0, `${rule}\n${found.join('\n')}`)

/* Only as a class: a prop or a function may be called `rounded` too. `rounded` alone is 4 px. Fine are rounded-xs, rounded-[2px], rounded-none, rounded-[inherit], and rounded-full for people and dots. */
const CORNER = /(?<![\w-])rounded(-(tl|tr|bl|br|ss|se|es|ee|[trblse]))?(-(sm|md|lg|xl|[234]xl|\[(?!2px\]|inherit\])[^\]]+\]))?(?=['"`\s])(?!\s*=)/g

test('the search for corners finds what is not 2 px, and nothing else', () => {
  const found = (classes: string) => [...classes.matchAll(CORNER)].map((match) => match[0])
  assert.deepEqual(found('"rounded rounded-lg hover:rounded-md rounded-t-xl rounded-[5px] rounded-b"'), ['rounded', 'rounded-lg', 'rounded-md', 'rounded-t-xl', 'rounded-[5px]', 'rounded-b'])
  assert.deepEqual(found('"rounded-xs rounded-full rounded-none rounded-[2px] rounded-[inherit] rounded-t-[2px] rounded-t-xs is-rounded" rounded(p) rounded={rounded} rounded = 1'), [])
})

test('every corner is 2 px', () => holds(places(CORNER), 'DESIGN.md, rule 2: every corner is 2 px (rounded-xs).'))

test('no status is a pill', () => holds(places(/<StatusBadge\b/g), 'DESIGN.md, rule 5: a status is a dot and a word (StatusDot).'))

test('every list to choose from is the one of the app', () => holds(places(/<select\b/g), 'DESIGN.md, Parts: use Choice, never the <select> of the browser.'))

test('every menu and list has the same surface', () => {
  // The menu of a shape opens at the pointer
  const own = ['components/ui/Floating.tsx', 'components/canvas/AnnotationContextMenu.tsx']
  holds(places(/\busePopover\(/g).filter((place) => !place.startsWith('hooks/') && !own.some((path) => place.startsWith(path))), 'DESIGN.md, Parts: what opens at a button is a Floating.')
})
