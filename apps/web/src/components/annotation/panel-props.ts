import type { Detections, Outcome } from '@/lib/detections'
import type { ModelSettings } from '@/lib/model-settings'
import type { ImageData, Label } from '@/types/annotations'
import type { AvailableModel } from '@/types/byom'

/** What every panel of an AI tool gets. */
export interface PanelProps {
  labels: Label[]
  selectedLabelId: string | null
  currentImage: ImageData | null
  images: ImageData[]
  selectedModel: AvailableModel
  /** How the project uses the model. Null for images that are in no project: then it is set in the panel. */
  settings: ModelSettings | null
  projectId: number | null
  onAnnotationsCreated: (results: Detections) => Promise<Outcome>
  onClose: () => void
}
