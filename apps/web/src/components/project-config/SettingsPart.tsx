import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import toast from 'react-hot-toast'
import { Button } from '@/components/ui/button'
import { projectsApi } from '@/lib/api-client'
import { describeError } from '@/lib/api-error'
import { byomClient } from '@/lib/byom-client'
import { projectQuery } from '@/lib/queries'
import type { PartProps } from './types'
import { useEdits } from './useEdits'

const isSameSet = (a: string[], b: string[]) => a.length === b.length && a.every((item) => b.includes(item))
const toggled = (list: string[], id: string) => (list.includes(id) ? list.filter((item) => item !== id) : [...list, id])

function ModelRow({ checked, onChange, name, detail, state }: { checked: boolean; onChange: () => void; name: string; detail?: string | null; state: string }) {
  return (
    <label className="flex min-h-[61px] cursor-pointer items-center gap-[11px] border-b border-gray-200 px-4 py-[11px] last:border-b-0 has-enabled:hover:bg-gray-50 has-disabled:cursor-default">
      <input type="checkbox" checked={checked} onChange={onChange} className="size-4 shrink-0 accent-brand-600" />
      <span className="min-w-0 flex-1">
        <span title={name} className="block truncate text-sm font-medium leading-5 text-gray-900">
          {name}
        </span>
        {detail && (
          <span title={detail} className="line-clamp-2 text-xs text-gray-600">
            {detail}
          </span>
        )}
      </span>
      <span className="shrink-0 text-xs text-gray-600">{state}</span>
    </label>
  )
}

