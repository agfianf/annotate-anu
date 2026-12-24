import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** The white bar with search and filters above a gallery, as in Explore. */
export function Toolbar({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('flex min-h-[52px] flex-wrap items-center gap-2 rounded-xl bg-white p-2 shadow-sm ring-1 ring-gray-900/5', className)}>{children}</div>
}
