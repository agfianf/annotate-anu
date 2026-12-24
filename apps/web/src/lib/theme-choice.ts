/** What a stored choice means. The script in index.html says the same, because it runs before the app is there. */

export type ThemeChoice = 'light' | 'dark' | 'system'
export type Theme = 'light' | 'dark'

export const THEME_KEY = 'theme'

/** Light, unless somebody chose something else. */
export const parseChoice = (stored: string | null): ThemeChoice => (stored === 'dark' || stored === 'system' ? stored : 'light')

export const resolve = (choice: ThemeChoice, isDeviceDark: boolean): Theme => (choice === 'system' ? (isDeviceDark ? 'dark' : 'light') : choice)
