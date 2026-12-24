import { useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { describeServiceError } from '@/lib/api-error'
import { describeOutcome, type Outcome } from '@/lib/detections'
import { isBuiltinSam3 } from '@/lib/inference-client'
import type { ImageData, Label } from '@/types/annotations'
import type { AvailableModel } from '@/types/byom'

export type ShapeKind = 'bbox' | 'polygon'

export const SHAPE_KINDS = [
  { value: 'polygon', name: 'Polygon / Mask', description: 'Precise segmentation masks following object contours' },
  { value: 'bbox', name: 'Bounding Box', description: 'Rectangular boxes around detected objects' },
] as const satisfies ReadonlyArray<{ value: ShapeKind; name: string; description: string }>

/** The label of what a tool finds: the one for new shapes, until another is chosen in the panel. */
export function useDetectionLabel(labels: Label[], selectedLabelId: string | null) {
  const [chosen, setChosen] = useState<{ labelId: string; insteadOf: string | null } | null>(null)
  const labelId = (chosen?.insteadOf === selectedLabelId ? chosen.labelId : selectedLabelId) ?? ''
  return [labels.some(l => l.id === labelId) ? labelId : '', (id: string) => setChosen({ labelId: id, insteadOf: selectedLabelId })] as const
}

/** How sure SAM3 has to be, and how detailed its outlines are. */
export function useMaskSettings(threshold: number) {
  const [settings, setSettings] = useState({ threshold, maskThreshold: threshold, isSimplified: false, tolerance: 1.5 })
  return {
    settings,
    change: (patch: Partial<typeof settings>) => setSettings(now => ({ ...now, ...patch })),
    parameters: { threshold: settings.threshold, mask_threshold: settings.maskThreshold, simplify_tolerance: settings.isSimplified ? settings.tolerance : 0, return_visualization: false },
  }
}

/** Something found on an image, which is gone when another image is shown: it must never end up there. */
export function useResultFor<T>(image: ImageData | null) {
  const [result, setResult] = useState<{ imageId: string; value: T } | null>(null)
  return [
    result && result.imageId === image?.id ? result.value : null,
    (imageId: string, value: T | null) => setResult(value === null ? null : { imageId, value }),
  ] as const
}

/** The field that says what to look for. It has the focus as soon as the panel opens, with the last text selected, so that typing replaces it. */
export function usePromptField() {
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    field.current?.focus({ preventScroll: true })
    field.current?.select()
  }, [])
  return {
    field,
    /** After a run. The focus stays where it is: whoever used the button may go on with a shortcut. */
    selectAgain: () => { if (document.activeElement === field.current) field.current?.select() },
  }
}

export const serviceName = (model: AvailableModel) => isBuiltinSam3(model) ? 'SAM3' : model.name

/** What went wrong, in the words of the model when it has some. */
export const failure = (error: unknown, model: AvailableModel) => {
  console.error(`${model.name} failed:`, error)
  return describeServiceError(error, serviceName(model))
}

export function announce(outcome: Outcome) {
  if (outcome.added > 0) toast.success(describeOutcome(outcome))
  else toast(describeOutcome(outcome))
}
