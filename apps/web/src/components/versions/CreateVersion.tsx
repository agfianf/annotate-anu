import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useMemo, useState, type ComponentType, type FormEvent, type ReactNode } from 'react'
import { Radio } from '@/components/auto-label/Radio'
import { useSettled } from '@/components/auto-label/useSettled'
import { HeaderPlace } from '@/components/project-config/ListParts'
import { PROJECT_TITLE_ID } from '@/components/projectActions'
import { Button } from '@/components/ui/button'
import { buttonVariants } from '@/components/ui/button-variants'
import { AlertTriangle, ClipboardCheck, Image, Lightbulb, Lock } from '@/components/ui/icons'
import { ErrorState } from '@/components/ui/PageState'
import { encodeExploreView } from '@/hooks/useExploreUrlSync'
import type { ProjectDetail } from '@/lib/api-client'
import { getApiErrorMessage } from '@/lib/api-error'
import { FIRST_RULES, labelDifferences, versionDrafts } from '@/lib/dataset-versions'
import { versionPreviewQuery, versionsApi, versionsKey, type VersionPreview, type VersionRules } from '@/lib/dataset-versions-client'
import { plural } from '@/lib/format'
import { cn } from '@/lib/utils'
import { ChangesCard } from './ChangesCard'
import { LabelsChoice } from './LabelsChoice'
import { LabelTable } from './LabelTable'
import { SplitBar } from './SplitBar'

interface CreateVersionProps {
  project: ProjectDetail
  onCancel: () => void
  onCreated: (versionId: string) => void
}

const heading = 'text-sm font-semibold leading-5 text-gray-900'
const section = 'mx-5 border-b border-gray-200 pb-3.5 pt-[15px] last:border-0'
const small = 'h-[30px] rounded-md px-2.5 text-[13px]'
const card = 'overflow-hidden rounded-xl border border-gray-200 bg-white'

const tasksText = ({ tasks, task_count }: VersionPreview['unapproved']) => {
  const shown = tasks.slice(0, 4)
  const more = task_count - shown.length
  return more > 0 ? `${shown.join(', ')} and ${more.toLocaleString()} more` : shown.join(', ')
}

function LeftOutRow({ icon: Icon, isWarning, title, detail, children }: { icon: ComponentType<{ className?: string }>; isWarning?: boolean; title: string; detail: string; children?: ReactNode }) {
  return (
    <li className="flex min-h-[57px] items-center gap-3 border-t border-gray-200 px-4 py-2">
      <Icon className={cn('size-4 shrink-0', isWarning ? 'text-amber-700' : 'text-gray-600')} />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium leading-5 text-gray-900">{title}</span>
        <span className="line-clamp-2 text-xs leading-4 text-gray-600" title={detail}>{detail}</span>
      </span>
      {children}
    </li>
  )
}

/** What is not in it, and where to go to change that. */
function LeftOut({ project, preview, rules }: { project: ProjectDetail; preview: VersionPreview; rules: VersionRules }) {
  const [isListOpen, setIsListOpen] = useState(false)
  const { unapproved, unfinished, suggestions, missing, in_no_task, duplicates } = preview
  const projectId = String(project.id)
  const isNothing = !unapproved.images && !unfinished.images && !suggestions && !missing.count && !in_no_task && !(rules.duplicates === 'leave_out' && duplicates)
  return (
    <section aria-label="Left out" className={card}>
      <h2 className={cn(heading, 'px-4 py-3')}>Left out</h2>
      {isNothing && <p className="border-t border-gray-200 px-4 py-3 text-sm text-gray-600">Nothing. Every image of this choice is in it.</p>}
      <ul>
        {unapproved.images > 0 && (
          <LeftOutRow icon={ClipboardCheck} title={`${plural(unapproved.images, 'image')} in ${plural(unapproved.jobs, 'job')} nobody approved`} detail={tasksText(unapproved)}>
            <Link to="/dashboard/projects/$projectId" params={{ projectId }} search={{ tab: 'tasks' }} className={cn(buttonVariants({ variant: 'outline' }), small)}>See the tasks</Link>
          </LeftOutRow>
        )}
        {suggestions > 0 && (
          <LeftOutRow icon={Lightbulb} title={`${plural(suggestions, 'AI suggestion')} still open`} detail="A suggestion counts once somebody accepts it">
            <Link to="/dashboard/projects/$projectId" params={{ projectId }} search={{ tab: 'explore', view: encodeExploreView({ filters: { has_suggestions: true } }) }} className={cn(buttonVariants({ variant: 'outline' }), small)}>Review them</Link>
          </LeftOutRow>
        )}
        {unfinished.images > 0 && <LeftOutRow icon={Image} title={`${plural(unfinished.images, 'image')} nobody finished`} detail={`Still being labelled in ${tasksText(unfinished)}`} />}
        {rules.duplicates === 'leave_out' && duplicates > 0 && <LeftOutRow icon={Image} title={`${plural(duplicates, 'image')} in more than one job`} detail="You chose to leave them out" />}
        {in_no_task > 0 && <LeftOutRow icon={Image} title={`${plural(in_no_task, 'image')} in no task`} detail="Images get labels in a task" />}
        {missing.count > 0 && (
          <LeftOutRow icon={AlertTriangle} isWarning title={`${plural(missing.count, 'image')} whose file is missing`} detail={missing.count === 1 ? 'It cannot be frozen without the file' : 'They cannot be frozen without the file'}>
            <Button type="button" variant="outline" className={small} aria-expanded={isListOpen} onClick={() => setIsListOpen(!isListOpen)}>{isListOpen ? 'Hide' : 'See which'}</Button>
          </LeftOutRow>
        )}
      </ul>
      {isListOpen && missing.count > 0 && (
        <ul className="max-h-52 space-y-1 overflow-y-auto border-t border-gray-200 bg-gray-50 px-4 py-3 text-xs leading-4 text-gray-900">
          {missing.files.map((file) => <li key={file} className="break-all">{file}</li>)}
          {missing.count > missing.files.length && <li className="text-gray-600">And {(missing.count - missing.files.length).toLocaleString()} more</li>}
        </ul>
      )}
    </section>
  )
}

