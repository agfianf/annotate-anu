import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { buttonVariants } from '@/components/ui/button-variants'
import { ChevronDown } from '@/components/ui/icons'
import { ProgressLine } from '@/components/ui/ProgressBar'
import { contentText, notesOf, projectStateText, type Note } from '@/lib/cvat-import'
import type { ImportedProject } from '@/lib/cvat-import-client'
import { cn } from '@/lib/utils'
import { importGrid } from './import-grid'
import { StateDot } from './StateDot'

const NAMES_SHOWN = 8

function NoteLine({ text, isWarning, names = [], count = names.length }: Note) {
  const [isAll, setIsAll] = useState(false)
  const shown = isAll ? names : names.slice(0, NAMES_SHOWN)
  const more = `and ${(count - shown.length).toLocaleString()} more`
  return (
    <li className="flex gap-2 text-sm text-gray-700">
      <span aria-hidden="true" className={cn('mt-1.5 size-2 shrink-0 rounded-full', isWarning ? 'bg-amber-500' : 'bg-gray-400')} />
      <span className="min-w-0">
        {text}
        {names.length > 0 && (
          <span className="block break-words text-xs leading-5 text-gray-600">
            {shown.join(', ')}{' '}
            {names.length > shown.length ? (
              <button type="button" onClick={() => setIsAll(true)} className="font-medium text-brand-700 hover:underline">
                {more}
              </button>
            ) : (
              count > shown.length && more
            )}
          </span>
        )}
      </span>
    </li>
  )
}

/** One project of a check or an import: how far it is, what comes over, and what to know about it. */
export function ImportRow({ project, isCheck, isLive }: { project: ImportedProject; isCheck: boolean; isLive: boolean }) {
  const { name, state, step, done, total, message, report, project_id: here } = project
  const [isOpen, setIsOpen] = useState(false)
  const notes = notesOf(project, isCheck)
  const hasWarning = notes.some(({ isWarning }) => isWarning)
  const isDownloading = state === 'working' && step === 'pictures'

  return (
    <li className="border-b border-rule px-4 py-3 transition-colors hover:bg-band sm:px-6">
      <div className={cn(importGrid(isLive), 'min-h-9 items-center')}>
        <div className="min-w-0 max-md:col-start-1">
          <p title={name} className="type-name truncate text-gray-900">
            {name}
          </p>
          {report && (state === 'checked' || state === 'imported') && <p className="truncate text-xs text-gray-600">{contentText(report)}</p>}
          {message && <p className="break-words text-sm text-red-700">{message}</p>}
        </div>
        <StateDot state={state} text={isDownloading ? 'Downloading' : projectStateText(project, isCheck)} className="max-md:col-start-1" />
        {isLive && <div className="max-md:col-start-1 max-md:empty:hidden">{isDownloading && <ProgressLine done={done} total={total} />}</div>}
        <div className="max-md:col-start-1 max-md:empty:hidden">
          {notes.length > 0 && (
            <button type="button" onClick={() => setIsOpen(!isOpen)} aria-expanded={isOpen} className="-ml-2 flex h-8 items-center gap-1.5 whitespace-nowrap rounded-xs px-2 text-sm text-gray-700 transition-colors hover:bg-tint/5 hover:text-gray-900">
              {hasWarning && <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-amber-500" />}
              {notes.length === 1 ? '1 note' : `${notes.length} notes`}
              <span className="sr-only"> on {name}</span>
              <ChevronDown className={cn('size-3.5 transition-transform duration-150 motion-reduce:transition-none', isOpen && 'rotate-180')} />
            </button>
          )}
        </div>
        {here !== null && (
          <Link
            to="/dashboard/projects/$projectId"
            params={{ projectId: String(here) }}
            aria-label={`Open ${name}`}
            className={cn(buttonVariants({ variant: 'open', size: 'sm' }), 'max-md:col-start-2 max-md:row-span-2 max-md:row-start-1')}
          >
            Open
          </Link>
        )}
      </div>
      {isOpen && notes.length > 0 && (
        <ul className="max-w-3xl space-y-1.5 pb-1 pt-3">
          {notes.map((note) => (
            <NoteLine key={note.text} {...note} />
          ))}
        </ul>
      )}
    </li>
  )
}
