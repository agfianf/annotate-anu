import { Search, X } from '@/components/ui/icons'

interface ListSearchProps {
  value: string
  onChange: (value: string) => void
  /** How many lines are left, while something is typed. */
  found?: number
}

/** Narrows the list down. What is on the image stays as it is. */
export function ListSearch({ value, onChange, found }: ListSearchProps) {
  return (
    <div className="relative">
      <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-500 pointer-events-none" />
      <input
        type="text" value={value} onChange={event => onChange(event.target.value)} aria-label="Search the annotations" title="Also: ai, manual, tiny" placeholder="Search by label, type or number"
        onKeyDown={event => {
          if (event.key !== 'Escape') return
          // Escape would clear the selection on the canvas as well
          event.stopPropagation()
          if (value) onChange('')
          else event.currentTarget.blur()
        }}
        className="w-full h-8 pl-7 pr-20 text-xs text-gray-900 bg-(--field) border border-(--control-line) rounded-xs placeholder:text-gray-500 focus:outline-none focus:border-brand-600 focus:ring-1 focus:ring-brand-600"
      />
      {value && (
        <span className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center gap-1 text-xs text-gray-600 tabular-nums">
          <span role="status">{found} found</span>
          <button type="button" onClick={() => onChange('')} aria-label="Clear the search" title="Clear the search" className="p-1 rounded-xs hover:bg-band hover:text-gray-900"><X className="w-3 h-3" /></button>
        </span>
      )}
    </div>
  )
}