/** What goes into the next version on the left, and on the right how that differs from the newest one. */
export function CreateVersion({ project, onCancel, onCreated }: CreateVersionProps) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [draft] = useState(() => versionDrafts.get(project.id))
  const [rules, setRules] = useState<VersionRules>(draft?.rules ?? FIRST_RULES)
  const [note, setNote] = useState(draft?.note ?? '')
  /** What was chosen in Explore, while another choice is looked at. */
  const [scope] = useState(draft?.rules.scope)
  const [isStarting, setIsStarting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const settled = useSettled(rules, 250)
  const query = useQuery({ ...versionPreviewQuery(project.id, settled), placeholderData: keepPreviousData })
  const preview = query.data
  const isCurrent = !!preview && !query.isPlaceholderData && settled === rules
  const labelCount = preview?.labels.reduce((sum, { count }) => sum + count, 0) ?? 0
  const rows = useMemo(() => labelDifferences(preview?.labels ?? [], preview?.previous_labels ?? []), [preview])

  const leave = (then: () => void) => {
    versionDrafts.delete(project.id)
    then()
  }

  const toExplore = () => {
    versionDrafts.set(project.id, { rules, note, view: draft?.view })
    void navigate({ to: '/dashboard/projects/$projectId', params: { projectId: String(project.id) }, search: { tab: 'explore', pick: 'version', view: draft?.view } })
  }

  const problem = preview?.is_freezing
    ? 'Another version is being made. This one can follow once that is done.'
    : preview && isCurrent && preview.images === 0
      ? preview.missing.count > 0
        ? 'The files of all these images are missing'
        : 'There are no images in this choice'
      : null

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!isCurrent || problem || isStarting) return
    setIsStarting(true)
    setError(null)
    try {
      const version = await versionsApi.create(project.id, { ...rules, note: note.trim() })
      await queryClient.invalidateQueries({ queryKey: [...versionsKey(project.id), 'list'] })
      leave(() => onCreated(version.id))
    } catch (failure) {
      setError(getApiErrorMessage(failure, 'The version could not be created'))
      setIsStarting(false)
      void query.refetch()
    }
  }

  const choose = (which: VersionRules['which']) => setRules(({ label_ids, duplicates }) => ({ which, label_ids, duplicates, ...(which === 'chosen' && { scope }) }))
  const plain = [
    { which: 'approved', title: 'In approved jobs', detail: 'Somebody checked these labels' },
    { which: 'completed', title: 'In completed jobs too', detail: 'Done, but nobody checked them yet' },
    { which: 'all', title: 'Every image in a task', detail: 'With the labels as they are now' },
  ] as const

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="flex min-h-[calc(100dvh-69px)] flex-col bg-white lg:h-[calc(100dvh-69px)] lg:min-h-0">
      {preview && <HeaderPlace id={PROJECT_TITLE_ID}>{preview.number}</HeaderPlace>}
      <div className="flex min-h-0 flex-1 max-lg:flex-col">
        <div className="shrink-0 border-gray-200 max-lg:border-b lg:w-[452px] lg:overflow-y-auto lg:border-r">
          <section className={section}>
            <h2 className={cn(heading, 'mb-[7px]')}>Which images</h2>
            <div role="radiogroup" aria-label="Which images" className="-mx-[11px]">
              {plain.map(({ which, title, detail }) => (
                <Radio key={which} name="version-images" checked={rules.which === which} title={title} detail={detail} note={preview?.choices[which].toLocaleString()} onChange={() => choose(which)} />
              ))}
              <Radio name="version-images" checked={rules.which === 'chosen'} title="Only what I filter in Explore" detail={scope ? 'Those you chose there' : 'By tag, task, label or size'} onChange={() => (scope ? choose('chosen') : toExplore())} />
              {scope && (
                <button type="button" onClick={toExplore} className="ml-[38px] mt-1 rounded text-[13px] font-medium text-brand-700 hover:underline">
                  Choose others in Explore
                </button>
              )}
            </div>
          </section>

          {project.labels.length > 0 && (
            <section className={section}>
              <LabelsChoice labels={project.labels} chosen={rules.label_ids} onChange={(label_ids) => setRules({ ...rules, label_ids })} />
            </section>
          )}

          {!!preview?.duplicates && (
            <section className={section}>
              <h2 className="mb-[7px] flex flex-wrap items-baseline gap-x-[7px]">
                <span className={heading}>An image that is in two jobs</span>
                <span className="text-xs tabular-nums text-gray-600">{preview.duplicates.toLocaleString()} of them</span>
              </h2>
              <div role="radiogroup" aria-label="An image that is in two jobs" className="-mx-[11px]">
                <Radio name="version-duplicates" checked={rules.duplicates === 'last'} title="Use the job approved last" detail="The image is in the version once" onChange={() => setRules({ ...rules, duplicates: 'last' })} />
                <Radio name="version-duplicates" checked={rules.duplicates === 'leave_out'} title="Leave these images out" detail="Until one of the jobs is gone" onChange={() => setRules({ ...rules, duplicates: 'leave_out' })} />
              </div>
            </section>
          )}

          <section className={section}>
            <label htmlFor="version-note" className="mb-2 flex flex-wrap items-baseline gap-x-[7px]">
              <span className={heading}>Note</span>
              <span className="text-xs text-gray-600">so others know what is in it</span>
            </label>
            <textarea id="version-note" value={note} maxLength={500} rows={3} onChange={(event) => setNote(event.target.value)} className="field resize-none text-sm" />
          </section>
        </div>

        <div className="min-w-0 flex-1 bg-canvas p-4 lg:overflow-y-auto">
          {!preview && query.isError ? (
            <ErrorState title="Could not look at the images" error={query.error} onRetry={() => void query.refetch()} isRetrying={query.isFetching} />
          ) : (
            <div className={cn('@container space-y-3.5 transition-opacity', !isCurrent && preview && 'opacity-60')}>
              <ChangesCard projectId={project.id} rules={settled} />
              <div className="grid items-start gap-3.5 @min-[820px]:grid-cols-[2fr_3fr]">
                <section aria-label="Labels and split" className={card}>
                  {preview ? (
                    <>
                      <LabelTable rows={rows} title={`Version ${preview.number}`} hasBefore={preview.previous_number !== null} />
                      <div className="border-t border-gray-200 px-4 pb-4 pt-3">
                        <h2 className="mb-2.5 flex items-baseline gap-x-[7px]">
                          <span className={heading}>Split</span>
                          <span className="text-xs text-gray-600">as set on the tasks</span>
                        </h2>
                        <SplitBar splits={preview.splits} />
                      </div>
                    </>
                  ) : (
                    <span role="status" aria-label="Counting the labels" className="skeleton block h-64" />
                  )}
                </section>
                {preview ? <LeftOut project={project} preview={preview} rules={settled} /> : <span className="skeleton block h-64 rounded-xl" />}
              </div>
            </div>
          )}
        </div>
      </div>

      <footer className="sticky bottom-0 z-10 flex min-h-[60px] shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-t border-gray-200 bg-white py-2 pl-[18px] pr-5">
        <p role={error ? 'alert' : 'status'} className={cn('min-w-0 text-sm', error ? 'text-red-700' : 'text-gray-600')}>
          {error ?? problem ?? (
            !isCurrent ? 'Counting the images' : (
              <>
                <span className="mr-1 font-semibold tabular-nums text-gray-900">{plural(preview.images, 'image')}, {plural(labelCount, 'label')}</span>{' '}
                <span className="max-sm:hidden">Nothing in it changes afterwards. You can go on labelling.</span>
              </>
            )
          )}
        </p>
        <span className="ml-auto flex gap-2">
          <Button type="button" variant="outline" className="h-9 px-[13px]" onClick={() => leave(onCancel)}>Cancel</Button>
          <Button type="submit" className="h-9 px-[13px]" disabled={!isCurrent || !!problem} isLoading={isStarting}>
            {!isStarting && <Lock />}
            Create version {preview?.number}
          </Button>
        </span>
      </footer>
    </form>
  )
}
