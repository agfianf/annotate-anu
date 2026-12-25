import { keepPreviousData, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useMemo, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { buttonVariants } from '@/components/ui/button-variants'
import { Boxes, Play } from '@/components/ui/icons'
import { EmptyState } from '@/components/ui/PageState'
import type { ProjectDetail } from '@/lib/api-client'
import { getApiErrorMessage } from '@/lib/api-error'
import { durationText, FEW_CLASSES, LEAST_PERCENT, matchingClasses, namedLabels, repeated, rowsFor, runModels, START_PERCENT, type ClassLabels, type NameRow, type NewRunStart } from '@/lib/auto-label'
import { autoLabelApi, runsKey, selectionQuery, trialQuery, trialsKey, type ImageChoice } from '@/lib/auto-label-client'
import { byomClient } from '@/lib/byom-client'
import { plural } from '@/lib/format'
import { cn } from '@/lib/utils'
import { ClassList } from './ClassList'
import { ImagesChoice } from './ImagesChoice'
import { NameRows } from './NameRows'
import { PercentSlider } from './PercentSlider'
import { Radio } from './Radio'
import { TrialView } from './TrialView'
import { useSettled } from './useSettled'

interface NewRunProps {
  project: ProjectDetail
  start: NewRunStart | undefined
  onCancel: () => void
  onStarted: (runId: string) => void
}

const heading = 'text-sm font-semibold leading-5 text-gray-900'
const section = 'mx-5 border-b border-gray-200 pb-3.5 pt-[15px]'

/** The form of a run on the left, and on the right what the model finds on five of the images with these settings. */
export function NewRun({ project, start, onCancel, onStarted }: NewRunProps) {
  const queryClient = useQueryClient()
  const { labels } = project
  const again = start?.again
  const registered = useQuery({ queryKey: ['byom-models', 'all'], queryFn: () => byomClient.listModels(false).then(({ models }) => models) })
  const models = useMemo(() => runModels(registered.data ?? [], project.allowed_model_ids), [registered.data, project.allowed_model_ids])

  const [modelId, setModelId] = useState(again?.model_id)
  const [rows, setRows] = useState<NameRow[]>(() => (again ? again.names.map(({ name, label_id }, key) => ({ key, name, labelId: labels.some(({ id }) => id === label_id) ? label_id : '' })) : rowsFor(labels)))
  /** Per model, once it was changed by hand. */
  const [classLabels, setClassLabels] = useState<Record<string, ClassLabels>>(() => (again ? { [again.model_id]: Object.fromEntries(again.names.filter(({ label_id }) => labels.some(({ id }) => id === label_id)).map(({ name, label_id }) => [name, label_id])) } : {}))
  const [images, setImages] = useState<ImageChoice>(again?.images ?? start?.images ?? { which: 'unlabelled' })
  const [percent, setPercent] = useState(Math.max(LEAST_PERCENT, again?.percent ?? START_PERCENT))
  const [seed, setSeed] = useState('')
  const [shownAt, setShownAt] = useState(0)
  /** With many classes these two are one line each until somebody wants to change them. */
  const [opened, setOpened] = useState<'model' | 'images' | null>(null)
  const [isStarting, setIsStarting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Nobody has to choose: the first that answers, which is SAM3 unless the project leaves it out
  const model = models.find(({ id }) => id === modelId) ?? models.find(({ isReady }) => isReady)
  const classes = model?.classes ?? null
  const chosenClasses = useMemo(() => (model && classes ? (classLabels[model.id] ?? matchingClasses(classes, labels)) : {}), [model, classes, classLabels, labels])
  const names = useMemo(
    () => namedLabels(classes ? classes.filter((name) => name in chosenClasses).map((name) => ({ name, labelId: chosenClasses[name] })) : rows),
    [classes, chosenClasses, rows]
  )
  const unlabelled = classes ? classes.find((name) => chosenClasses[name] === '') : rows.find(({ name, labelId }) => name.trim() && !labelId)?.name.trim()
  const doubles = classes ? new Set<number>() : repeated(rows)
  const isCompact = !!classes && classes.length > FEW_CLASSES

  // ---------------------------------------------------------------- the trial
  const settledNames = useSettled(names, 700)
  const asked = settledNames.map(({ name }) => name)
  const selection = useQuery({ ...selectionQuery(project.id, images, seed), placeholderData: keepPreviousData })
  const isChoosing = images.which === 'tasks' && !images.task_ids?.length
  const samples = isChoosing ? [] : (selection.data?.samples ?? [])
  const trials = useQueries({ queries: samples.map(({ id }) => ({ ...trialQuery(project.id, model?.id ?? '', asked, id, LEAST_PERCENT), enabled: asked.length > 0 && !!model?.isReady })) })
  const took = trials.flatMap(({ data }) => (data ? [data.took_ms] : []))
  const count = isChoosing || selection.isError ? 0 : selection.data?.count
  const seconds = took.length > 0 && count ? (took.reduce((sum, ms) => sum + ms, 0) / took.length / 1000) * count : null

  const problem = (() => {
    if (!model) return registered.isPending ? null : 'No model answers at the moment'
    if (!model.isReady) return `${model.name} does not answer`
    if (unlabelled) return `Choose a label for ${unlabelled}`
    if (names.length === 0) return classes ? 'Tick what should become a label' : 'Write what to look for, and choose its label'
    if (isChoosing) return 'Choose the tasks'
    if (selection.isError) return 'The images could not be counted'
    return count === 0 ? 'None of these images can be labelled' : null
  })()

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (problem || !model || isStarting) return
    setIsStarting(true)
    setError(null)
    try {
      const run = await autoLabelApi.start(project.id, { model_id: model.id, names, images, percent })
      await queryClient.invalidateQueries({ queryKey: runsKey(project.id) })
      onStarted(run.id)
    } catch (failure) {
      setError(getApiErrorMessage(failure, 'The run could not be started'))
      setIsStarting(false)
    }
  }

  if (labels.length === 0) {
    return (
      <EmptyState
        icon={Boxes}
        title="This project has no labels yet"
        action={
          <Link to="/dashboard/projects/$projectId" params={{ projectId: String(project.id) }} search={{ tab: 'configuration' }} className={buttonVariants()}>
            Add labels
          </Link>
        }
      >
        What a model finds needs a label to become.
      </EmptyState>
    )
  }

  const modelChoice = (
    <div role="radiogroup" aria-label="Model" className="-mx-[11px]">
      {models.map(({ id, name, detail, state, isReady }) => (
        <Radio
          key={id}
          name="auto-label-model"
          checked={model?.id === id}
          disabled={!isReady && model?.id !== id}
          title={name}
          detail={detail}
          note={state}
          onChange={() => {
            setModelId(id)
            setOpened(null)
          }}
        />
      ))}
      {registered.isError && (
        <p className="px-[11px] py-1.5 text-xs text-amber-800">
          Your own models could not be loaded.{' '}
          <button type="button" className="font-medium underline" onClick={() => void registered.refetch()}>Try again</button>
        </p>
      )}
    </div>
  )
  const imagesChoice = <ImagesChoice projectId={project.id} value={images} fromExplore={start?.images ?? (again?.images.which === 'chosen' ? again.images : undefined)} onChange={setImages} />
  const imagesLine = { unlabelled: 'without labels', all: 'in the project', tasks: `in ${plural(images.task_ids?.length ?? 0, 'task')}`, chosen: 'from Explore' }[images.which]
  const slider = (
    <>
      <h2 className={cn(heading, 'mb-[7px]')} id="auto-label-percent">Keep what it is this sure of</h2>
      <PercentSlider labelledBy="auto-label-percent" from={LEAST_PERCENT} value={percent} onChange={setPercent} />
      <p className="mt-2 text-xs text-gray-600">Lower finds more, and more of it is wrong. The images follow.</p>
    </>
  )

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="flex min-h-[calc(100dvh-69px)] flex-col bg-white lg:h-[calc(100dvh-69px)] lg:min-h-0">
      <div className="flex min-h-0 flex-1 max-lg:flex-col">
        <div className="flex min-h-0 shrink-0 flex-col border-gray-200 max-lg:border-b lg:w-[452px] lg:border-r">
          <div className={isCompact ? 'contents' : 'min-h-0 lg:flex-1 lg:overflow-y-auto [&>section:last-child]:border-0'}>
          {isCompact ? (
            <div className="shrink-0 border-b border-gray-200 px-5 py-2 lg:max-h-[52%] lg:overflow-y-auto">
              {[
                { id: 'model' as const, name: 'Model', value: <>{model?.name} <span className="text-xs font-normal text-gray-600">{model?.detail}</span></>, choice: modelChoice },
                { id: 'images' as const, name: 'Images', value: isChoosing || count === undefined ? 'Choose which' : `${count.toLocaleString()} ${imagesLine}`, choice: imagesChoice },
              ].map(({ id, name, value, choice }) => (
                <div key={id}>
                  <div className="flex min-h-12 items-center gap-2.5 text-sm">
                    <span className="w-16 shrink-0 text-gray-600">{name}</span>
                    <span className="min-w-0 flex-1 truncate font-medium text-gray-900">{value}</span>
                    <Button type="button" variant="outline" className="h-[30px] rounded-md px-2.5 text-[13px]" aria-expanded={opened === id} aria-label={opened === id ? `Done with the ${name.toLowerCase()}` : `Change the ${name.toLowerCase()}`} onClick={() => setOpened(opened === id ? null : id)}>
                      {opened === id ? 'Done' : 'Change'}
                    </Button>
                  </div>
                  {opened === id && <div className="pb-2">{choice}</div>}
                </div>
              ))}
            </div>
          ) : (
            <section className={section}>
              <h2 className={cn(heading, 'mb-[7px]')}>Model</h2>
              {modelChoice}
            </section>
          )}

          {classes ? (
            <ClassList
              key={model?.id}
              classes={classes}
              chosen={chosenClasses}
              labels={labels}
              isCompact={isCompact}
              onChange={(next) => model && setClassLabels((before) => ({ ...before, [model.id]: next }))}
            />
          ) : (
            <section className={section}>
              <h2 className="mb-[7px] flex flex-wrap items-baseline gap-x-[7px]">
                <span className={heading}>Look for</span>
                <span className="text-xs text-gray-600">and give it this label</span>
              </h2>
              <NameRows rows={rows} doubles={doubles} labels={labels} onChange={setRows} />
            </section>
          )}

          {!isCompact && (
            <section className={section}>
              <h2 className={cn(heading, 'mb-[7px]')}>Images</h2>
              {imagesChoice}
            </section>
          )}
          </div>
          {/* Always in sight, because the images on the right follow it */}
          <section className="shrink-0 border-t border-gray-200 px-5 py-3.5">{slider}</section>
        </div>

        <TrialView
          samples={samples}
          trials={trials}
          names={settledNames}
          labels={labels}
          percent={percent}
          at={Math.min(shownAt, Math.max(0, samples.length - 1))}
          onShow={setShownAt}
          isLoading={selection.isPending && !isChoosing}
          isSettling={names !== settledNames}
          hint={problem}
          modelName={model?.name ?? 'The model'}
          hasMore={(count ?? 0) > samples.length}
          onOthers={() => {
            setSeed(crypto.randomUUID?.() ?? String(Math.random()))
            setShownAt(0)
          }}
          onAgain={() => void queryClient.resetQueries({ queryKey: [...trialsKey(project.id), model?.id] })}
        />
      </div>

      <footer className="sticky bottom-0 z-10 flex min-h-[60px] shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-t border-gray-200 bg-white py-2 pl-[18px] pr-5">
        <p role={error ? 'alert' : 'status'} className={cn('min-w-0 text-sm', error ? 'text-red-700' : 'text-gray-600')}>
          {error ?? problem ?? (
            count === undefined ? 'Counting the images' : (
              <>
                <span className="mr-1 font-semibold tabular-nums text-gray-900">{plural(count, 'image')}{seconds !== null && `, ${durationText(seconds)}`}</span>{' '}
                <span className="max-sm:hidden">It goes on without you. What it finds waits as suggestions.</span>
              </>
            )
          )}
        </p>
        <span className="ml-auto flex gap-2">
          <Button type="button" variant="outline" className="h-9 px-[13px]" onClick={onCancel}>Cancel</Button>
          <Button type="submit" className="h-9 px-[13px]" disabled={!!problem || count === undefined} isLoading={isStarting}>
            {!isStarting && <Play />}
            Start
          </Button>
        </span>
      </footer>
    </form>
  )
}
