import { useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useId, useState, type FormEvent } from 'react'
import toast from 'react-hot-toast'
import { Button } from '@/components/ui/button'
import { ColorField } from '@/components/ui/ColorField'
import LabelAttributesEditor from '@/components/ui/LabelAttributesEditor'
import { encodeExploreView } from '@/hooks/useExploreUrlSync'
import { labelsApi, type Label, type LabelAttributeDefinition, type ProjectDetail } from '@/lib/api-client'
import { describeError } from '@/lib/api-error'
import { PRESET_COLORS } from '@/lib/colors'
import type { LabelOverview } from '@/lib/project-config'
import { projectQuery } from '@/lib/queries'
import { attributeDetail, cleanAttributes, colorName, isColor, isSameAttributes, isUnused, repeatedName, unusedText } from './config-logic'
import { ConfigPanel } from './ConfigPanel'
import { LabelCrop } from './LabelCrop'
import { LabelTag } from './LabelTag'
import { PANEL_TITLE_ID } from './rows'
import type { Draft } from './types'
import { useEdits } from './useEdits'

interface LabelPanelProps {
  project: ProjectDetail
  /** Left out for a new label. */
  label: Label | undefined
  overview: LabelOverview | undefined
  isCounting: boolean
  canChange: boolean
  /** This person can open only some tasks of the project. */
  isLimited: boolean
  /** Why nothing can be changed, when that is not clear by itself. */
  note?: string
  onDraft: (draft: Draft | null) => void
  onSaved: () => void
  onDelete: (label: Label) => void
  onClose: () => void
}

/** The first preset colour that no label has yet. */
const freeColor = (labels: Label[]) => PRESET_COLORS.find((color) => !labels.some((label) => label.color.toLowerCase() === color)) ?? PRESET_COLORS[labels.length % PRESET_COLORS.length]

