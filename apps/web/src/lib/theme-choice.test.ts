import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parseChoice, resolve, THEME_KEY } from './theme-choice.ts'

test('the theme is light until somebody chooses', () => {
  assert.equal(parseChoice(null), 'light')
  assert.equal(parseChoice('purple'), 'light')
  for (const choice of ['light', 'dark', 'system'] as const) assert.equal(parseChoice(choice), choice)
})

test('only "system" looks at the device', () => {
  assert.deepEqual([resolve('light', true), resolve('dark', false), resolve('system', true), resolve('system', false)], ['light', 'dark', 'dark', 'light'])
})

test('the script in index.html, which runs before the app, comes to the same result', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8')
  const script = html.match(/<script>([\s\S]+?)<\/script>/)![1]
  for (const stored of [null, 'light', 'dark', 'system', 'purple']) {
    for (const isDeviceDark of [true, false]) {
      const root = { dataset: {} as { theme?: string }, style: {} as { colorScheme?: string } }
      new Function('localStorage', 'matchMedia', 'document', script)({ getItem: (key: string) => (key === THEME_KEY ? stored : null) }, () => ({ matches: isDeviceDark }), { documentElement: root })
      assert.equal(root.dataset.theme ?? 'light', resolve(parseChoice(stored), isDeviceDark), `${stored}, device ${isDeviceDark ? 'dark' : 'light'}`)
    }
  }
})
