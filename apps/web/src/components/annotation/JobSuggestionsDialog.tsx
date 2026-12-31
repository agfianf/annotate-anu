import { useEffect, useMemo, useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Check, Loader2 } from '@/components/ui/icons'
import { Modal } from '@/components/ui/Modal'
import { useAuthenticatedImage } from '@/hooks/useAuthenticatedImage'
import { suggestionsApi, type SuggestionDecision, type SuggestionExample } from '@/lib/api-client'
import { describeServiceError } from '@/lib/api-error'
import { plural } from '@/lib/plural'
import { sumFrom } from '@/lib/suggestions'
import type { Label } from '@/types/annotations'
import { ConfidenceSlider } from './ConfidenceSlider'
import { dialogButton } from './dialog-styles'

/** The slider rests this long before examples are fetched for where it is. */
const SETTLE_MS = 250

function useSettled<T>(value: T): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), SETTLE_MS)
    return () => clearTimeout(timer)
  }, [value])
  return settled
}

function Example({ jobId, example: { id, confidence, outline }, label, isPale }: { jobId: string; example: SuggestionExample; label: Label | undefined; isPale: boolean }) {
  const { blobUrl, error } = useAuthenticatedImage(suggestionsApi.cropUrl(jobId, id))
  const points = outline.map(([x, y]) => `${x * 100},${y * 100}`).join(' ')
  const name = label?.name ?? 'Unknown'
  const line = { points, strokeWidth: 2, strokeLinejoin: 'round', vectorEffect: 'non-scaling-stroke' } as const
  return (
    <figure className="min-w-0">
      <div className="relative aspect-square overflow-hidden rounded-xs bg-gray-200">
        {blobUrl && <img src={blobUrl} alt={`${name} up close`} className="h-full w-full object-cover" />}
        {error && <span className="absolute inset-0 grid place-items-center p-2 text-center text-xs text-gray-600">No picture</span>}
        {blobUrl && (
          <svg aria-hidden viewBox="0 0 100 100" className={`absolute inset-0 h-full w-full ${isPale ? 'opacity-50' : ''}`}>
            <polygon {...line} fill={isPale ? 'none' : label?.color} fillOpacity={0.12} stroke="#ffffff" strokeOpacity={0.8} />
            <polygon {...line} fill="none" stroke={label?.color ?? '#f97316'} strokeDasharray="6 4" />
          </svg>
        )}
      </div>
      <figcaption className="mt-1 flex gap-1 text-xs font-medium text-gray-700"><span className="truncate">{name}</span><span className="tabular-nums">{Math.floor(confidence * 100 + 1e-6)}%</span></figcaption>
    </figure>
  )
}

interface JobSuggestionsDialogProps {
  jobId: string
  labels: Label[]
  percent: number
  onPercentChange: (percent: number) => void
  onClose: () => void
  onDecide: (decision: SuggestionDecision) => Promise<void>
}

