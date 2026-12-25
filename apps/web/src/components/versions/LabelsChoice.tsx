import { useState } from 'react'
import { Button } from '@/components/ui/button'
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
      <h2 className="mb-2 text-sm font-semibold leading-5 text-gray-900">Which labels</h2>
      <div className="flex items-start gap-2">
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 pt-[5px]">
          {kept.slice(0, SHOWN).map(({ id, name, color }) => (
            <SoftTag key={id} name={name} color={color} title={name} className="max-w-40" />
          ))}
          <span className="text-[13px] tabular-nums text-gray-600">
            {kept.length > SHOWN && `and ${(kept.length - SHOWN).toLocaleString()} more, `}
            {chosen ? `${kept.length.toLocaleString()} of ${labels.length.toLocaleString()}` : `all ${labels.length.toLocaleString()}`}
          </span>
        </span>
        {labels.length > 1 && (
          <Button type="button" variant="outline" className="h-[30px] rounded-md px-2.5 text-[13px]" aria-expanded={isOpen} aria-label={isOpen ? 'Done with the labels' : 'Change the labels'} onClick={() => setIsOpen(!isOpen)}>
            {isOpen ? 'Done' : 'Change'}
          </Button>
        )}
      </div>
      {isOpen && (
        <div className="mt-2.5 overflow-hidden rounded-lg border border-gray-200">
          {labels.length > 8 && <input type="search" value={text} aria-label="Find a label" placeholder="Find a label" onChange={(event) => setText(event.target.value)} className="h-9 w-full border-b border-gray-200 bg-transparent px-3 text-sm text-gray-900 outline-none placeholder:text-gray-500 focus-visible:bg-brand-50" />}
          <ul className="max-h-[238px] overflow-y-auto">
            {listed.map(({ id, name, color }) => (
              <li key={id}>
                <label className="flex h-[34px] cursor-pointer items-center gap-2.5 px-3 hover:bg-gray-50">
                  <input type="checkbox" checked={inIt.has(id)} disabled={inIt.size === 1 && inIt.has(id)} onChange={() => toggle(id)} className="size-4 shrink-0 accent-brand-600" />
                  <SoftTag name={name} color={color} title={name} className="min-w-0" />
                </label>
              </li>
            ))}
            {listed.length === 0 && <li className="px-3 py-2.5 text-xs text-gray-600">No label with that name</li>}
          </ul>
          {chosen && (
            <button type="button" onClick={() => onChange(undefined)} className="h-9 w-full border-t border-gray-200 text-[13px] font-medium text-brand-700 hover:bg-gray-50">
              Take all of them
            </button>
          )}
        </div>
      )}
    </>
  )
}
