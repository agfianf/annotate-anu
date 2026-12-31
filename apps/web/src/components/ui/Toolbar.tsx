import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** The row with search and filters above a list or a gallery. It lies on the sheet, between two lines. */
export function Toolbar({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('flex min-h-[52px] flex-wrap items-center gap-2 border-b border-rule bg-white px-4 py-2 sm:px-6', className)}>{children}</div>
}
