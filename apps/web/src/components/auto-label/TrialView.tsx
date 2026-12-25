import type { UseQueryResult } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { AlertTriangle, Image, Loader2, RefreshCw, Shuffle } from '@/components/ui/icons'
import { Preview } from '@/components/ui/Preview'
import { SoftTag } from '@/components/ui/SoftTag'
import { getApiErrorMessage } from '@/lib/api-error'
import { trialOf } from '@/lib/auto-label'
import type { FoundShape, NamedLabel, SamplePicture } from '@/lib/auto-label-client'
import { cn } from '@/lib/utils'
import type { ProjectLabels } from './LabelPicker'

interface TrialViewProps {
  samples: SamplePicture[]
  /** One for each sample. */
  trials: UseQueryResult<{ shapes: FoundShape[]; took_ms: number }>[]
  names: NamedLabel[]
  labels: ProjectLabels
  percent: number
  at: number
  onShow: (at: number) => void
  isLoading: boolean
  /** Somebody is still typing. */
  isSettling: boolean
  /** Why there is nothing to try yet. */
  hint: string | null
  modelName: string
  hasMore: boolean
  onOthers: () => void
  onAgain: () => void
}

const small = 'h-[30px] rounded-md px-2.5 text-[13px]'

/** What the model finds on a few of the images. The slider answers at once, everything else asks the model again. */
export function TrialView({ samples, trials, names, labels, percent, at, onShow, isLoading, isSettling, hint, modelName, hasMore, onOthers, onAgain }: TrialViewProps) {
  const shown = samples.map((sample, i) => (trials[i]?.data ? trialOf(sample, trials[i].data.shapes, names, labels, percent) : null))
  const sample = samples[at]
  const trial = shown[at]
  const { isFetching = false, error = null } = trials[at] ?? {}
  const isTrying = trials.some((one) => one.isFetching)
  const tried = shown.filter(Boolean).length

  return (
    <section aria-label="Try it" className="flex min-w-0 flex-1 flex-col bg-canvas max-lg:min-h-[520px]">
      <header className="flex min-h-[52px] shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1 px-4 py-2">
        <h2 className="text-sm font-semibold leading-5 text-gray-900">{samples.length === 0 ? 'Try it first' : `${tried < samples.length ? 'Trying' : 'Tried on'} ${hasMore ? `${samples.length} of the images` : samples.length === 1 ? 'the image' : `all ${samples.length} images`}`}</h2>
        <span className="text-xs text-gray-600">Nothing is saved yet</span>
        <span className="ml-auto flex gap-2.5">
          <Button type="button" variant="outline" className={small} disabled={!hasMore} onClick={onOthers}>
            <Shuffle />
            Other images
          </Button>
          <Button type="button" variant="outline" className={small} disabled={samples.length === 0 || !!hint || isTrying} onClick={onAgain}>
            <RefreshCw className={isTrying ? 'animate-spin motion-reduce:animate-none' : undefined} />
            Try again
          </Button>
        </span>
      </header>

      {!sample ? (
        <div className="mx-4 mb-4 flex flex-1 flex-col items-center justify-center rounded-lg bg-gray-200/60 p-6 text-center text-sm text-gray-600">
          {isLoading ? <Loader2 className="size-6 animate-spin text-brand-600" aria-label="Choosing images" /> : <><Image className="mb-3 size-7" />{hint ?? 'There are no images to try it on'}</>}
        </div>
      ) : (
        <>
          <div className="relative mx-4 min-h-[260px] flex-1">
            <Preview picture={trial?.picture ?? { ...sample, annotation_summary: null }} size="4x" isDashed isWhole strokeWidth={2} className="absolute inset-0 rounded-lg" />
            {(isFetching || isSettling) && !error && (
              <span className="absolute left-3 top-3 flex items-center gap-2 rounded-full bg-black/70 px-3 py-1.5 text-xs font-medium text-[#ffffff]">
                <Loader2 className="size-3.5 animate-spin" />
                {modelName} is looking
              </span>
            )}
            {error && !isFetching && (
              <div role="alert" className="absolute inset-x-3 top-3 flex items-start gap-2 rounded-lg border border-red-200 bg-white px-3 py-2.5 text-[13px] leading-[18px] text-red-800 shadow">
                <AlertTriangle className="mt-px size-4 shrink-0" />
                {getApiErrorMessage(error, `${modelName} gave no answer`)}
              </div>
            )}
          </div>
          <div aria-live="polite" className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 text-sm text-gray-900">
            {trial ? (
              <>
                <span className="font-semibold tabular-nums">{trial.found.toLocaleString()} found</span>
                {trial.labels.slice(0, 8).map(({ label, count }) => (
                  <span key={label.id} className="flex items-center gap-[7px] tabular-nums">
                    <SoftTag name={label.name} color={label.color} />
                    {count.toLocaleString()}
                  </span>
                ))}
                {trial.labels.length > 8 && <span className="text-xs text-gray-600">and {trial.labels.length - 8} more labels</span>}
                {trial.below > 0 && <span className="ml-auto text-xs tabular-nums text-gray-600">{trial.below.toLocaleString()} more {trial.below === 1 ? 'is' : 'are'} under {percent}% and left out</span>}
              </>
            ) : (
              <span className="text-gray-600">{hint ?? (error ? 'Not tried' : 'Waiting for the model')}</span>
            )}
          </div>
          <ol className="grid shrink-0 grid-cols-5 gap-2 px-4 pb-4">
            {samples.map((one, i) => (
              <li key={one.id}>
                <button type="button" onClick={() => onShow(i)} aria-current={i === at || undefined} aria-label={`${one.filename}${shown[i] ? `, ${shown[i].found} found` : ''}`} className={cn('relative block w-full rounded-md transition-shadow', i === at ? 'ring-[3px] ring-brand-500' : 'hover:ring-2 hover:ring-brand-200')}>
                  <Preview picture={shown[i]?.picture ?? { ...one, annotation_summary: null }} size="1x" isDashed strokeWidth={1} className="h-[102px] w-full rounded-md max-sm:h-14" />
                  <span className="absolute right-[5px] top-[5px] inline-flex h-4 min-w-4 items-center justify-center rounded-lg bg-brand-100 px-1.5 text-[11px] font-semibold tabular-nums text-brand-800">
                    {shown[i] ? shown[i].found.toLocaleString() : trials[i]?.isError ? '!' : <Loader2 className={cn('size-2.5', trials[i]?.isFetching && 'animate-spin')} />}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  )
}
