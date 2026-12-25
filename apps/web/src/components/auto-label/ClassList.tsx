import { useMemo, useState } from 'react'
import { SearchField } from '@/components/explore/toolbar/SearchField'
import { ArrowRight } from '@/components/ui/icons'
import { ListGroup } from '@/components/ui/ListGroup'
import { matchingClasses, type ClassLabels } from '@/lib/auto-label'
import { labelNamed } from '@/lib/text-prompt'
import { cn } from '@/lib/utils'
import { LabelPicker, type ProjectLabels } from './LabelPicker'

interface ClassListProps {
  classes: string[]
  chosen: ClassLabels
  labels: ProjectLabels
  /** Many of them: they scroll by themselves, in the room that is left. */
  isCompact: boolean
  onChange: (chosen: ClassLabels) => void
}

/** What a model was trained on, and the label each of it becomes. A class keeps its place while it is ticked and unticked. */
export function ClassList({ classes, chosen, labels, isCompact, onChange }: ClassListProps) {
  const [text, setText] = useState('')
  const [atFirst] = useState(() => new Set(Object.keys(chosen).length > 0 ? Object.keys(chosen) : Object.keys(matchingClasses(classes, labels))))
  const sorted = useMemo(() => [...classes].sort((a, b) => a.localeCompare(b)), [classes])
  const shown = sorted.filter((name) => name.toLowerCase().includes(text.trim().toLowerCase()))
  const used = Object.keys(chosen).length

  const toggle = (name: string, isOn: boolean) => {
    const others = Object.fromEntries(Object.entries(chosen).filter(([other]) => other !== name))
    onChange(isOn ? { ...others, [name]: labelNamed(labels, name)?.id ?? '' } : others)
  }
  const row = (name: string) => (
    <li key={name} className={cn('flex h-[42px] items-center gap-[11px] border-b border-gray-200 [contain-intrinsic-size:auto_42px] [content-visibility:auto]', isCompact && 'pl-5 pr-[22px]')}>
      <label className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-[11px] text-sm">
        <input type="checkbox" checked={name in chosen} onChange={(event) => toggle(name, event.target.checked)} className="size-4 shrink-0 accent-brand-600" />
        <span title={name} className={cn('truncate', name in chosen ? 'text-gray-900' : 'text-gray-600')}>{name}</span>
      </label>
      {name in chosen && (
        <>
          <ArrowRight className="size-[15px] shrink-0 text-gray-600" />
          <LabelPicker labels={labels} value={chosen[name] || undefined} of={name} onChange={(labelId) => onChange({ ...chosen, [name]: labelId })} />
        </>
      )}
    </li>
  )

  if (!isCompact) {
    return (
      <section className="mx-5 border-b border-gray-200 pb-3.5 pt-[15px]">
        <h2 className="mb-1 text-sm font-semibold leading-5 text-gray-900">What becomes a label</h2>
        <ul className="[&>li:last-child]:border-0">{sorted.map(row)}</ul>
      </section>
    )
  }
  const first = shown.filter((name) => atFirst.has(name))
  const rest = shown.filter((name) => !atFirst.has(name))
  return (
    <section aria-label="What becomes a label" className="@container flex min-h-0 flex-col lg:flex-1">
      <div className="shrink-0 px-5 pb-2 pt-[15px]">
        <h2 className="mb-[7px] text-sm font-semibold leading-5 text-gray-900">What becomes a label</h2>
        <div className="flex items-center gap-2">
          <SearchField label="Find a class" placeholder="Find a class" value={text} onChange={setText} className="min-w-0 flex-1 [&_input]:h-9 [&_input]:!py-0" />
          <span role="status" className="ml-auto whitespace-nowrap text-xs tabular-nums text-gray-600">{used} of {classes.length.toLocaleString()} used</span>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto max-lg:max-h-[420px]">
        {first.length > 0 && <ListGroup title="Same name as a label" count={first.length}><ul>{first.map(row)}</ul></ListGroup>}
        {rest.length > 0 && <ListGroup title={atFirst.size > 0 ? 'The others' : 'All classes'} count={rest.length}><ul>{rest.map(row)}</ul></ListGroup>}
        {shown.length === 0 && <p className="border-t border-gray-200 px-5 py-6 text-center text-sm text-gray-600">No class with “{text.trim()}”</p>}
      </div>
    </section>
  )
}
