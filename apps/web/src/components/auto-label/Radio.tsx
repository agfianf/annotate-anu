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

export function Radio({ name, checked, disabled, title, detail, note, onChange }: RadioProps) {
  return (
    <label className={cn('flex items-start gap-[11px] rounded-lg px-[11px] py-[7px] transition-colors', checked ? 'bg-brand-50' : !disabled && 'hover:bg-gray-50', disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer')}>
      <input type="radio" name={name} checked={checked} disabled={disabled} onChange={onChange} className="mt-0.5 size-4 shrink-0 accent-brand-600" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium leading-[18px] text-gray-900">{title}</span>
        <span className="block text-xs leading-[18px] text-gray-600">{detail}</span>
      </span>
      {note !== undefined && <span className="self-center text-xs tabular-nums text-gray-600">{note}</span>}
    </label>
  )
}
