import type { Detections, Outcome } from '@/lib/detections'
import type { ImageData, Label } from '@/types/annotations'
import type { AvailableModel } from '@/types/byom'

/** What every panel of an AI tool gets. */
export interface PanelProps {
  labels: Label[]
  selectedLabelId: string | null
  currentImage: ImageData | null
  images: ImageData[]
  selectedModel: AvailableModel
  onAnnotationsCreated: (results: Detections) => Promise<Outcome>
  onClose: () => void
}
