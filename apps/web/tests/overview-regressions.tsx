/** Checks of the board of a project while it is arranged, with real pointers and keys, and with the API replaced by answers given here. */

import { PROJECT_ACTIONS_ID } from '../src/components/projectActions'
import OverviewTab from '../src/components/overview/OverviewTab'
import apiClient, { type ProjectDetail } from '../src/lib/api-client'
import type { Board, BoardPanel, SaveFor } from '../src/lib/overview-client'
import { assert, until } from './regression-tools'
import { show } from './review-regressions'

interface Place { x: number; y: number }
declare global {
  interface Window {
    /** From `browser-regressions.mjs`. */
    useInput(kind: 'window', width: number, height: number): Promise<void>
    useInput(kind: 'key', key: string): Promise<void>
    useInput(kind: 'mouse' | 'touch' | 'drag, then Escape', from: Place, ...to: Place[]): Promise<void>
  }
}

const project = { id: 1, name: 'Street scenes', description: null, readme: '# What to mark', user_role: 'maintainer', labels: [] } as unknown as ProjectDetail
/** One of them is not in this app, as after going back to an older version. */
const START: BoardPanel[] = [{ id: 'note', span: 8 }, { id: 'readme', span: 4 }, { id: 'from-later', span: 12 }]

/** The board as the server has it, and what it was asked to save. */
function answerRequests() {
  const server = { board: { panels: START, is_own: false } as Board, saved: [] as { panels: BoardPanel[]; save_for: SaveFor }[], isDown: false }
  const before = apiClient.defaults.adapter
  apiClient.defaults.adapter = async (config) => {
    const answer = (data: unknown, status = 200) => ({ data: { data }, status, statusText: '', headers: {}, config })
    const path = config.url!
    if (path.endsWith('/board') && config.method === 'put') {
      if (server.isDown) throw Object.assign(new Error('down'), { isAxiosError: true, config })
      const asked = JSON.parse(config.data as string)
      server.saved.push(asked)
      server.board = { panels: asked.panels, is_own: true }
    }
    if (path.endsWith('/board')) return answer(server.board)
    if (path.endsWith('/overview/jobs')) return answer({ tasks: [] })
    if (path.endsWith('/note')) return answer({ body: '' })
    // For somebody who is limited to some tasks
    if (path.endsWith('/overview/versions')) throw Object.assign(new Error('closed'), { isAxiosError: true, config, response: answer(null, 403) })
    return answer([])
  }
  return { server, stop: () => { apiClient.defaults.adapter = before } }
}

