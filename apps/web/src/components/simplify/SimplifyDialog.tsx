import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Loader2 } from '@/components/ui/icons'
import { Modal } from '@/components/ui/Modal'
import { ProgressLine } from '@/components/ui/ProgressBar'
import { simplifyApi, type PolygonScope } from '@/lib/api-client'
import { describeServiceError } from '@/lib/api-error'
import { formatRelativeTime, percent, plural } from '@/lib/format'
import { countSimplified, DEFAULT_LEVEL, SIMPLIFY_LEVELS, simplifiedPolygons, type SimplifyExample } from '@/lib/simplify'
import { invalidateShapes } from '@/lib/queries'
import { cn } from '@/lib/utils'
import type { PolygonAnnotation } from '@/types/annotations'
import { useSimplifyRun, type SimplifyRun } from './useSimplifyRun'

/** Some polygons to choose from: those that the page has itself, or those of a part of the project. */
export type SimplifyPlace = { name: string } & ({ polygons: readonly PolygonAnnotation[]; scope?: undefined } | { scope: PolygonScope; polygons?: undefined })

interface SimplifyDialogProps {
  /** With one there is nothing to choose, and it stands in the title. */
  places: SimplifyPlace[]
  onClose: () => void
  /** For the places with a scope. */
  projectId?: string | number
  /** Saves what the server does not know yet, before it counts or changes anything. */
  prepare?: () => Promise<unknown>
  /** The server has changed these job images, or null when it may be any of them. For a page that keeps shapes of its own. */
  onChanged?: (jobImageIds: string[] | null) => void
  /** Changes polygons that the page has itself. */
  onUpdate?: (polygons: PolygonAnnotation[]) => void
}

const TOLERANCES = SIMPLIFY_LEVELS.map(({ tolerance }) => tolerance)
const GOES_ON = 'flex items-center gap-2 text-sm text-gray-600'

