import { useEffect, useRef, useState } from 'react'
import { simplifyApi, type PolygonScope } from '@/lib/api-client'
import { describeServiceError } from '@/lib/api-error'
import { generateUUID } from '@/lib/utils'

/** What a run on the server has done so far, or what was put back of it. */
export interface SimplifyRun {
  isUndo: boolean
  state: 'running' | 'stopped' | 'done'
  /** Polygons that were looked at. */
  seen: number
  /** Polygons that are different now. */
  polygons: number
  pointsBefore: number
  pointsAfter: number
  /** Polygons that somebody edited since, so that they were not put back. */
  changedSince: number
  /** Polygons in jobs that were approved since, which this user may not change. */
  leftApproved: number
  error?: string
}

/** What one request did. */
interface Part extends Partial<Omit<SimplifyRun, 'isUndo' | 'state' | 'error'>> { imageIds: string[]; isLast: boolean }

const NOTHING = { seen: 0, polygons: 0, pointsBefore: 0, pointsAfter: 0, changedSince: 0, leftApproved: 0 }

/** Simplifies on the server, one part after the other, so that it can be stopped and a failure loses nothing. `onChanged` gets the job images that are different from before, also when only some of the parts were done. After a failure it gets null: what was on its way may be done, and nobody knows on which images. */
export function useSimplifyRun(projectId: string | number | undefined, onChanged: (jobImageIds: string[] | null) => void) {
  const [run, setRun] = useState<SimplifyRun | null>(null)
  const isStopped = useRef(false)
  const next = useRef<() => Promise<Part>>(null)
  const started = useRef<string>(null)
  // Who closes the page stops it after the part that is on its way
  useEffect(() => {
    isStopped.current = false
    return () => { isStopped.current = true }
  }, [])

  /** All parts that are left. */
  const goOn = async () => {
    isStopped.current = false
    setRun(run => run && { ...run, state: 'running', error: undefined })
    const changed = new Set<string>()
    let isDone = false
    let error: string | undefined
    try {
      while (!isDone && !isStopped.current) {
        const { imageIds, isLast, ...counts } = await next.current!()
        isDone = isLast
        imageIds.forEach(id => changed.add(id))
        setRun(run => run && { ...run, ...Object.fromEntries(Object.entries(counts).map(([name, count]) => [name, run[name as keyof typeof NOTHING] + count])) })
      }
    } catch (failure) {
      error = describeServiceError(failure)
    }
    setRun(run => run && { ...run, state: isDone ? 'done' : 'stopped', error })
    if (error !== undefined) onChanged(null)
    else if (changed.size > 0) onChanged([...changed])
  }

  const start = (scope: PolygonScope, tolerance: number) => {
    const runId = started.current = generateUUID()
    let after: string | null = null
    next.current = async () => {
      const part = await simplifyApi.part(projectId!, scope, { run_id: runId, tolerance, after })
      after = part.next
      return { imageIds: part.image_ids, isLast: after === null, seen: part.seen, polygons: part.polygons, pointsBefore: part.points_before, pointsAfter: part.points_after }
    }
    setRun({ ...NOTHING, isUndo: false, state: 'running' })
    return goOn()
  }

  /** Puts the points of a run back, by default of the one that was started here. */
  const undo = (runId = started.current) => {
    next.current = async () => {
      const part = await simplifyApi.undoPart(projectId!, runId!)
      return { imageIds: part.image_ids, isLast: part.is_done, polygons: part.restored, changedSince: part.changed_since, leftApproved: part.left_approved }
    }
    setRun({ ...NOTHING, isUndo: true, state: 'running' })
    return goOn()
  }

  return { run, start, undo, goOn, stop: () => { isStopped.current = true } }
}
