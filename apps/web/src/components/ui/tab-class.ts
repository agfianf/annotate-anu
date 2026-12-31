import { cn } from '@/lib/utils'

/** The classes of a tab, for links and buttons alike: a word with a blue line under the chosen one. The row they stand in needs its full height and no padding below. */
export const tabClass = (isActive: boolean) =>
  cn(
    'flex h-full shrink-0 items-center gap-2 whitespace-nowrap border-b-2 pt-0.5 text-sm font-medium transition-colors focus-visible:-outline-offset-2',
    isActive ? 'border-brand-500 text-gray-900' : 'border-transparent text-gray-600 hover:text-gray-900'
  )
