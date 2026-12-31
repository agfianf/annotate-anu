import type { ReactNode } from 'react'
import { ChevronDown } from '@/components/ui/icons'
import { cn } from '@/lib/utils'

interface ChoiceProps {
  /** For screen readers, or in sight with `isField`. */
  label: string
  value: string
  onChange: (value: string) => void
  /** As a field of a form: as wide as its place, with the label above it. */
  isField?: boolean
  className?: string
  /** The options. */
  children: ReactNode
}

/** A small choice in the bar above a list, such as the order. */
export function Choice({ label, value, onChange, isField, className, children }: ChoiceProps) {
  const select = (
    <span className={cn('relative', isField && 'block')}>
      <select
        aria-label={isField ? undefined : label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={cn(
          'h-9 cursor-pointer appearance-none truncate rounded-xs border border-(--control-line) bg-white pl-3 pr-8 text-sm text-gray-900 transition-colors hover:border-brand-300',
          isField ? 'w-full' : 'max-w-48 [field-sizing:content]',
          className
        )}
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-gray-600" />
    </span>
  )
  if (!isField) return select
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-gray-800">{label}</span>
      {select}
    </label>
  )
}