export function SettingsPart({ project, onDraft, onChanged }: PartProps) {
  const queryClient = useQueryClient()
  const canEdit = project.user_role === 'owner' || project.user_role === 'maintainer'
  // Only what was changed here, so that a change by somebody else is not taken for one.
  const { edits, setEdits, isSaving, running, send } = useEdits<{ name?: string; description?: string; models?: string[] }>()
  const [error, setError] = useState<string | null>(null)
  const page = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  const registered = useQuery({
    queryKey: ['byom-models', 'all'],
    queryFn: () => byomClient.listModels(false).then(({ models: list }) => list),
  })

  const saved = { name: project.name, description: project.description ?? '', models: project.allowed_model_ids ?? [] }
  const { name, description, models } = { ...saved, ...edits }
  const isChanged = { name: name.trim() !== saved.name, description: description.trim() !== saved.description, models: !isSameSet(models, saved.models) }
  const changeCount = Object.values(isChanged).filter(Boolean).length
  // A model that was switched off stays listed while the project names it, so that it can be unticked. The same goes for one that was removed.
  const listed = registered.data?.filter((model) => model.is_active || models.includes(model.id) || saved.models.includes(model.id))
  const goneIds = registered.data ? saved.models.filter((id) => id !== 'sam3' && !registered.data.some((model) => model.id === id)) : []

  const edit = (change: typeof edits) => {
    setEdits((before) => ({ ...before, ...change }))
    setError(null)
  }
  /** The bar with the buttons goes away once nothing is left to save, and a focus in it would be lost. */
  const leaveBar = () => {
    if (bar.current?.contains(document.activeElement)) page.current?.focus({ preventScroll: true })
  }
  const toggle = (id: string) => () => edit({ models: toggled(models, id) })

  const save = async (): Promise<boolean> => {
    if (running.current) return running.current
    if (!name.trim()) {
      setError('A project needs a name.')
      document.getElementById('project-name')?.focus()
      return false
    }
    setError(null)
    // Only what was changed here: somebody else can have changed the rest since this page was loaded.
    const values = { ...(isChanged.name && { name: name.trim() }), ...(isChanged.description && { description: description.trim() }), ...(isChanged.models && { allowed_model_ids: models.length > 0 ? models : null }) }
    const store = async () => {
      await projectsApi.update(String(project.id), values)
      queryClient.setQueryData(projectQuery(project.id).queryKey, (old) => old && { ...old, ...values })
      leaveBar()
      toast.success('Settings saved')
      onChanged()
      // The project list and the overview show the name and the description too.
      void queryClient.invalidateQueries({ queryKey: ['projects'] })
      void queryClient.invalidateQueries({ queryKey: ['my-work'] })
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

  const fieldLabel = 'mb-1.5 block text-[13px] font-medium leading-[18px] text-gray-700'
  return (
    <form onSubmit={submit} noValidate className="flex min-w-0 flex-1 flex-col bg-white">
      <div ref={page} tabIndex={-1} className="min-h-0 flex-1 outline-none lg:overflow-y-auto">
        <fieldset disabled={!canEdit} className="max-w-[680px] min-w-0 px-4 py-5 sm:px-7 sm:py-[26px]">
          <label htmlFor="project-name" className={fieldLabel}>
            Name
          </label>
          <input
            id="project-name"
            className="field h-[38px] !px-[11px] !py-0 text-sm"
            maxLength={255}
            required
            aria-invalid={(!!error && !name.trim()) || undefined}
            aria-describedby={error ? 'settings-error' : undefined}
            value={name}
            onChange={(event) => edit({ name: event.target.value })}
          />
          <label htmlFor="project-description" className={`mt-[18px] ${fieldLabel}`}>
            Description
          </label>
          <textarea id="project-description" className="field block min-h-[84px] resize-none !px-[11px] text-sm leading-5 [field-sizing:content]" rows={3} value={description} onChange={(event) => edit({ description: event.target.value })} />
          <fieldset className="mt-7 min-w-0">
            <legend className="text-sm font-semibold leading-5 text-gray-900">Models people may use</legend>
            <p className="mb-2.5 mt-0.5 text-xs text-gray-600">{canEdit ? 'Only the ticked models show up while annotating. Tick none to allow all of them.' : models.length === 0 ? 'None is ticked, so every model may be used.' : 'Only the ticked models show up while annotating.'}</p>
            <div className="overflow-hidden rounded-[10px] border border-gray-200">
              <ModelRow checked={models.includes('sam3')} onChange={toggle('sam3')} name="SAM3" detail="Finds and outlines anything you describe" state="Built in" />
              {listed?.map((model) => (
                <ModelRow key={model.id} checked={models.includes(model.id)} onChange={toggle(model.id)} name={model.name} detail={model.description} state={!model.is_active ? 'Switched off' : model.is_healthy ? 'Ready' : 'Does not answer'} />
              ))}
              {goneIds.map((id) => (
                <ModelRow key={id} checked={models.includes(id)} onChange={toggle(id)} name="A model that is no longer there" detail={id} state="Removed" />
              ))}
              {registered.isPending && (
                <div role="status" aria-label="Loading your own models" className="flex h-[61px] items-center gap-[11px] px-4">
                  <span className="skeleton size-4 rounded" />
                  <span className="skeleton h-4 w-40" />
                </div>
              )}
            </div>
            {registered.isError && (
              <p className="mt-2 text-sm text-amber-800">
                Your own models could not be loaded.{' '}
                <button type="button" className="font-medium underline" onClick={() => void registered.refetch()}>
                  Try again
                </button>
              </p>
            )}
          </fieldset>
        </fieldset>
      </div>
      {canEdit && (changeCount > 0 || error) && (
        <div ref={bar} className="sticky bottom-0 flex min-h-[60px] shrink-0 flex-wrap items-center gap-2 border-t border-gray-200 bg-white py-2 pl-3 pr-[18px]">
          <p id="settings-error" role={error ? 'alert' : 'status'} className={error ? 'text-sm text-red-700' : 'text-sm text-gray-600'}>
            {error ?? 'You have changes that are not saved'}
          </p>
          <span className="ml-auto flex gap-2">
            <Button type="button" variant="outline" className="h-9 px-[13px]" onClick={undo} disabled={isSaving}>
              Undo changes
            </Button>
            <Button type="submit" className="h-9 px-[13px]" isLoading={isSaving}>
              Save
            </Button>
          </span>
        </div>
      )}
    </form>
  )
}
