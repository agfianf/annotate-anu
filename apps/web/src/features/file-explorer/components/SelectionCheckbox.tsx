import { memo } from 'react'
import { Check, Minus } from '@/components/ui/icons'
import type { SelectionState } from '../types'

interface SelectionCheckboxProps {
  state: SelectionState
  onChange: (checked: boolean) => void
  className?: string
  label: string
}

export const SelectionCheckbox = memo(function SelectionCheckbox({
  state,
  onChange,
  className = '',
  label,
}: SelectionCheckboxProps) {
  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation()
    onChange(state !== 'full')
  }

  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={state === 'full' ? true : state === 'partial' ? 'mixed' : false}
      aria-label={label}
      onClick={handleClick}
      className={`
        relative h-4 w-4 shrink-0 rounded border flex after:absolute after:-inset-1.5 after:content-[''] items-center justify-center
        transition-colors duration-150
        ${
          state === 'full'
            ? 'bg-emerald-600 border-emerald-600 text-white'
            : state === 'partial'
              ? 'bg-emerald-100 border-emerald-600 text-emerald-600'
              : 'bg-white border-gray-400 hover:border-emerald-600'
        }
        ${className}
      `}
    >
      {state === 'full' && <Check className="w-3 h-3" />}
      {state === 'partial' && <Minus className="w-3 h-3" />}
    </button>
  )
})