export function LabelPanel({ project, label, overview, isCounting, canChange, isLimited, note, onDraft, onSaved, onDelete, onClose }: LabelPanelProps) {
  const queryClient = useQueryClient()
  const formId = useId()
  // Only what was changed here, so that a change by somebody else is not taken for one.
  const { edits, setEdits, isSaving, running, send } = useEdits<{ name?: string; color?: string; attributes?: LabelAttributeDefinition[] }>()
  const [error, setError] = useState<{ text: string; isName?: boolean } | null>(null)
  const [savedCount, setSavedCount] = useState(0)

  const saved = { name: label?.name ?? '', color: label?.color ?? freeColor(project.labels), attributes: label?.attributes_schema ?? [] }
  const { name, color, attributes } = { ...saved, ...edits }
  const isChanged = { name: name.trim() !== saved.name, color: color.toLowerCase() !== saved.color.toLowerCase(), attributes: !isSameAttributes(attributes, saved.attributes) }
  const changeCount = Object.values(isChanged).filter(Boolean).length

  const edit = (change: typeof edits) => {
    setEdits((before) => ({ ...before, ...change }))
    setError(null)
  }

  const refuse = (text: string, isName = false) => {
    setError({ text, isName })
    if (isName) document.getElementById('label-name')?.focus()
    return false
  }

  const save = async (): Promise<boolean> => {
    if (running.current) return running.current
    const values = { name: name.trim(), color, attributes_schema: cleanAttributes(attributes) }
    const repeated = repeatedName(attributes)
    if (!values.name) return refuse('Enter a name.', true)
    if (!isColor(color)) return refuse('Enter the colour as # and six digits, such as #3b82f6.')
    if (repeated) return refuse(`There are two attributes called “${repeated}”.`)
    setError(null)
    const store = async () => {
      // Only what was changed here: somebody else can have changed the rest since this page was loaded.
      const changed = { ...(isChanged.name && { name: values.name }), ...(isChanged.color && { color }), ...(isChanged.attributes && { attributes_schema: values.attributes_schema }) }
      const stored = label ? await labelsApi.update(project.id, label.id, changed) : await labelsApi.create(project.id, values)
      // Shown at once, before the project is loaded again.
      queryClient.setQueryData(projectQuery(project.id).queryKey, (old) => old && { ...old, labels: label ? old.labels.map((other) => (other.id === label.id ? { ...other, ...stored } : other)) : [...old.labels, stored] })
      toast.success(label ? 'Label saved' : `${values.name} was added`)
      onSaved()
    }
    return send(
      store,
      (err, sent) => {
        // Back into the form, unless the next label is being typed already.
        if (!label) setEdits((now) => (now.name?.trim() ? now : { ...sent, ...now, name: sent.name }))
        refuse(describeError(err))
      },
      !label
    )
  }

  // With every render, so that it always holds what was typed last.
  useEffect(() => onDraft(canChange && (changeCount > 0 || isSaving) ? { count: Math.max(1, changeCount), save, running: running.current } : null))
  useEffect(() => () => onDraft(null), [onDraft])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (label && changeCount === 0) return
    if (await save()) setSavedCount(savedCount + 1)
  }

  // The next new label can be typed right after this one. For the others only a focus that was on the button, which is off now, needs a new place.
  useEffect(() => {
    if (savedCount === 0) return
    if (!label) document.getElementById('label-name')?.focus()
    else if (!document.activeElement || document.activeElement.matches('body, :disabled')) document.getElementById(PANEL_TITLE_ID)?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedCount])

  return (
    <ConfigPanel
      label={label ? `Label ${label.name}` : 'New label'}
      title={<LabelTag name={name.trim() || 'New label'} color={color} title={name.trim() || undefined} />}
      onClose={onClose}
      footer={
        canChange && (
          <>
            {error && (
              <p id={`${formId}-error`} role="alert" className="min-w-0 flex-1 pl-1.5 text-[13px] text-red-700">
                {error.text}
              </p>
            )}
            {label ? (
              <Button variant="ghost" className="h-9 px-2.5 text-red-800 hover:bg-red-50 hover:text-red-800" onClick={() => onDelete(label)} disabled={isSaving}>
                Delete label
              </Button>
            ) : (
              <Button variant="ghost" className="h-9 px-2.5" onClick={onClose} disabled={isSaving}>
                Done
              </Button>
            )}
            <Button type="submit" form={formId} className="ml-auto h-9 px-[13px] disabled:bg-gray-200 disabled:text-gray-600 disabled:opacity-100" disabled={!!label && changeCount === 0} isLoading={isSaving}>
              {label ? 'Save' : 'Add label'}
            </Button>
          </>
        )
      }
    >
      <div className="px-[18px] pb-[18px] pt-3.5">
        {label && <Look project={project} label={label} color={isColor(color) ? color : label.color} overview={overview} isCounting={isCounting} isLimited={isLimited} />}
        {note && label && <p className="mt-3 text-xs text-gray-600">{note}</p>}
        {canChange && (
          <form id={formId} onSubmit={submit} noValidate className={label && 'mt-4'}>
            <div className="grid grid-cols-[minmax(0,1fr)_126px] gap-3 text-[13px] font-medium leading-[18px] text-gray-700">
              <label className="grid gap-1.5">
                Name
                <input
                  id="label-name"
                  className="field h-[38px] !py-0 text-sm font-normal"
                  maxLength={255}
                  autoComplete="off"
                  aria-invalid={error?.isName || undefined}
                  aria-describedby={error ? `${formId}-error` : undefined}
                  value={name}
                  onChange={(event) => edit({ name: event.target.value })}
                  autoFocus={!label}
                />
              </label>
              <div className="grid content-start gap-1.5">
                <span aria-hidden="true">Colour</span>
                <ColorField value={color} onChange={(next) => edit({ color: next })} label={`Colour of ${name.trim() || 'the new label'}, ${colorName(color).toLowerCase()}`} text={colorName(color)} />
              </div>
            </div>
          </form>
        )}
      </div>
      <LabelAttributesEditor attributes={attributes} onChange={(next) => edit({ attributes: next })} describe={attributeDetail} disabled={!canChange} />
    </ConfigPanel>
  )
}

/** What the label looks like on an image, and the way to all of them. */
function Look({ project, label, color, overview, isCounting, isLimited }: { project: ProjectDetail; label: Label; color: string; overview: LabelOverview | undefined; isCounting: boolean; isLimited: boolean }) {
  const example = overview?.examples[0]
  if (isUnused(overview)) return <p className="text-xs text-gray-600">{unusedText(isLimited)}</p>
  return (
    <>
      {(example || isCounting) && <LabelCrop example={example} color={color} width={344} height={196} room={1.35} strokeWidth={2.4} label={`An example of ${label.name}, with its outline`} className="mb-2 aspect-[344/196] w-full rounded-lg" />}
      <p className="text-xs text-gray-600">
        {example && 'How it looks on an image. '}
        <Link to="/dashboard/projects/$projectId" params={{ projectId: String(project.id) }} search={{ tab: 'explore', view: encodeExploreView({ filters: { labels: [label.id] } }) }} className="rounded font-medium text-brand-700 hover:underline">
          {overview ? `See all ${overview.image_count.toLocaleString()} in Explore` : 'See its images in Explore'}
        </Link>
      </p>
    </>
  )
}
