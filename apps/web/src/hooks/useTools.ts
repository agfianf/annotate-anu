import { useCallback, useState } from 'react'
import type { PromptBox } from '../components/canvas/DraftLayer'
import type { Tool } from '../types/annotations'
import type { AvailableModel } from '../types/byom'

/** The panel of an AI tool, open beside the toolbar. */
export type AiPanel = 'text-prompt' | 'bbox-prompt' | 'auto-detect' | 'classify' | 'moondream-detect' | 'moondream-segment' | 'moondream-ocr'

const NEEDS: Record<AiPanel, keyof AvailableModel['capabilities']> = {
  'text-prompt': 'supports_text_prompt',
  'bbox-prompt': 'supports_bbox_prompt',
  'auto-detect': 'supports_auto_detect',
  classify: 'supports_classification',
  'moondream-detect': 'supports_detect',
  'moondream-segment': 'supports_segment',
  'moondream-ocr': 'supports_ocr',
}

export const canUse = (model: AvailableModel | undefined, panel: AiPanel) => !!model?.capabilities[NEEDS[panel]]

/** Choosing one of these closes the panels it does not go together with. Selecting still works beside a text prompt, for example. */
const CLOSES: Partial<Record<Tool, readonly AiPanel[] | 'all'>> = {
  select: ['bbox-prompt'],
  rectangle: ['text-prompt', 'bbox-prompt'],
  polygon: 'all',
  magic: 'all',
}

const NO_BOXES: PromptBox[] = []

/** The drawing tool, the open AI panel, and the boxes drawn as a prompt for the model, which are gone with the panel or the image. */
export function useTools(imageId: string | null) {
  const [tool, setTool] = useState<Tool>('select')
  const [panel, setPanel] = useState<AiPanel | null>(null)
  const [prompt, setPrompt] = useState<{ imageId: string | null; boxes: PromptBox[] }>({ imageId: null, boxes: NO_BOXES })

  const setPromptBoxes = useCallback((change: PromptBox[] | ((boxes: PromptBox[]) => PromptBox[])) => {
    setPrompt(now => {
      const boxes = now.imageId === imageId ? now.boxes : NO_BOXES
      return { imageId, boxes: typeof change === 'function' ? change(boxes) : change }
    })
  }, [imageId])

  const closePanel = useCallback(() => {
    setPanel(null)
    setPromptBoxes(NO_BOXES)
  }, [setPromptBoxes])

  const togglePanel = (name: AiPanel) => {
    if (panel === name) {
      closePanel()
      return
    }
    setPanel(name)
    setPromptBoxes(NO_BOXES)
    if (name === 'bbox-prompt') setTool('rectangle')
    if (name === 'text-prompt') setTool('select')
  }

  const chooseTool = (next: Tool) => {
    const closes = CLOSES[next]
    if (panel && (closes === 'all' || closes?.includes(panel))) closePanel()
    setTool(next)
  }

  return { tool, setTool, chooseTool, panel, togglePanel, closePanel, promptBoxes: prompt.imageId === imageId ? prompt.boxes : NO_BOXES, setPromptBoxes }
}

export type Tools = ReturnType<typeof useTools>
