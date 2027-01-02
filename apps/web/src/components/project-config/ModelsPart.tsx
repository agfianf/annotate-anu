import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useMemo } from 'react'
import toast from 'react-hot-toast'
import { StateDot, type StateTone } from '@/components/ui/StateDot'
import { asAvailable, SAM3_BUILTIN } from '@/hooks/useModelRegistry'
import { projectsApi } from '@/lib/api-client'
import { describeError } from '@/lib/api-error'
import { classesText, classLabelsOf, settable, shapeOf, type ModelSettings } from '@/lib/model-settings'
import { tagCategoriesQuery } from '@/lib/explore-queries'
import { questionsOf } from '@/lib/image-classes'
import { modelsQuery, projectQuery } from '@/lib/queries'
import { cn } from '@/lib/utils'
import type { AvailableModel } from '@/types/byom'
import { RowsSkeleton } from './ConfigSkeleton'
import { allowedAfter } from './config-logic'
import { ListBar, ListFrame, ListHead, RowName } from './ListParts'
import { ModelPanel } from './ModelPanel'
import { focusRow, onRowClicked, rowClass } from './rows'
import type { PartProps } from './types'

const COLUMNS = '@min-[520px]:grid-cols-[32px_minmax(0,1fr)_152px] @min-[720px]:grid-cols-[32px_minmax(0,1fr)_minmax(0,1fr)_152px]'

interface Row {
  id: string
  name: string
  detail?: string
  state: [StateTone, string]
  /** Missing for one that was removed. */
  model?: AvailableModel
  /** New ones come in with the others as long as all are allowed. */
  isOn: boolean
}

