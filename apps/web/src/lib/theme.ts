/**
 * Light or dark, for every page. The attribute that this puts on <html> switches the colours in index.css.
 * The first one is set by a script in index.html, before anything is drawn. It has to follow the rule in theme-choice.ts.
 */

import { parseChoice, resolve, THEME_KEY, type ThemeChoice } from './theme-choice'

const device = () => window.matchMedia('(prefers-color-scheme: dark)')

function read(): ThemeChoice {
  try {
    return parseChoice(localStorage.getItem(THEME_KEY))
  } catch {
    // Without permission to store anything, the choice lasts until the page is loaded again.
    return 'light'
  }
}

let choice = read()
const listeners = new Set<() => void>()

export const getChoice = () => choice
export const getTheme = () => resolve(choice, device().matches)

/** Phones colour the browser's own bar like the page. The colours are --canvas in index.css, unless a page has another one in the light theme. */
export function colorBar(light = '#f6f6f8') {
  const bar = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (bar) bar.content = getTheme() === 'dark' ? '#0e0e10' : light
}

function apply() {
  const root = document.documentElement
  const theme = getTheme()
  if (root.dataset.theme !== theme) {
    // Everything changes at once, instead of each part in its own time.
    root.classList.add('theme-changes')
    root.dataset.theme = theme
    root.style.colorScheme = theme
    void root.offsetWidth
    root.classList.remove('theme-changes')
  }
  colorBar()
  for (const listener of listeners) listener()
}

export function setChoice(next: ThemeChoice) {
  choice = next
  try {
    localStorage.setItem(THEME_KEY, next)
  } catch {
    // See `read`.
  }
  apply()
}

/** Call once, when the app starts. */
export function startTheme() {
  device().addEventListener('change', apply)
  // Another tab
  window.addEventListener('storage', event => {
    if (event.key !== THEME_KEY && event.key !== null) return
    choice = read()
    apply()
  })
  apply()
}

export function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
