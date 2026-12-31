import type { ComponentProps, ReactNode } from 'react'
import { ChevronDown } from '@/components/ui/icons'

interface FoldedSectionProps extends Omit<ComponentProps<'details'>, 'title'> {
  title: string
  hint?: ReactNode
}

/** The last part of a form, for what most people leave as it is. It reaches the edges of the dialog. */
export function FoldedSection({ title, hint, children, ...details }: FoldedSectionProps) {
  return (
    <details {...details} className="group">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-6 py-4 text-sm font-medium text-gray-900 transition-colors hover:bg-band focus-visible:-outline-offset-2 [&::-webkit-details-marker]:hidden">
        <ChevronDown className="size-3.5 shrink-0 -rotate-90 text-gray-600 transition-transform duration-150 group-open:rotate-0 motion-reduce:transition-none" />
        {title}
        {hint && <span className="min-w-0 truncate font-normal text-gray-600">{hint}</span>}
      </summary>
      <div className="px-6 pb-6 pt-1">{children}</div>
    </details>
  )
}
