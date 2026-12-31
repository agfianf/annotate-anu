import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface RemarkProps {
  tone: 'warning' | 'bad'
  role?: 'alert' | 'status'
  className?: string
  children: ReactNode
}

/** Something that went wrong or that needs care: a sentence behind a small dot, not a coloured box. */
export const Remark = ({ tone, role, className, children }: RemarkProps) => (
  <p role={role} className={cn('flex gap-2 text-sm text-gray-900', className)}>
    <span aria-hidden="true" className={cn('mt-1.5 size-2 shrink-0 rounded-full', tone === 'bad' ? 'bg-red-600' : 'bg-amber-500')} />
    <span className="min-w-0 break-words">{children}</span>
  </p>
)
