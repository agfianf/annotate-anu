import { useId, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent } from 'react'
import { Floating } from '@/components/ui/Floating'
import { ChevronDown } from '@/components/ui/icons'
import { OptionList } from '@/components/ui/OptionList'
import { triggerClass } from '@/components/ui/dropdown-class'
import { LONG_LIST, type Option } from '@/lib/options'
import { cn } from '@/lib/utils'

interface ChoiceProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'value' | 'onChange' | 'children' | 'type'> {
  /** For screen readers, or in sight with `isField`. */
  label: string
  value: string
  onChange: (value: string) => void
  options: readonly Option[]
  /** As a field of a form: as wide as its place, with the label above it. */
  isField?: boolean
  /** As wide as its place, without a label in sight. */
  isWide?: boolean
  /** 28 px, for the narrow panels of the annotation page. */
  isSmall?: boolean
  /** While nothing is chosen. */
  placeholder?: string
  /** What its search looks for, such as “Find a label”. Labels, people and tags always have one, other lists from 8 options on. */
  search?: string
  /** When there is nothing to choose from. */
  empty?: string
}

/** One of several, for every place where a form or a bar has a list to choose from. There is no `<select>` in the app. */
export function Choice({ label, value, onChange, options, isField = false, isWide = isField, isSmall, placeholder = 'Choose', search, empty, className, id, disabled, onKeyDown, ...rest }: ChoiceProps) {
  const ownId = useId()
  const buttonId = id ?? ownId
  const listId = `${ownId}-list`
  const button = useRef<HTMLButtonElement>(null)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const chosen = options.find((option) => option.value === value)
  const close = () => setAnchor(null)
  const isOpen = anchor !== null && !disabled

  const onKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    onKeyDown?.(event)
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    event.stopPropagation()
    setAnchor(button.current)
  }

  const trigger = (
    <>
      <button
        {...rest}
        ref={button}
        id={buttonId}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listId : undefined}
        aria-label={isField ? undefined : label}
        data-value={value}
        disabled={disabled}
        onKeyDown={onKey}
        onClick={() => setAnchor(anchor ? null : button.current)}
        className={cn(triggerClass({ isSmall, isOpen }), isWide ? 'w-full' : 'max-w-48', className)}
      >
        {chosen?.color !== undefined && <span aria-hidden="true" className="size-2.5 shrink-0" style={{ backgroundColor: chosen.color }} />}
        {chosen?.mark}
        <span className={cn('min-w-0 flex-1 truncate', !chosen && 'text-gray-600')} title={chosen?.name}>{chosen?.name ?? placeholder}</span>
        <ChevronDown className="size-3.5 shrink-0 text-gray-600" />
      </button>
      {isOpen && (
        <Floating anchor={anchor} onClose={close} isAsWide className="w-max min-w-40 max-w-90">
          <OptionList
            id={listId}
            label={label}
            options={options}
            chosen={value}
            search={search ?? (options.length >= LONG_LIST ? 'Find by name' : undefined)}
            empty={empty}
            onClose={close}
            onChoose={(next) => {
              close()
              if (next !== value) onChange(next)
            }}
          />
        </Floating>
      )}
    </>
  )
  if (!isField) return trigger
  return (
    <div>
      <label htmlFor={buttonId} className="mb-1.5 block text-sm font-medium text-gray-800">{label}</label>
      {trigger}
    </div>
  )
}
