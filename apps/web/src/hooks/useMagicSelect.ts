import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import type { MagicPart } from '../components/canvas/gestures'
import { describeServiceError } from '../lib/api-error'
import { mainOutline, type Detections, type Outcome } from '../lib/detections'
import { isInside, lastObject, type MagicStep } from '../lib/magic-clicks'
import { sam3Client } from '../lib/sam3-client'
import type { Annotation, ImageData } from '../types/annotations'
import { promptImage } from './usePreparedImage'

interface MagicSelectOptions {
  image: ImageData | undefined
  /** Of that image. */
  annotations: readonly Annotation[]
  labelId: string | null
  modelId: string | undefined
  onFound: (found: Detections) => Promise<Outcome>
  onUpdate: (annotation: Annotation) => void
}

/** Magic Select: SAM3 returns the outline of the object that was clicked. More clicks say what else belongs to it and what does not. */
export function useMagicSelect(options: MagicSelectOptions) {
  const [isLoading, setIsLoading] = useState(false)
  const latest = useRef(options)
  useEffect(() => { latest.current = options })
  const busy = useRef(false)
  const [steps, setSteps] = useState<MagicStep[]>([])
  const last = useMemo(() => lastObject(steps, options.annotations), [steps, options.annotations])
  const latestLast = useRef(last)
  useEffect(() => { latestLast.current = last })

  const select = useCallback(async ({ x, y }: { x: number; y: number }, part: MagicPart) => {
    const { image, labelId, modelId, onFound } = latest.current
    if (!image || busy.current) return
    const object = part === 'new' ? null : latestLast.current
    if (part !== 'new' && !object) {
      toast.error('Click an object first. Then hold Alt and click what does not belong to it, or Shift and click what does.', { id: 'magic' })
      return
    }
    if (!object && !labelId) {
      toast.error('Select a label first')
      return
    }
    const clicks = [...(object?.step.clicks ?? []), { x: Math.round(x), y: Math.round(y), isPart: part !== 'exclude' }]
    busy.current = true
    setIsLoading(true)
    try {
      const { data } = await sam3Client.pointPrompt({
        ...await promptImage(image, 'points'), points: clicks.map(({ x, y }) => [x, y]), point_labels: clicks.map(({ isPart }) => isPart ? 1 : 0), simplify_tolerance: 1.5,
      })
      const found = data.num_objects > 0 ? mainOutline(data.masks?.[0]?.polygons ?? [])?.map(([x, y]) => ({ x, y })) : undefined
      if (object) {
        // Meanwhile it may have been changed or deleted, or another image be on screen
        if (latest.current.image?.id !== image.id || latestLast.current?.shape.id !== object.shape.id) return
        if (!found) {
          toast.error('Nothing would be left of the object, so it stays as it was.', { id: 'magic' })
          return
        }
        setSteps(steps => [...steps, { outline: found, clicks }])
        latest.current.onUpdate({ ...latestLast.current.shape, points: found })
        if (part === 'exclude' && isInside(clicks.at(-1)!, found)) toast('SAM3 still takes this for a part of the object. Another Alt + click near it can help.', { id: 'magic' })
        return
      }
      if (!data.num_objects) {
        toast.error('Nothing found there. Try clicking nearer the object centre.')
        return
      }
      const { added } = await onFound({
        boxes: [data.boxes[0]], masks: found ? [data.masks[0]] : [], scores: [data.scores[0]],
        annotationType: found ? 'polygon' : 'bbox', imageId: image.id, labelId: labelId!, modelId,
      })
      setSteps(found ? [{ outline: found, clicks }] : [])
      if (added === 0) toast('This object is already there', { id: 'magic' })
    } catch (error) {
      console.error('Magic select failed:', error)
      toast.error(describeServiceError(error, 'SAM3'))
    } finally {
      busy.current = false
      setIsLoading(false)
    }
  }, [])

  return { select, isLoading, /** Whether there is an object that more clicks can change. */ canRefine: last !== null }
}
