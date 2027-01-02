import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import toast from 'react-hot-toast'
import { Button } from '@/components/ui/button'
import { projectsApi } from '@/lib/api-client'
import { describeError } from '@/lib/api-error'
import { projectQuery } from '@/lib/queries'
import type { PartProps } from './types'
import { useEdits } from './useEdits'

/** A part of the form: its name on the left and its fields next to it, or below it where there is no room. */
function Section({ id, title, note, children }: { id: string; title: string; note?: string; children: ReactNode }) {
  return (
    <div role="group" aria-labelledby={id} className="grid gap-x-8 gap-y-4 border-b border-rule px-4 py-6 last:border-b-0 sm:px-6 @min-[820px]:grid-cols-[240px_minmax(0,640px)]">
      <div>
        <h2 id={id} className="type-finding text-gray-900">
          {title}
        </h2>
        {note && <p className="mt-1.5 max-w-prose text-sm text-gray-600">{note}</p>}
      </div>
      <div className="min-w-0 max-w-[640px]">{children}</div>
    </div>
  )
}

export function SettingsPart({ project, onDraft, onChanged }: PartProps) {
  const queryClient = useQueryClient()
  const canEdit = project.user_role === 'owner' || project.user_role === 'maintainer'
  // Only what was changed here, so that a change by somebody else is not taken for one.
  const { edits, setEdits, isSaving, running, send } = useEdits<{ name?: string; description?: string }>()
  const [error, setError] = useState<string | null>(null)
  const page = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLDivElement>(null)

  const saved = { name: project.name, description: project.description ?? '' }
  const { name, description } = { ...saved, ...edits }
  const isChanged = { name: name.trim() !== saved.name, description: description.trim() !== saved.description }
  const changeCount = Object.values(isChanged).filter(Boolean).length

  const edit = (change: typeof edits) => {
    setEdits((before) => ({ ...before, ...change }))
    setError(null)
  }
  /** The bar with the buttons goes away once nothing is left to save, and a focus in it would be lost. */
  const leaveBar = () => {
    if (bar.current?.contains(document.activeElement)) page.current?.focus({ preventScroll: true })
  }

  const save = async (): Promise<boolean> => {
    if (running.current) return running.current
    if (!name.trim()) {
      setError('A project needs a name.')
      document.getElementById('project-name')?.focus()
      return false
    }
    setError(null)
    // Only what was changed here: somebody else can have changed the rest since this page was loaded.
    const values = { ...(isChanged.name && { name: name.trim() }), ...(isChanged.description && { description: description.trim() }) }
    const store = async () => {
      await projectsApi.update(String(project.id), values)
      queryClient.setQueryData(projectQuery(project.id).queryKey, (old) => old && { ...old, ...values })
      leaveBar()
      toast.success('Settings saved')
      onChanged()
      // The project list, the overview and the jobs on the home page show the name too.
      void queryClient.invalidateQueries({ queryKey: ['projects'] })
    }
    return send(store, (err) => setError(describeError(err)))
  }

  // With every render, so that it always holds what was typed last.
  useEffect(() => onDraft(canEdit && (changeCount > 0 || isSaving) ? { count: Math.max(1, changeCount), save, running: running.current } : null))
  useEffect(() => () => onDraft(null), [onDraft])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (changeCount > 0) void save()
  }

  const undo = () => {
    setEdits({})
    setError(null)
    leaveBar()
  }

  const fieldLabel = 'mb-1.5 block text-sm font-medium text-gray-800'
  return (
    <form onSubmit={submit} noValidate className="flex min-w-0 flex-1 flex-col bg-white">
      <div ref={page} tabIndex={-1} className="@container min-h-0 flex-1 outline-none lg:overflow-y-auto">
        <fieldset disabled={!canEdit} className="min-w-0">
          <Section id="settings-about" title="About the project">
            <label htmlFor="project-name" className={fieldLabel}>
              Name
            </label>
            <input
              id="project-name"
              className="field"
              maxLength={255}
              required
              aria-invalid={(!!error && !name.trim()) || undefined}
              aria-describedby={error ? 'settings-error' : undefined}
              value={name}
              onChange={(event) => edit({ name: event.target.value })}
            />
            <label htmlFor="project-description" className={`mt-5 ${fieldLabel}`}>
              Description
            </label>
            <textarea id="project-description" className="field block min-h-[84px] resize-none leading-5 [field-sizing:content]" rows={3} value={description} onChange={(event) => edit({ description: event.target.value })} />
          </Section>
        </fieldset>
      </div>
      {canEdit && (changeCount > 0 || error) && (
        <div ref={bar} className="sticky bottom-0 flex min-h-[60px] shrink-0 flex-wrap items-center gap-2 border-t border-rule bg-white px-4 py-2 sm:px-6">
          <p id="settings-error" role={error ? 'alert' : 'status'} className={error ? 'text-sm text-red-700' : 'text-sm text-gray-600'}>
            {error ?? 'You have changes that are not saved'}
          </p>
          <span className="ml-auto flex gap-2">
            <Button type="button" variant="outline" onClick={undo} disabled={isSaving}>
              Undo changes
            </Button>
            <Button type="submit" isLoading={isSaving}>
              Save
            </Button>
          </span>
        </div>
      )}
    </form>
  )
}
