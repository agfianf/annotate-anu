import { useCallback, useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { describeServiceError } from '../lib/api-error'
import { mainOutline, type Detections, type Outcome } from '../lib/detections'
import { sam3Client } from '../lib/sam3-client'
import type { ImageData } from '../types/annotations'
import { promptImage } from './usePreparedImage'

interface MagicSelectOptions {
  image: ImageData | undefined
  labelId: string | null
  modelId: string | undefined
  onFound: (found: Detections) => Promise<Outcome>
}

/** Magic Select: SAM3 returns the outline of the object that was clicked. */
export function useMagicSelect(options: MagicSelectOptions) {
  const [isLoading, setIsLoading] = useState(false)
  const latest = useRef(options)
  useEffect(() => { latest.current = options })
  const busy = useRef(false)

  const select = useCallback(async ({ x, y }: { x: number; y: number }) => {
    const { image, labelId, modelId, onFound } = latest.current
    if (!image || busy.current) return
    if (!labelId) {
      toast.error('Select a label first')
      return
    }
    busy.current = true
    setIsLoading(true)
    try {
      const { data } = await sam3Client.pointPrompt({
        ...await promptImage(image, 'points'), points: [[Math.round(x), Math.round(y)]], point_labels: [1], simplify_tolerance: 1.5,
      })
      if (!data.num_objects) {
        toast.error('Nothing found there. Try clicking nearer the object centre.')
        return
      }
      const hasMask = !!mainOutline(data.masks?.[0]?.polygons ?? [])
      const { added } = await onFound({
        boxes: [data.boxes[0]], masks: hasMask ? [data.masks[0]] : [], scores: [data.scores[0]],
        annotationType: hasMask ? 'polygon' : 'bbox', imageId: image.id, labelId, modelId,
      })
      if (added === 0) toast('This object is already there', { id: 'magic' })
    } catch (error) {
      console.error('Magic select failed:', error)
      toast.error(describeServiceError(error, 'SAM3'))
    } finally {
      busy.current = false
      setIsLoading(false)
    }
  }, [])

  return { select, isLoading }
}