/** Takes the points out of many polygons that hardly change their outlines: of one image, or of a set, a job, a task or the whole project. */
export function SimplifyDialog({ places, onClose, projectId, prepare, onChanged, onUpdate }: SimplifyDialogProps) {
  const queryClient = useQueryClient()
  const [position, setPosition] = useState(0)
  const [level, setLevel] = useState(DEFAULT_LEVEL)
  const [withApproved, setWithApproved] = useState(false)
  const { run, start, undo, goOn, stop } = useSimplifyRun(projectId, ids => {
    invalidateShapes(queryClient)
    onChanged?.(ids)
  })
  const place = places[position] ?? places[0]
  const scope = place.scope && { ...place.scope, include_approved: withApproved }

  const onServer = useQuery({
    queryKey: ['simplify-preview', projectId, place.name, withApproved],
    queryFn: async ({ signal }) => {
      await prepare?.()
      return simplifyApi.preview(projectId!, scope!, TOLERANCES, signal)
    },
    enabled: scope !== undefined && run === null, staleTime: 0, gcTime: 0, retry: false,
    // With approved jobs or without, the numbers stay in their place until the new ones are there
    placeholderData: (previous, query) => query?.queryKey[2] === place.name ? previous : undefined,
  })
  const here = useMemo(() => place.polygons && countSimplified(place.polygons, TOLERANCES), [place])
  const found = here ?? onServer.data
  const preview = here ? undefined : onServer.data
  const isCounting = !found || (!here && onServer.isPlaceholderData)
  const chosen = found?.levels[level]
  const about = preview?.is_estimate ? 'about ' : ''

  const simplify = async () => {
    const { tolerance } = SIMPLIFY_LEVELS[level]
    if (place.polygons) onUpdate?.(simplifiedPolygons(place.polygons, tolerance))
    else return start({ ...place.scope, include_approved: withApproved }, tolerance)
    onClose()
  }

  if (run) return <RunDialog run={run} total={run.isUndo ? undefined : found?.polygons} onStop={stop} onGoOn={() => void goOn()} onUndo={() => void undo()} onClose={onClose} />

  return (
    <Modal
      isOpen onClose={onClose} maxWidth="2xl"
      title={places.length > 1 ? 'Simplify polygons' : `Simplify the polygons of ${place.name}`}
      description="Takes out points that hardly change the outline."
      footer={
        <>
          <p className="mr-auto text-sm text-gray-600">{scope ? 'You can undo it for 30 days.' : 'Ctrl+Z undoes it.'}</p>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => void simplify()} disabled={isCounting || !chosen?.polygons} className="min-w-52">
            Simplify {chosen && !isCounting && `${about}${plural(chosen.polygons, 'polygon')}`}
          </Button>
        </>
      }
    >
      <div className="space-y-6">
        {places.length > 1 && (
          <div role="radiogroup" aria-label="Which polygons" className="flex flex-wrap gap-2">
            {places.map(({ name }, i) => (
              <button
                key={name} type="button" role="radio" aria-checked={place === places[i]} onClick={() => setPosition(i)}
                className={cn('h-9 rounded-xs border px-3 text-sm transition-colors', place === places[i] ? 'border-brand-600 bg-brand-50 font-medium text-brand-700' : 'border-(--control-line) text-gray-900 hover:border-brand-300')}
              >
                {name}
              </button>
            ))}
          </div>
        )}

        {onServer.error && !here ? (
          <p role="alert" className="text-sm text-red-700">
            The polygons could not be counted. {describeServiceError(onServer.error)} <button type="button" onClick={() => void onServer.refetch()} className="font-medium underline">Try again</button>
          </p>
        ) : (
          <p role="status" className="text-sm text-gray-800">
            {!found ? <span className={GOES_ON}><Loader2 className="size-4 animate-spin" />Counting the points...</span>
              : found.polygons === 0 ? 'No polygon here has a point to spare.'
                : <><span className="type-figure">{found.points.toLocaleString()}</span> points in {plural(found.polygons, 'polygon')} on {plural(found.images, 'image')}</>}
          </p>
        )}

        {(!found || found.polygons > 0) && !(onServer.error && !here) && (
          <>
            <div role="radiogroup" aria-label="How much" className={cn('grid gap-2 transition-opacity sm:grid-cols-3', isCounting && 'opacity-60')}>
              {SIMPLIFY_LEVELS.map(({ name, about: looks }, i) => {
                const counts = found?.levels[i]
                return (
                  <button
                    key={name} type="button" role="radio" aria-checked={i === level} onClick={() => setLevel(i)}
                    className={cn('rounded-xs border p-3 text-left transition-colors', i === level ? 'border-brand-600 bg-brand-50' : 'border-(--control-line) hover:border-brand-300')}
                  >
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="text-sm font-semibold text-gray-900">{name}</span>
                      <span className="type-figure text-gray-900">{counts && found ? `-${percent(found.points - counts.points, found.points)}%` : ' '}</span>
                    </span>
                    <span className="mt-0.5 block text-xs text-gray-600">{looks}</span>
                    <span className="type-figure mt-2 block text-gray-700">{counts ? `${about}${counts.points.toLocaleString()} points` : ' '}</span>
                  </button>
                )
              })}
            </div>
            <div className="grid grid-cols-3 gap-2">
              <p className="col-span-3 text-xs text-gray-600">Examples from these polygons with {SIMPLIFY_LEVELS[level].name}</p>
              {found ? found.examples.map(example => <Example key={example.id} example={example} level={level} />)
                : TOLERANCES.map(tolerance => <div key={tolerance} className="skeleton aspect-square rounded-xs" />)}
            </div>
          </>
        )}

        {preview && preview.approved_jobs > 0 && (preview.may_include_approved ? (
          <label className="flex cursor-pointer items-center gap-2 text-sm text-gray-800">
            <input type="checkbox" checked={withApproved} onChange={event => setWithApproved(event.target.checked)} className="size-4 accent-brand-600" />
            Also in {plural(preview.approved_jobs, 'approved job')}
          </label>
        ) : <p className="text-sm text-gray-600">{plural(preview.approved_jobs, 'approved job')} {preview.approved_jobs === 1 ? 'stays as it is' : 'stay as they are'}.</p>)}

        {preview?.last_run && (
          <p className="border-t border-rule pt-4 text-sm text-gray-600">
            You simplified {plural(preview.last_run.polygons, 'polygon')} of this project {formatRelativeTime(preview.last_run.created_at)}.{' '}
            <button type="button" onClick={() => void undo(preview.last_run!.run_id)} className="font-medium text-brand-700 underline-offset-4 hover:underline">Undo that</button>
          </p>
        )}
      </div>
    </Modal>
  )
}

