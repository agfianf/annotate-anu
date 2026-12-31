import type { UseQueryResult } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Loader2 } from '@/components/ui/icons'
import { Preview } from '@/components/ui/Preview'
import { SoftTag } from '@/components/ui/SoftTag'
import { Remark } from '@/components/versions/Remark'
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

/** What the model finds on a few of the images. The slider answers at once, everything else asks the model again. */
export function TrialView({ samples, trials, names, labels, percent, at, onShow, isLoading, isSettling, hint, modelName, hasMore, onOthers, onAgain }: TrialViewProps) {
  const shown = samples.map((sample, i) => (trials[i]?.data ? trialOf(sample, trials[i].data.shapes, names, labels, percent) : null))
  const sample = samples[at]
  const trial = shown[at]
  const { isFetching = false, error = null } = trials[at] ?? {}
  const isTrying = trials.some((one) => one.isFetching)
  const tried = shown.filter(Boolean).length

  return (
    <section aria-label="Try it" className="flex min-w-0 flex-1 flex-col bg-white max-lg:min-h-[520px]">
      <header className="flex min-h-[52px] shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-rule px-4 py-2 sm:px-6">
        <h2 className="type-name text-gray-900">{samples.length === 0 ? 'Try it first' : `${tried < samples.length ? 'Trying' : 'Tried on'} ${hasMore ? `${samples.length} of the images` : samples.length === 1 ? 'the image' : `all ${samples.length} images`}`}</h2>
        <span className="text-xs text-gray-600">Nothing is saved yet</span>
        <span className="ml-auto flex gap-2">
          <Button type="button" variant="outline" size="sm" disabled={!hasMore} onClick={onOthers}>
            Other images
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={samples.length === 0 || !!hint || isTrying} onClick={onAgain}>
            Try again
          </Button>
        </span>
      </header>

      {!sample ? (
        <div className="flex flex-1 flex-col items-center justify-center p-6 text-center text-sm text-gray-600">
          {isLoading ? <Loader2 className="size-6 animate-spin text-brand-600" aria-label="Choosing images" /> : (hint ?? 'There are no images to try it on')}
        </div>
      ) : (
        <>
          <div className="relative min-h-[260px] flex-1">
            <Preview picture={trial?.picture ?? { ...sample, annotation_summary: null }} size="4x" isDashed isWhole strokeWidth={2} className="absolute inset-0" />
            {(isFetching || isSettling) && !error && (
              <span className="absolute left-4 top-3 flex items-center gap-2 rounded-xs bg-white px-2 py-1 text-xs text-gray-900 sm:left-6">
                <Loader2 className="size-3.5 animate-spin" />
                {modelName} is looking
              </span>
            )}
          </div>
          <div aria-live="polite" className="flex min-h-[52px] shrink-0 flex-wrap items-center gap-x-5 gap-y-2 border-t border-rule px-4 py-2 text-sm text-gray-900 sm:px-6">
            {trial ? (
              <>
                <span className="type-figure">{trial.found.toLocaleString()} found</span>
                {trial.labels.slice(0, 8).map(({ label, count }) => (
                  <span key={label.id} className="flex items-center gap-2">
                    <SoftTag name={label.name} color={label.color} />
                    <span className="type-figure">{count.toLocaleString()}</span>
                  </span>
                ))}
                {trial.labels.length > 8 && <span className="text-xs text-gray-600">and {trial.labels.length - 8} more labels</span>}
                {trial.below > 0 && <span className="ml-auto text-xs text-gray-600">{trial.below.toLocaleString()} more {trial.below === 1 ? 'is' : 'are'} under {percent}% and left out</span>}
              </>
            ) : (
              !(error && !isFetching) && <span className="text-gray-600">{hint ?? 'Waiting for the model'}</span>
            )}
            {error && !isFetching && (
              <Remark tone="bad" role="alert">{getApiErrorMessage(error, `${modelName} gave no answer`)}</Remark>
            )}
          </div>
          <ol className="grid shrink-0 grid-cols-5 gap-0.5">
            {samples.map((one, i) => (
              <li key={one.id}>
                <button type="button" onClick={() => onShow(i)} aria-current={i === at || undefined} aria-label={`${one.filename}${shown[i] ? `, ${shown[i].found} found` : ''}`} className="group relative block w-full focus-visible:-outline-offset-2">
                  <Preview picture={shown[i]?.picture ?? { ...one, annotation_summary: null }} size="1x" isDashed strokeWidth={1} className="h-28 w-full max-sm:h-14" />
                  {/* Over the picture, so that it takes no room */}
                  <span aria-hidden="true" className={cn('absolute inset-0 border-brand-500', i === at ? 'border-3' : 'group-hover:border-2')} />
                  <span className="type-figure absolute bottom-1 right-1 flex min-h-4 min-w-4 items-center justify-center rounded-xs bg-white px-1 text-gray-900">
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
