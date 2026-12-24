import type { ComponentType, KeyboardEvent } from 'react'
import { useTheme } from '@/hooks/useTheme'
import type { ThemeChoice } from '@/lib/theme-choice'
import { cn } from '@/lib/utils'
import { Monitor, Moon, Sun } from './icons'

const CHOICES: { id: ThemeChoice; name: string; hint: string; icon: ComponentType<{ className?: string }> }[] = [
  { id: 'light', name: 'Light', hint: 'Always light', icon: Sun },
  { id: 'dark', name: 'Dark', hint: 'Always dark', icon: Moon },
  { id: 'system', name: 'System', hint: 'Like this device', icon: Monitor },
]

/** The arrow keys to the side, for a row of choices. */
function onRowKeyDown(event: KeyboardEvent<HTMLElement>) {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
  if (!step) return
  const buttons = [...event.currentTarget.querySelectorAll('button')]
  event.preventDefault()
  buttons[(buttons.indexOf(document.activeElement as HTMLButtonElement) + step + buttons.length) % buttons.length].focus()
}

/** Light, dark, or like the device. It is kept in this browser. */
export function ThemeSwitch({ isInMenu, className }: { isInMenu?: boolean; className?: string }) {
  const { choice, setChoice } = useTheme()
  return (
    <div role="group" aria-label="Theme" onKeyDown={onRowKeyDown} className={cn('flex rounded-lg bg-tint/5 p-[3px] dark:bg-canvas', className)}>
      {CHOICES.map(({ id, name, hint, icon: Icon }) => {
        const isOn = choice === id
        return (
          <button
            key={id}
            type="button"
            {...(isInMenu ? { role: 'menuitemradio', 'aria-checked': isOn } : { 'aria-pressed': isOn })}
            title={hint}
            onClick={() => setChoice(id)}
            className={cn(
              'flex h-7 flex-1 items-center justify-center gap-1.5 rounded-md text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-brand-600',
              isOn ? 'bg-white text-brand-700 shadow-sm dark:bg-gray-200' : 'text-gray-600 hover:text-gray-900'
            )}
          >
            <Icon className="size-3.5" />
            {name}
          </button>
        )
      })}
    </div>
  )
}
