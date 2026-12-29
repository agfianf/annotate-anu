import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { AlertTriangle, Check, ChevronDown, Info, Loader2 } from '@/components/ui/icons'
import { ProgressBar } from '@/components/ui/ProgressBar'
import { contentText, notesOf, projectStateText, type Note } from '@/lib/cvat-import'
import type { ImportedProject } from '@/lib/cvat-import-client'
import { cn } from '@/lib/utils'

const NAMES_SHOWN = 8

function NoteLine({ text, isWarning, names = [], count = names.length }: Note) {
  const [isAll, setIsAll] = useState(false)
  const shown = isAll ? names : names.slice(0, NAMES_SHOWN)
  const more = `and ${(count - shown.length).toLocaleString()} more`
  const Icon = isWarning ? AlertTriangle : Info
  return (
    <li className="flex gap-2 text-[13px] leading-5 text-gray-700">
      <Icon className={cn('mt-0.5 size-4 shrink-0', isWarning ? 'text-amber-600' : 'text-gray-500')} />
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
export function ImportRow({ project, isCheck }: { project: ImportedProject; isCheck: boolean }) {
  const { name, state, step, done, total, message, report, project_id: here } = project
  const [isOpen, setIsOpen] = useState(false)
  const notes = notesOf(project, isCheck)
  const warnings = notes.filter(({ isWarning }) => isWarning).length
  const isWorking = state === 'working'
  const isGood = state === 'checked' || state === 'imported'

  return (
    <li className="px-4 py-3">
      <div className="flex items-center gap-3">
        <span className="flex size-5 shrink-0 items-center justify-center">
          {isWorking ? <Loader2 className="size-4 animate-spin text-brand-600 motion-reduce:animate-none" /> : state === 'failed' ? <AlertTriangle className="size-4 text-red-600" /> : isGood ? <Check className="size-4 text-brand-600" /> : <span aria-hidden="true" className="size-1.5 rounded-full bg-gray-400" />}
        </span>
        <div className="min-w-0 flex-1">
          <p title={name} className="truncate text-sm font-medium leading-5 text-gray-900">
            {here !== null ? (
              <Link to="/dashboard/projects/$projectId" params={{ projectId: String(here) }} className="hover:text-brand-700 hover:underline">
                {name}
              </Link>
            ) : (
              name
            )}
          </p>
          {report && isGood && <p className="truncate text-xs leading-4 tabular-nums text-gray-600">{contentText(report)}</p>}
          {message && <p className="mt-0.5 break-words text-[13px] leading-5 text-red-700">{message}</p>}
        </div>
        {notes.length > 0 && (
          <button type="button" onClick={() => setIsOpen(!isOpen)} aria-expanded={isOpen} className="flex h-8 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium text-gray-700 transition-colors hover:bg-tint/5">
            {warnings > 0 && <AlertTriangle className="size-3.5 text-amber-600" />}
            {notes.length === 1 ? '1 note' : `${notes.length} notes`}
            <span className="sr-only"> on {name}</span>
            <ChevronDown className={cn('size-3.5 transition-transform duration-150 motion-reduce:transition-none', isOpen && 'rotate-180')} />
          </button>
        )}
        <span className={cn('shrink-0 text-right text-xs tabular-nums sm:w-44', isWorking ? 'font-medium text-gray-900' : 'text-gray-600')}>{projectStateText(project, isCheck)}</span>
      </div>
      {isWorking && step === 'pictures' && <ProgressBar done={done} total={total} className="ml-8 mt-2" />}
      {isOpen && notes.length > 0 && (
        <ul className="ml-8 mt-2 space-y-1.5">
          {notes.map((note) => (
            <NoteLine key={note.text} {...note} />
          ))}
        </ul>
      )}
    </li>
  )
}
