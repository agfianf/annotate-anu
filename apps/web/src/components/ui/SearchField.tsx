import type { Ref } from 'react'
import { Search } from '@/components/ui/icons'
import { cn } from '@/lib/utils'

interface SearchFieldProps {
  label: string
  value: string
  onChange: (value: string) => void
  /** What stands in the empty field, if that is not the label. */
  placeholder?: string
  ref?: Ref<HTMLInputElement>
  /** For its place and width. */
  className?: string
}

/** The search above a list. */
export function SearchField({ label, value, onChange, placeholder = label, ref, className }: SearchFieldProps) {
  return (
    <label className={cn('relative min-w-36 shrink-0', className ?? '@max-[520px]:w-full @min-[520px]:w-60')}>
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-gray-500" />
      <input
        ref={ref}
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          // Escape empties the field first, and only then closes the panel.
          if (event.key !== 'Escape' || !value) return
          event.preventDefault()
          onChange('')
        }}
        className="field h-9 !py-0 !pl-[38px]"
      />
    </label>
  )
}
