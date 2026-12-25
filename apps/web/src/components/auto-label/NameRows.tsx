import { useRef } from 'react'
import { ArrowRight, Plus, X } from '@/components/ui/icons'
import { Button } from '@/components/ui/button'
import { renamed, type NameRow } from '@/lib/auto-label'
import { LabelPicker, type ProjectLabels } from './LabelPicker'

/** The server takes no more, because a model looks at every image once for each. */
const MOST = 50

interface NameRowsProps {
  rows: NameRow[]
  /** Those that ask for something a line above asks for already. */
  doubles: Set<number>
  labels: ProjectLabels
  onChange: (rows: NameRow[]) => void
}

export function NameRows({ rows, doubles, labels, onChange }: NameRowsProps) {
  const list = useRef<HTMLUListElement>(null)
  const add = () => {
    onChange([...rows, { key: Math.max(-1, ...rows.map(({ key }) => key)) + 1, name: '', labelId: '' }])
    setTimeout(() => list.current?.querySelector<HTMLInputElement>('li:last-child input')?.focus())
  }
  return (
    <>
      <ul ref={list} className="space-y-2">
        {rows.map((row, i) => {
          const isDouble = doubles.has(row.key)
          return (
            <li key={row.key}>
              <div className="flex items-center gap-2">
                <input
                  value={row.name}
                  maxLength={200}
                  aria-label={`What to look for, ${i + 1}`}
                  aria-invalid={isDouble || undefined}
                  placeholder="car, red helmet"
                  onChange={(event) => onChange(rows.map((other) => (other === row ? renamed(row, event.target.value, labels) : other)))}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                    // Not the start of the run
                    event.preventDefault()
                    if (row.name.trim() && i === rows.length - 1 && rows.length < MOST) add()
                  }}
                  className="field h-[34px] min-w-0 flex-1 !px-[11px] !py-0 text-sm"
                />
                <ArrowRight className="size-[15px] shrink-0 text-gray-600" />
                <LabelPicker labels={labels} value={row.labelId || undefined} of={row.name || `line ${i + 1}`} onChange={(labelId) => onChange(rows.map((other) => (other === row ? { ...row, labelId } : other)))} />
                <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" aria-label={`Remove ${row.name || `line ${i + 1}`}`} title="Remove" onClick={() => onChange(rows.filter((other) => other !== row))}>
                  <X />
                </Button>
              </div>
              {isDouble && <p className="mt-1 text-xs text-red-700">This name is there already</p>}
            </li>
          )
        })}
      </ul>
      {rows.length < MOST && (
        <button type="button" onClick={add} className="mt-1.5 flex h-8 items-center gap-1.5 rounded-md text-sm font-medium text-brand-700 transition-colors hover:text-brand-900">
          <Plus className="size-[15px]" />
          Add a name
        </button>
      )}
    </>
  )
}
