import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { SearchField } from '@/components/ui/SearchField'
import { SoftTag } from '@/components/ui/SoftTag'
import type { ProjectDetail } from '@/lib/api-client'

interface LabelsChoiceProps {
  labels: ProjectDetail['labels']
  /** All when left out. */
  chosen: string[] | undefined
  onChange: (chosen: string[] | undefined) => void
}

const SHOWN = 8

export function LabelsChoice({ labels, chosen, onChange }: LabelsChoiceProps) {
  const [isOpen, setIsOpen] = useState(false)
  const [text, setText] = useState('')
  const inIt = new Set(chosen ?? labels.map(({ id }) => id))
  const kept = labels.filter(({ id }) => inIt.has(id))
  const listed = labels.filter(({ name }) => name.toLowerCase().includes(text.trim().toLowerCase()))
  // A version always has a label in it, so the last one cannot go
  const set = (ids: Set<string>) => ids.size > 0 && onChange(ids.size === labels.length ? undefined : labels.filter(({ id }) => ids.has(id)).map(({ id }) => id))
  const toggle = (id: string) => {
    const next = new Set(inIt)
    if (!next.delete(id)) next.add(id)
    set(next)
  }

  return (
    <>
      <div className="flex items-center gap-3">
        <h2 className="type-name text-gray-900">Which labels?</h2>
        <span className="type-figure text-gray-600">{chosen ? `${kept.length.toLocaleString()} / ${labels.length.toLocaleString()}` : `all ${labels.length.toLocaleString()}`}</span>
        {labels.length > 1 && (
          <Button type="button" variant="outline" size="sm" className="ml-auto" aria-expanded={isOpen} aria-label={isOpen ? 'Done with the labels' : 'Change the labels'} onClick={() => setIsOpen(!isOpen)}>
            {isOpen ? 'Done' : 'Change'}
          </Button>
        )}
      </div>
      {!isOpen && (
        <span className="mt-2 flex flex-wrap items-center gap-1.5">
          {kept.slice(0, SHOWN).map(({ id, name, color }) => (
            <SoftTag key={id} name={name} color={color} title={name} className="max-w-40" />
          ))}
          {kept.length > SHOWN && <span className="text-xs text-gray-600">and {(kept.length - SHOWN).toLocaleString()} more</span>}
        </span>
      )}
      {isOpen && (
        <div className="mt-3">
          {labels.length > SHOWN && <SearchField label="Find a label" value={text} onChange={setText} className="mb-3 block w-full" />}
          <ul className="max-h-60 divide-y divide-rule overflow-y-auto border-y border-rule">
            {listed.map(({ id, name, color }) => (
              <li key={id}>
                <label className="flex h-10 cursor-pointer items-center gap-3 pr-3 transition-colors hover:bg-band">
                  <input type="checkbox" checked={inIt.has(id)} disabled={inIt.size === 1 && inIt.has(id)} onChange={() => toggle(id)} className="size-4 shrink-0 accent-brand-600" />
                  <SoftTag name={name} color={color} title={name} className="min-w-0" />
                </label>
              </li>
            ))}
            {listed.length === 0 && <li className="py-2.5 text-sm text-gray-600">No label with that name</li>}
          </ul>
          {chosen && (
            <button type="button" onClick={() => onChange(undefined)} className="mt-3 rounded-xs text-sm font-medium text-brand-700 hover:underline">
              Take all of them
            </button>
          )}
        </div>
      )}
    </>
  )
}