/** What was set for a model, in one line. */
function summary(model: AvailableModel, settings: ModelSettings, labels: PartProps['project']['labels'], questions: ReturnType<typeof questionsOf>): string {
  const can = settable(model)
  const classes = can.classes ? model.capabilities.classes ?? [] : []
  const question = can.question && questions.find(({ id }) => id === settings.question)
  const parts = [
    can.question && (question ? `answers ${question.name}` : 'answers are not kept yet'),
    classes.length > 0 && classesText(classes, classLabelsOf(classes, labels, settings)),
    settings.percent != null && `from ${settings.percent}%`,
    can.shape && settings.shape && (shapeOf(model, settings) === 'bbox' ? 'draws boxes' : 'draws outlines'),
  ].filter((part) => typeof part === 'string')
  const text = parts.join(', ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** Which models people may use in the project, and how. */
export function ModelsPart({ project, item, onChoose, onDraft, onChanged }: PartProps) {
  const queryClient = useQueryClient()
  const canEdit = project.user_role === 'owner' || project.user_role === 'maintainer'
  const registered = useQuery(modelsQuery)
  const { data: categories } = useQuery({ ...tagCategoriesQuery(String(project.id)), enabled: !!registered.data?.some(({ capabilities }) => capabilities?.supports_classification) })
  const questions = useMemo(() => questionsOf(categories ?? []), [categories])
  const allowed = project.allowed_model_ids?.length ? project.allowed_model_ids : null

  const rows = useMemo((): Row[] => {
    const isOn = (id: string) => !allowed || allowed.includes(id)
    const own = (registered.data ?? [])
      // One that was switched off stays listed while the project names it, so that it can be unticked
      .filter((model) => model.is_active || allowed?.includes(model.id))
      .map((model): Row => ({
        id: model.id, name: model.name, detail: model.description ?? undefined, model: asAvailable(model), isOn: isOn(model.id),
        state: !model.is_active ? ['quiet', 'Switched off'] : model.is_healthy ? ['good', 'Ready'] : ['bad', 'Does not answer'],
      }))
    const gone = registered.data ? (allowed ?? []).filter((id) => id !== SAM3_BUILTIN.id && !registered.data.some((model) => model.id === id)) : []
    return [
      { id: SAM3_BUILTIN.id, name: 'SAM3', detail: 'Finds and outlines anything you describe', model: SAM3_BUILTIN, isOn: isOn(SAM3_BUILTIN.id), state: ['good', 'Built in'] },
      ...own,
      ...gone.map((id): Row => ({ id, name: 'A model that is no longer there', detail: id, isOn: true, state: ['quiet', 'Removed'] })),
    ]
  }, [registered.data, allowed])

  const chosen = rows.find(({ id, model }) => id === item && model)?.model
  const close = useCallback(() => {
    focusRow(item)
    onChoose(undefined)
  }, [item, onChoose])

  const reload = () => {
    onChanged()
    // Jobs carry these settings with them
    void queryClient.invalidateQueries({ queryKey: ['job'] })
  }

  const { mutate: allow } = useMutation({
    // One after the other, so that the last choice is the one that stays.
    scope: { id: `allowed-models-${project.id}` },
    mutationFn: (ids: string[] | null) => projectsApi.update(project.id, { allowed_model_ids: ids }),
    onMutate: (ids) => queryClient.setQueryData(projectQuery(project.id).queryKey, (old) => old && { ...old, allowed_model_ids: ids }),
    onError: (error) => toast.error(describeError(error)),
    // Also after a failure, to show again what is true
    onSettled: reload,
  })
  const onIds = rows.filter(({ isOn }) => isOn).map(({ id }) => id)

  return (
    <>
      <ListFrame chosen={chosen?.id} onChoose={onChoose}>
        <ListBar>
          <p className="text-sm text-gray-600">
            {allowed ? 'People can use the ticked models. A new one has to be ticked here first.' : 'People can use every model, and new ones too.'}
          </p>
        </ListBar>
        <ListHead className={COLUMNS} columns={<><span /><span>Model</span><span className="@max-[720px]:hidden">In this project</span><span>State</span></>} />
        <ul aria-label="Models">
          {rows.map(({ id, name, detail, state: [tone, state], model, isOn }) => {
            const isChosen = id === chosen?.id
            const isLast = isOn && onIds.length === 1
            const settings = model && summary(model, project.model_settings[id] ?? {}, project.labels, questions)
            return (
              <li
                key={id}
                onClick={(event) => model && onRowClicked(event, () => onChoose(id))}
                className={cn(rowClass(isChosen), 'grid grid-cols-[32px_minmax(0,1fr)] items-center gap-y-1 [contain-intrinsic-size:auto_66px] @max-[520px]:py-3 @min-[520px]:min-h-[66px] @min-[520px]:py-2', !model && 'cursor-default', COLUMNS)}
              >
                <label className="flex h-full cursor-pointer items-center has-disabled:cursor-default" title={isLast && canEdit ? 'At least one has to stay' : undefined}>
                  <input
                    type="checkbox" checked={isOn} disabled={!canEdit || isLast || !registered.data} aria-label={`People may use ${name}`} className="size-4 accent-brand-600"
                    onChange={() => allow(allowedAfter(onIds, id, rows.filter(({ model }) => model).map(({ id }) => id)))}
                  />
                </label>
                <span className="min-w-0 pr-4">
                  {model ? (
                    <RowName id={id} isChosen={isChosen} title={name} className="type-name text-gray-900"><span className="truncate">{name}</span></RowName>
                  ) : (
                    <span className="type-name block truncate text-gray-600">{name}</span>
                  )}
                  {detail && <span title={detail} className="block truncate text-xs text-gray-600">{detail}</span>}
                </span>
                <span className="min-w-0 pr-4 text-sm text-gray-900 @max-[720px]:col-start-2 @max-[720px]:text-xs @max-[720px]:text-gray-600 @max-[720px]:empty:hidden">{settings}</span>
                <StateDot tone={tone} className="@max-[720px]:col-start-2 @min-[520px]:@max-[720px]:col-start-3 @min-[520px]:@max-[720px]:row-start-1">{state}</StateDot>
              </li>
            )
          })}
        </ul>
        {registered.isPending && <RowsSkeleton label="Loading your own models" rows={2} className="h-[66px]" />}
        {registered.isError && (
          <p className="px-4 py-3 text-sm text-amber-800 sm:px-6">
            Your own models could not be loaded.{' '}
            <button type="button" className="font-medium underline" onClick={() => void registered.refetch()}>Try again</button>
          </p>
        )}
      </ListFrame>
      {chosen && <ModelPanel key={chosen.id} project={project} model={chosen} name={rows.find(({ id }) => id === chosen.id)!.name} canChange={canEdit} onDraft={onDraft} onSaved={reload} onClose={close} />}
    </>
  )
}