/** What is going on, and how it went. */
function RunDialog({ run, total, onStop, onGoOn, onUndo, onClose }: { run: SimplifyRun; /** Polygons to look at, for as long as they are counted. */ total?: number; onStop: () => void; onGoOn: () => void; onUndo: () => void; onClose: () => void }) {
  const isRunning = run.state === 'running'
  const [isStopping, setIsStopping] = useState(false)
  const changed = plural(run.polygons, 'polygon')
  const title = run.isUndo ? (isRunning ? 'Putting the points back' : run.state === 'done' && run.leftApproved === 0 ? 'The points are back' : 'Not all points are back')
    : isRunning ? 'Simplifying polygons' : run.state === 'done' ? 'Polygons simplified' : 'Stopped on the way'
  return (
    <Modal
      isOpen onClose={onClose} blocking={isRunning} maxWidth="md" title={title}
      footer={isRunning ? (
        <Button variant="outline" disabled={isStopping} onClick={() => { setIsStopping(true); onStop() }}>{isStopping ? 'Stopping...' : 'Stop'}</Button>
      ) : (
        <>
          {!run.isUndo && run.polygons > 0 && <Button variant="outline" onClick={() => { setIsStopping(false); onUndo() }}>Undo</Button>}
          {run.state === 'stopped' && <Button variant="outline" onClick={() => { setIsStopping(false); onGoOn() }}>Go on</Button>}
          <Button onClick={onClose}>Close</Button>
        </>
      )}
    >
      <div className="space-y-3 text-sm text-gray-800" role="status">
        {run.error && <p role="alert" className="text-red-700">{run.error}</p>}
        {isRunning && !run.isUndo && !!total && <ProgressLine done={Math.min(run.seen, total)} total={total} />}
        {isRunning && (run.isUndo || !total) && <p className={GOES_ON}><Loader2 className="size-4 animate-spin" />{changed}</p>}
        {!isRunning && (run.isUndo ? <p>{changed} {run.polygons === 1 ? 'has its' : 'have their'} points back.</p>
          : <p>{changed} went from <span className="type-figure">{run.pointsBefore.toLocaleString()}</span> to <span className="type-figure">{run.pointsAfter.toLocaleString()}</span> points.</p>)}
        {!isRunning && run.leftApproved > 0 && <p className="text-gray-600">{plural(run.leftApproved, 'polygon')} {run.leftApproved === 1 ? 'is' : 'are'} in jobs that were approved since. A maintainer has to return them first.</p>}
        {!isRunning && run.changedSince > 0 && <p className="text-gray-600">{plural(run.changedSince, 'polygon')} {run.changedSince === 1 ? 'was' : 'were'} edited since and {run.changedSince === 1 ? 'stays' : 'stay'} as {run.changedSince === 1 ? 'it is' : 'they are'}.</p>}
      </div>
    </Modal>
  )
}

/** The old outline in grey below the new one, with the points that are left. */
function Example({ example: { width, height, before, after }, level }: { example: SimplifyExample; level: number }) {
  const line = after[level]
  const side = Math.max(width, height, 1)
  const edge = side * 0.06
  const text = (points: Array<[number, number]>) => points.map(point => point.join()).join(' ')
  return (
    <figure className="min-w-0 rounded-xs border border-rule">
      <svg aria-hidden viewBox={`${(width - side) / 2 - edge} ${(height - side) / 2 - edge} ${side + 2 * edge} ${side + 2 * edge}`} className="aspect-square w-full">
        <polygon points={text(before)} className="fill-gray-200 stroke-gray-400" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        <polygon points={text(line)} className="fill-none stroke-brand-600" strokeWidth={1.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        {line.length < 200 && line.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={side * 0.011} className="fill-brand-600" />)}
      </svg>
      <figcaption className="type-figure border-t border-rule px-2 py-1 text-gray-700">{before.length.toLocaleString()} → {line.length.toLocaleString()} points</figcaption>
    </figure>
  )
}
