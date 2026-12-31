import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface RadioProps {
  name: string
  checked: boolean
  disabled?: boolean
  title: string
  detail: string
  /** On the right: a state or a number. */
  note?: ReactNode
  onChange: () => void
}

/** One choice of a group, 12 px wider than its text on both sides. Give the group `-mx-3`. */
export function Radio({ name, checked, disabled, title, detail, note, onChange }: RadioProps) {
  return (
    <label className={cn('flex items-start gap-3 rounded-xs px-3 py-2 transition-colors', checked ? 'bg-brand-50' : !disabled && 'hover:bg-band', disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer')}>
      <input type="radio" name={name} checked={checked} disabled={disabled} onChange={onChange} className="mt-0.5 size-4 shrink-0 accent-brand-600" />
      <span className="min-w-0 flex-1">
        <span title={title} className="block truncate text-sm font-medium text-gray-900">{title}</span>
        <span className="block text-xs text-gray-600">{detail}</span>
      </span>
      {note !== undefined && <span className="type-figure mt-0.5 text-gray-900">{note}</span>}
    </label>
  )
}
