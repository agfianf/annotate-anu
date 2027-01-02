import { cn } from '@/lib/utils'

/** The button of every list to choose from. */
export const triggerClass = ({ isSmall = false, isOpen = false, isOn = false }: { isSmall?: boolean; isOpen?: boolean; /** Something is chosen that makes a list shorter. */ isOn?: boolean } = {}) =>
  cn(
    'flex min-w-0 items-center rounded-none border bg-(--field) text-left font-normal text-gray-900 transition-colors enabled:cursor-pointer enabled:hover:border-brand-300 disabled:cursor-default disabled:text-gray-600 disabled:opacity-70 aria-invalid:border-red-600 focus-visible:-outline-offset-1',
    isSmall ? 'h-7 gap-1.5 pl-2 pr-1.5 text-xs' : 'h-9 gap-2 pl-3 pr-2.5 text-sm',
    isOpen || isOn ? 'border-brand-600' : 'border-(--control-line)',
    isOn && 'text-brand-700'
  )

/** One row of a list or a menu, 32 px, and higher for a finger. */
export const rowClass = 'flex min-h-8 w-full shrink-0 cursor-pointer select-none items-center gap-2.5 px-3 py-1 text-left text-sm pointer-coarse:min-h-10 [&_svg]:size-4 [&_svg]:shrink-0'

/** One row of a menu of actions. */
export const actionClass = ({ isDanger = false, isBlocked = false, isChosen = false }: { isDanger?: boolean; isBlocked?: boolean; isChosen?: boolean } = {}) =>
  cn(
    rowClass,
    'outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600',
    isBlocked ? 'cursor-not-allowed! text-gray-400' : isDanger ? 'text-red-700 hover:bg-red-50' : isChosen ? 'bg-brand-50 text-gray-900 hover:bg-brand-100' : 'text-gray-900 hover:bg-band'
  )