export async function checkOverview(passed: string[]) {
  // Where a panel can be dropped depends on how the board looks. The checks before this one need no styles.
  await import('../src/index.css')
  await window.useInput('window', 1440, 900)
  const { server, stop } = answerRequests()
  const user = { user: { id: 'u', role: 'member', username: 'rina', full_name: 'Rina Dewi' }, isAuthenticated: true } as never
  const page = show(<><div id={PROJECT_ACTIONS_ID} /><OverviewTab project={project} /></>, user)
  page.host.style.cssText = 'position: absolute; inset: 0 0 auto; z-index: 10; background: white'
  const { host } = page
  const named = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => (button.getAttribute('aria-label') ?? button.textContent!.trim()) === name && button.offsetParent)
  const press = (name: string) => { const button = named(name); assert(button, `There is no button "${name}"`); button.click() }
  const board = () => [...host.querySelectorAll<HTMLElement>('section[data-panel]')].map((panel) => `${panel.dataset.panel} ${panel.style.getPropertyValue('--span')}`).join(', ')
  const becomes = (wanted: string, why: string) => until(() => board() === wanted).then(atRest, () => { throw new Error(`${why}: "${board()}" instead of "${wanted}"`) })
  /** Panels glide to their places and get their own height once they are loaded, and a pointer has to meet them where they end up. */
  const atRest = async () => {
    await until(() => !host.querySelector('section [aria-label^=Loading]'))
    const places = () => [...host.querySelectorAll('[data-panel]')].map((panel) => JSON.stringify(panel.getBoundingClientRect())).join()
    for (let before = ''; before !== places();) {
      before = places()
      await new Promise((resolve) => setTimeout(resolve, 60))
    }
  }
  const box = (id: string) => host.querySelector(`section[data-panel="${id}"]`)!.getBoundingClientRect()
  /** On the strip, left of its buttons. */
  const strip = (id: string): Place => ({ x: box(id).left + 50, y: box(id).top + 20 })
  /** In shares of the panel. */
  const inside = (id: string, x: number, y: number): Place => ({ x: box(id).left + box(id).width * x, y: box(id).top + box(id).height * y })
  const begin = async () => { await until(() => !!named('Edit') && !named('Edit')!.disabled); press('Edit'); await until(() => !!named('Save')) }

  await becomes('note 8, readme 4', 'A panel this app does not have is left out')
  await until(() => host.textContent!.includes('Hi Rina!'))
  assert(!named('Move Note later'), 'Nothing can be arranged before Edit')
  await begin()
  const unmoved = host.querySelector('textarea')

  press('Add A filter from Explore')
  await becomes('saved 12, note 8, readme 4', 'A panel from the list comes on top')
  assert(named('A filter from Explore is on your board')?.ariaDisabled === 'true', 'The list says that it is on the board')
  passed.push('a panel from the list is put on the board once')

  await window.useInput('mouse', strip('saved'), { x: strip('saved').x + 20, y: strip('saved').y + 20 }, inside('readme', 0.8, 0.5))
  await becomes('note 5, readme 3, saved 4', 'A panel let go at the right of another stands there')
  await window.useInput('mouse', strip('note'), inside('saved', 0.5, 0.98))
  await becomes('readme 3, saved 9, note 12', 'A panel let go under another gets a row of its own, and the old row stays full')
  await window.useInput('drag, then Escape', strip('note'), inside('readme', 0.2, 0.5))
  await new Promise((resolve) => setTimeout(resolve, 60))
  assert(board() === 'readme 3, saved 9, note 12', 'Escape stops a drag')
  assert(host.querySelector('textarea') === unmoved, 'What is in a panel is not drawn anew when it moves')
  passed.push('a panel is dragged by its strip next to another or into a row of its own, and Escape stops it')

  named('Move Note earlier')!.focus()
  await window.useInput('key', 'Enter')
  await until(() => board() !== 'readme 3, saved 9, note 12')
  assert(document.activeElement === named('Move Note earlier'), 'The arrow keeps the focus after the panel moved')
  for (let steps = 0; steps < 8 && named('Move Note earlier')!.ariaDisabled !== 'true'; steps++) {
    const now = board()
    await window.useInput('key', 'Enter')
    await until(() => board() !== now)
  }
  assert(board().startsWith('note '), `The keys bring a panel to the front, not "${board()}"`)
  passed.push('the arrows of a panel work with the keyboard and keep the focus')

  press('Cancel')
  await becomes('note 8, readme 4', 'Cancel brings the board back')
  assert(!server.saved.length, 'Cancel saves nothing')
  passed.push('cancel brings back the board as it was')

  await begin()
  press('Width of README, 4 of 12')
  await becomes('note 7, readme 5', 'The neighbour gives the width, so the row stays full')
  press('Take Note off')
  await becomes('readme 12', 'The panel that stays fills the row')
  passed.push('a width comes from the neighbour, and what is left fills the row')

  server.isDown = true
  press('Save')
  await until(() => !!host.querySelector('[role=alert]')?.textContent?.includes('The board was not saved'))
  assert(board() === 'readme 12' && named('Save'), 'What was arranged is still there, and can be saved again')
  server.isDown = false
  const forWhom = host.querySelector<HTMLSelectElement>('select[aria-label="Save for"]')!
  forWhom.value = 'annotators'
  forWhom.dispatchEvent(new Event('change', { bubbles: true }))
  press('Save')
  await until(() => !!named('Edit'))
  const [asked] = server.saved
  assert(server.saved.length === 1 && asked.save_for === 'annotators', 'It is saved once, for those that were chosen')
  assert(asked.panels.map(({ id }) => id).sort().join() === 'from-later,readme', 'The panel this app does not have is kept')
  await becomes('readme 12', 'The board that was saved is shown')
  passed.push('a failed save keeps what was arranged, and the next one keeps the panels this app does not have')

  await window.useInput('window', 390, 800)
  await begin()
  press('Add a panel')
  await until(() => !!document.querySelector('[role=dialog]') && !!named('Add Note'))
  press('Add Note')
  await becomes('note 6, readme 6', 'The list at the side puts a panel on the board too')
  press('Close the details')
  await until(() => !document.querySelector('[role=dialog]'))
  await until(() => box('readme').height > 0)
  await window.useInput('touch', strip('note'), { x: strip('note').x, y: strip('note').y + 20 }, inside('readme', 0.5, 0.9))
  await until(() => board().startsWith('readme'))
  passed.push('on a phone the list opens at the side, and a finger drags a panel')
  press('Cancel')

  page.close()

  const viewer = show(<><div id={PROJECT_ACTIONS_ID} /><OverviewTab project={{ ...project, user_role: 'viewer' }} /></>, user)
  await until(() => viewer.host.textContent!.includes('Here is the part of this project that is open to you.'))
  assert(!viewer.host.querySelector('[aria-label=Greeting] a, [aria-label=Greeting] button'), 'A viewer gets no button')
  viewer.close()
  passed.push('a viewer who may not see the versions is still greeted, without a failure')
  stop()
}