/** Accept what is sure enough on every image of the job, with a look at what is just above and just below. */
export function JobSuggestionsDialog({ jobId, labels, percent, onPercentChange, onClose, onDecide }: JobSuggestionsDialogProps) {
  const { data: summary, error, refetch } = useQuery({ queryKey: ['suggestions', jobId], queryFn: () => suggestionsApi.summary(jobId) })
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set())
  const [isBusy, setIsBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  const labelsById = useMemo(() => new Map(labels.map(label => [label.id, label])), [labels])
  const found = summary?.labels ?? []
  const chosen = found.filter(({ label_id }) => !left.has(label_id))
  const byPercent = Array.from({ length: 101 }, (_, i) => chosen.reduce((sum, label) => sum + label.by_percent[i], 0))
  const open = chosen.reduce((sum, label) => sum + label.open, 0)
  const accepted = sumFrom(byPercent, percent)
  const imageCount = Object.keys(summary?.images ?? {}).length

  const question = useSettled(JSON.stringify([percent, left.size === 0 ? [] : chosen.map(label => label.label_id)]))
  const [askedPercent, askedLabels] = JSON.parse(question) as [number, string[]]
  const isSettled = question === JSON.stringify([percent, left.size === 0 ? [] : chosen.map(label => label.label_id)])
  const examples = useQuery({
    queryKey: ['suggestions', jobId, 'examples', askedPercent, askedLabels], queryFn: ({ signal }) => suggestionsApi.examples(jobId, askedPercent, askedLabels, signal),
    enabled: chosen.length > 0, placeholderData: keepPreviousData,
  })
  const images = isSettled && !examples.isPlaceholderData ? examples.data?.images : undefined

  const toggle = (id: string) => {
    const next = new Set(left)
    if (!next.delete(id)) next.add(id)
    setLeft(next)
  }
  const accept = async () => {
    setIsBusy(true)
    setFailure(null)
    try {
      await onDecide({ action: 'accept', min_percent: percent, ...(left.size > 0 ? { label_ids: chosen.map(label => label.label_id) } : {}) })
      onClose()
    } catch (error) {
      setFailure(`Nothing was accepted. ${describeServiceError(error)}`)
    } finally {
      setIsBusy(false)
    }
  }

  const row = (title: string, list: SuggestionExample[] | undefined, isPale: boolean) => (
    <section aria-label={title} className="min-w-0 flex-1">
      <h3 className="mb-2 text-sm font-semibold text-gray-900">{title}</h3>
      {list?.length === 0 ? <p className="text-sm text-gray-600">There are none.</p> : (
        <div className="grid grid-cols-3 gap-2.5">
          {list?.map(example => <Example key={example.id} jobId={jobId} example={example} label={labelsById.get(example.label_id)} isPale={isPale} />)
            ?? Array.from({ length: 6 }, (_, i) => <div key={i} className="mb-5 aspect-square animate-pulse rounded-xs bg-gray-200" />)}
        </div>
      )}
    </section>
  )

  return (
    <Modal
      isOpen onClose={onClose} blocking={isBusy} maxWidth="3xl" title="Suggestions in this job"
      description={summary ? `${plural(summary.open, 'suggestion')} in ${plural(imageCount, 'image')}` : 'Counting...'}
      footer={
        <>
          <p role={failure ? 'alert' : undefined} className={`mr-auto text-sm ${failure ? 'text-red-700' : 'text-gray-600'}`}>{failure ?? (summary && `${(summary.open - accepted).toLocaleString()} stay open. You can undo this in one step.`)}</p>
          <button onClick={onClose} disabled={isBusy} className={dialogButton.cancel}>Cancel</button>
          <button onClick={() => void accept()} disabled={isBusy || accepted === 0} className={`${dialogButton.confirm} flex min-w-56 items-center justify-center gap-2`}>
            {isBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" strokeWidth={2.2} />}
            Accept {accepted.toLocaleString()}{images !== undefined && accepted > 0 && ` in ${plural(images, 'image')}`}
          </button>
        </>
      }
    >
      {error && !summary ? (
        <p role="alert" className="text-sm text-red-700">The suggestions could not be counted. {describeServiceError(error)} <button onClick={() => void refetch()} className="font-medium underline">Try again</button></p>
      ) : (
        <div className="space-y-5 text-sm text-gray-700">
          <div role="group" aria-label="Labels to accept" className="flex max-h-28 flex-wrap gap-2 overflow-y-auto">
            {found.map(({ label_id, open }) => {
              const label = labelsById.get(label_id)
              const isOn = !left.has(label_id)
              return (
                <button
                  key={label_id} type="button" role="checkbox" aria-checked={isOn} onClick={() => toggle(label_id)}
                  className="flex h-8 items-center gap-1.5 rounded-xs border border-(--control-line) px-2.5 text-sm font-medium text-gray-900 hover:bg-band"
                >
                  <span className={`grid h-[15px] w-[15px] place-items-center rounded-xs ${isOn ? 'bg-primary text-primary-foreground' : 'border border-gray-400'}`}>{isOn && <Check className="h-[11px] w-[11px]" strokeWidth={3} />}</span>
                  <span className="h-[9px] w-[9px] rounded-xs" style={{ backgroundColor: label?.color }} />
                  <span className="max-w-40 truncate">{label?.name ?? 'Unknown'}</span>
                  <span className="font-normal text-gray-600 tabular-nums">{open.toLocaleString()}</span>
                </button>
              )
            })}
          </div>
          <ConfidenceSlider isLarge height={84} byPercent={byPercent} percent={percent} onChange={onPercentChange} />
          {open > 0 && (
            <div className="flex flex-col gap-6 sm:flex-row">
              {row('Just above, will be accepted', examples.data?.above, false)}
              {row('Just below, stay open', examples.data?.below, true)}
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
