import { AutoDetectPanel } from '@/components/AutoDetectPanel'
import { BboxPromptPanel } from '@/components/BboxPromptPanel'
import { ClassificationPanel } from '@/components/ClassificationPanel'
import { MoondreamDetectPanel } from '@/components/MoondreamDetectPanel'
import { MoondreamOCRPanel } from '@/components/MoondreamOCRPanel'
import { MoondreamSegmentPanel } from '@/components/MoondreamSegmentPanel'
import { TextPromptPanel, type TextPromptPanelProps } from '@/components/TextPromptPanel'
import type { PromptBox } from '@/components/canvas/DraftLayer'
import type { AiPanel } from '@/hooks/useTools'
import type { Annotation } from '@/types/annotations'

interface AiPanelsProps extends TextPromptPanelProps {
  panel: AiPanel
  loadAllAnnotations: () => Promise<Annotation[]>
  promptBoxes: PromptBox[]
  onPromptBoxesChange: (boxes: PromptBox[]) => void
}

/** The panel of the open AI tool. */
export function AiPanels({ panel, loadAllAnnotations, promptBoxes, onPromptBoxesChange, ...props }: AiPanelsProps) {
  switch (panel) {
    case 'text-prompt': return <TextPromptPanel {...props} />
    case 'bbox-prompt': return <BboxPromptPanel {...props} promptBoxes={promptBoxes} onPromptBoxesChange={onPromptBoxesChange} />
    case 'auto-detect': return <AutoDetectPanel {...props} loadAllAnnotations={loadAllAnnotations} />
    case 'classify': return <ClassificationPanel {...props} />
    case 'moondream-detect': return <MoondreamDetectPanel {...props} />
    case 'moondream-segment': return <MoondreamSegmentPanel {...props} />
    case 'moondream-ocr': return <MoondreamOCRPanel {...props} />
  }
}
