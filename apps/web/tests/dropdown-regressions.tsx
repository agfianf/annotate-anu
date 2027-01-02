/** Checks of the dropdown of the app with real keys and a real pointer: alone, in a dialog, and with a long list. */

import { useState } from 'react'
import { Choice } from '../src/components/ui/Choice'
import { Modal } from '../src/components/ui/Modal'
import { assert, until } from './regression-tools'
import { show } from './review-regressions'

const names = (count: number) => Array.from({ length: count }, (_, index) => ({ value: `v${index}`, name: ['Bus', 'Car', 'Bicycle'][index] ?? `Thing ${index}`, isDisabled: index === 1 }))

export async function checkDropdown(passed: string[]) {
  function Alone({ count }: { count: number }) {
    const [value, setValue] = useState('v0')
    return <Choice label="Kind" value={value} onChange={setValue} options={names(count)} />
  }

  function InDialog({ onClose }: { onClose: () => void }) {
    return <Modal isOpen onClose={onClose} title="A dialog"><Alone count={3} /></Modal>
  }

  const button = () => document.querySelector<HTMLButtonElement>('button[role=combobox]')
  const list = () => document.querySelector('[role=listbox]')
  const active = () => document.querySelector(`[id="${document.activeElement?.getAttribute('aria-activedescendant')}"]`)?.getAttribute('data-value')
  const key = (name: string) => window.useInput('key', name)

  const page = show(<Alone count={4} />)
  await until(() => !!button())
  button()!.focus()
  await key('ArrowDown')
  await until(() => !!list() && active() === 'v0')
  assert(!list()!.parentElement!.querySelector('input'), 'A short list has no search')
  await key('ArrowDown')
  await until(() => active() === 'v2')
  await key('ArrowDown')
  await key('ArrowDown')
  await until(() => active() === 'v0')
  await key('b')
  await until(() => active() === 'v2')
  await key('Enter')
  await until(() => !list() && button()!.dataset.value === 'v2')
  assert(document.activeElement === button(), 'The button has the focus again')
  await key('Enter')
  await until(() => !!list())
  await key('End')
  await key('Escape')
  await until(() => !list())
  assert(button()!.dataset.value === 'v2' && document.activeElement === button(), 'Escape chooses nothing')
  page.close()
  passed.push('a dropdown is used with the keyboard alone: arrows, a letter, Enter and Escape')

  const long = show(<Alone count={8} />)
  await until(() => !!button())
  button()!.click()
  await until(() => document.activeElement?.tagName === 'INPUT')
  for (const letter of 'thing 7') await key(letter === ' ' ? 'Space' : letter)
  await until(() => document.querySelectorAll('[role=option]').length === 1 && active() === 'v7')
  await key('Enter')
  await until(() => !list() && button()!.dataset.value === 'v7')
  long.close()
  passed.push('a dropdown with 8 options has a search, and Enter takes what it found')

  let closed = 0
  const dialog = show(<InDialog onClose={() => { closed++ }} />)
  await until(() => !!button())
  button()!.click()
  await until(() => !!list())
  await key('Escape')
  await until(() => !list())
  assert(closed === 0, 'Escape closes the list and not the dialog')
  button()!.click()
  await until(() => !!list())
  // This page has no styles, so the press is given to the backdrop itself
  const backdrop = document.querySelector('[role=dialog]')!.parentElement!
  for (const type of ['pointerdown', 'mousedown']) backdrop.dispatchEvent(new (type === 'pointerdown' ? PointerEvent : MouseEvent)(type, { bubbles: true }))
  await until(() => !list())
  assert(closed === 0, 'The press that closes the list leaves the dialog open')
  for (const type of ['pointerdown', 'mousedown']) backdrop.dispatchEvent(new (type === 'pointerdown' ? PointerEvent : MouseEvent)(type, { bubbles: true }))
  assert(Number(closed) === 1, 'The next press closes the dialog')
  await key('Escape')
  assert(Number(closed) === 2, 'Without a list Escape is for the dialog')
  dialog.close()
  passed.push('a dropdown in a dialog closes before the dialog does')
}
