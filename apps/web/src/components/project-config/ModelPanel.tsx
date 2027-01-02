import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useState, type FormEvent } from 'react'
import toast from 'react-hot-toast'
import { ClassList } from '@/components/auto-label/ClassList'
import { ModelSettingsFields } from '@/components/model-settings/ModelSettingsFields'
import { Button } from '@/components/ui/button'
import { projectsApi, type ProjectDetail } from '@/lib/api-client'
import { describeError } from '@/lib/api-error'
import { FEW_CLASSES, type ClassLabels } from '@/lib/auto-label'
import { tagCategoriesQuery } from '@/lib/explore-queries'
import { questionsOf } from '@/lib/image-classes'
import { classesToStore, classLabelsOf, isSettable, settable, startOf, type ModelSettings } from '@/lib/model-settings'
import { projectQuery } from '@/lib/queries'
import { cn } from '@/lib/utils'
import type { AvailableModel } from '@/types/byom'
import { ConfigPanel } from './ConfigPanel'
import { QuestionFields } from './QuestionFields'
import type { Draft } from './types'
import { useEdits } from './useEdits'

const NO_CLASSES: string[] = []

interface ModelPanelProps {
  project: ProjectDetail
  model: AvailableModel
  /** As the list calls it. */
  name: string
  canChange: boolean
  onDraft: (draft: Draft | null) => void
  onSaved: () => void
  onClose: () => void
}

/** How everybody in the project uses one model. */
export function ModelPanel({ project, model, name: title, canChange, onDraft, onSaved, onClose }: ModelPanelProps) {
  const queryClient = useQueryClient()
  const formId = useId()
  // Only what was changed here, so that a change by somebody else is not taken for one.
  const { edits, setEdits, isSaving, running, send } = useEdits<Omit<ModelSettings, 'classes' | 'answers'> & { chosen?: ClassLabels; chosenTags?: ClassLabels }>()
  const [error, setError] = useState<string | null>(null)
  /** The list of classes sorts itself when it appears, so it starts anew after everything was reset. */
  const [resets, setResets] = useState(0)

  const { labels } = project
  const stored: ModelSettings = project.model_settings[model.id] ?? {}
  const can = settable(model)
  const classes = can.classes ? model.capabilities.classes ?? NO_CLASSES : NO_CLASSES
  const { chosen: edited, chosenTags, ...fields } = edits
  const saved = classLabelsOf(classes, labels, stored)
  const chosen = edited ?? saved
  const isSame = classes.every((name) => chosen[name] === saved[name])
  const changed = Object.entries(fields).filter(([field, value]) => (value ?? null) !== (stored[field as keyof ModelSettings] ?? null))

  const allClasses = model.capabilities.classes ?? NO_CLASSES
  const categories = useQuery({ ...tagCategoriesQuery(String(project.id)), enabled: can.question })
  const question = (fields.question === undefined ? stored.question : fields.question) ?? null
  const tags = questionsOf(categories.data ?? []).find(({ id }) => id === question)?.tags ?? []
  // To another question the earlier pairs mean nothing
  const answers = question === (stored.question ?? null) ? stored.answers : null
  const savedTags = classLabelsOf(allClasses, tags, { classes: answers })
  const isSameTags = !chosenTags || allClasses.every((name) => chosenTags[name] === savedTags[name])

  const changeCount = changed.length + (isSame ? 0 : 1) + (isSameTags ? 0 : 1)
  const isSet = Object.values(stored).some((value) => value != null)

  const edit = (change: typeof edits) => {
    setEdits((before) => ({ ...before, ...change }))
    setError(null)
  }

  const store = (settings: ModelSettings | null, message: string) => async () => {
    await projectsApi.update(project.id, { model_settings: { [model.id]: settings } })
    // Shown at once, before the project is loaded again.
    queryClient.setQueryData(projectQuery(project.id).queryKey, (old) => old && { ...old, model_settings: { ...old.model_settings, [model.id]: settings ? { ...old.model_settings[model.id], ...settings } : {} } })
    toast.success(message)
    onSaved()
  }
  const fail = (failure: unknown) => setError(describeError(failure))

  const save = async (): Promise<boolean> => {
    if (running.current) return running.current
    const unlabelled = classes.find((name) => chosen[name] === '')
    if (unlabelled) {
      setError(`Choose a label for ${unlabelled}, or untick it.`)
      return false
    }
    const untagged = question && chosenTags && allClasses.find((name) => chosenTags[name] === '')
    if (untagged) {
      setError(`Choose a tag for ${untagged}, or untick it.`)
      return false
    }
    setError(null)
    return send(store({ ...Object.fromEntries(changed), ...(!isSame && { classes: classesToStore(classes, labels, chosen) }), ...(!isSameTags && chosenTags && { answers: classesToStore(allClasses, tags, chosenTags) }) }, `${title} is set up`), fail)
  }

  const reset = async () => {
    setError(null)
    const isDone = await send(store(null, `${title} is as it was at first`), fail)
    if (!isDone) return
    setEdits({})
    setResets((count) => count + 1)
  }

  // With every render, so that it always holds what was typed last.
  useEffect(() => onDraft(canChange && (changeCount > 0 || isSaving) ? { count: Math.max(1, changeCount), save, running: running.current } : null))
  useEffect(() => () => onDraft(null), [onDraft])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (changeCount > 0) void save()
  }

  return (
    <ConfigPanel
      label={title}
      title={<span title={title} className="line-clamp-2 min-w-0 whitespace-normal leading-5 wrap-anywhere">{title}</span>}
      onClose={onClose}
      footer={
        canChange && isSettable(model) && (
          <>
            {error ? (
              <p role="alert" className="min-w-0 flex-1 text-sm text-red-700">{error}</p>
            ) : isSet && (
              <Button variant="ghost" className="-ml-4" onClick={() => void reset()} disabled={isSaving}>Reset</Button>
            )}
            <Button type="submit" form={formId} className="ml-auto disabled:bg-gray-200 disabled:text-gray-600 disabled:opacity-100" disabled={changeCount === 0} isLoading={isSaving}>Save</Button>
          </>
        )
      }
    >
      {isSettable(model) ? (
        <form id={formId} onSubmit={submit} noValidate>
          {/* First, because the classes can be hundreds */}
          {can.question && <QuestionFields projectId={project.id} classes={allClasses} question={question} answers={answers} chosen={chosenTags} disabled={!canChange} onChange={edit} />}
          {can.percent && <div className={cn('px-4 py-5 sm:px-6', classes.length > 0 && 'border-b border-rule')}>
            <ModelSettingsFields isShared model={model} settings={{ ...stored, ...fields }} start={startOf(model)} disabled={!canChange} onChange={edit} />
          </div>}
          {classes.length > 0 && (labels.length > 0 ? (
            <fieldset disabled={!canChange} className="min-w-0">
              <ClassList key={resets} classes={classes} chosen={chosen} labels={labels} isCompact={classes.length > FEW_CLASSES} onChange={(chosen) => edit({ chosen })} />
            </fieldset>
          ) : (
            <p className="border-b border-rule px-4 py-5 text-sm text-gray-700 sm:px-6">This project has no labels yet, and what the model finds needs one to become.</p>
          ))}
        </form>
      ) : (
        <p className="px-4 py-5 text-sm text-gray-700 sm:px-6">There is nothing to set for this model. It does not say how sure it is.</p>
      )}
    </ConfigPanel>
  )
}
