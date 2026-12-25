import type { ComponentType, ReactNode } from 'react'
import { FileText, Keyboard, Maximize2, MousePointer, Pentagon, Redo, Scissors, Square, Target, Undo, Wand2, ZoomIn, ZoomOut } from '@/components/ui/icons'
import { canUse, type AiPanel, type Tools } from '@/hooks/useTools'
import type { Tool } from '@/types/annotations'
import type { AvailableModel } from '@/types/byom'
import { AutoDetectIcon, BboxPromptIcon, ClassifyIcon, TextPromptIcon } from './annotation/tool-icons'
import { ToolButton, type ToolButtonProps } from './annotation/ToolButton'

type Icon = ComponentType<{ className?: string }>

const DRAWING: Array<{ tool: Tool; icon: Icon; name: string; description: string; shortcut: string; color?: ToolButtonProps['color'] }> = [
  { tool: 'select', icon: MousePointer, name: 'Select', description: 'Select annotations or drag to move them around the canvas', shortcut: 'V' },
  { tool: 'rectangle', icon: Square, name: 'Rectangle', description: 'Click and drag to draw rectangular bounding boxes for object annotation', shortcut: 'R' },
  { tool: 'polygon', icon: Pentagon, name: 'Polygon', description: 'Click multiple points to draw custom polygon shapes around objects', shortcut: 'P' },
  { tool: 'magic', icon: Wand2, name: 'Magic Select', description: 'Click an object and SAM3 segments that whole instance with the selected label. Then Alt + click leaves a part out, and Shift + click adds one', shortcut: 'G', color: 'purple' },
]

const AI: Array<{ panel: AiPanel; icon: Icon; name: string; description: string; color: ToolButtonProps['color']; missing: string }> = [
  { panel: 'text-prompt', icon: TextPromptIcon, name: 'Text Prompt', description: "AI generates segmentation masks from text descriptions (e.g., 'person', 'car', 'tree')", color: 'purple', missing: 'text prompts' },
  { panel: 'bbox-prompt', icon: BboxPromptIcon, name: 'Bbox Prompt', description: 'Draw bounding boxes to prompt AI for precise object segmentation', color: 'blue', missing: 'bbox prompts' },
  { panel: 'auto-detect', icon: AutoDetectIcon, name: 'Auto-Detect', description: 'Automatically detect all objects in the image without prompts', color: 'orange', missing: 'auto-detection' },
  { panel: 'classify', icon: ClassifyIcon, name: 'Classify', description: 'Classify the entire image into categories', color: 'violet', missing: 'classification' },
]

/** Only shown for models that have them. */
const MOONDREAM: Array<{ panel: AiPanel; icon: Icon; name: string; description: string; color: ToolButtonProps['color'] }> = [
  { panel: 'moondream-detect', icon: Target, name: 'Moondream Detect', description: 'Zero-shot object detection - describe any object to find it', color: 'cyan' },
  { panel: 'moondream-segment', icon: Scissors, name: 'Moondream Segment', description: 'Get precise segmentation masks for objects', color: 'teal' },
  { panel: 'moondream-ocr', icon: FileText, name: 'Moondream OCR', description: 'Extract text from images (OCR)', color: 'indigo' },
]

const Group = ({ name, children }: { name: string; children: ReactNode }) => (
  <div role="group" aria-label={name} className="w-full flex flex-col items-center gap-2 border-b border-gray-300 pb-3 mb-1 last:border-0 last:pb-0 last:mb-0">{children}</div>
)

interface LeftSidebarProps {
  tools: Tools
  /** Undefined when the project allows none. */
  selectedModel: AvailableModel | undefined
  /** Why nothing can be drawn at all, for example because there is no image. */
  blocked?: string
  /** Why the annotations cannot be changed, though they can be looked at. */
  readOnly?: string
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  onZoomIn: () => void
  onZoomOut: () => void
  onAutofit: () => void
  onShowShortcuts: () => void
  /** The open AI panel. */
  children?: ReactNode
}

export function LeftSidebar({
  tools, selectedModel, blocked, readOnly, canUndo, canRedo, onUndo, onRedo, onZoomIn, onZoomOut, onAutofit, onShowShortcuts, children,
}: LeftSidebarProps) {
  const { tool: current, panel: open } = tools
  const moondream = MOONDREAM.filter(({ panel }) => canUse(selectedModel, panel))

  return (
    <div className="shrink-0 flex border-r border-gray-200">
      <div className="w-16 glass flex flex-col items-center py-4 gap-2 border-r border-gray-200 overflow-y-auto overflow-x-hidden">
        <Group name="Drawing tools">
          {DRAWING.map(({ tool, icon: Icon, ...button }) => (
            <ToolButton
              key={tool} {...button} icon={<Icon className="w-5 h-5" />} isActive={current === tool} onClick={() => tools.chooseTool(tool)}
              blocked={blocked ?? (tool === 'select' ? undefined : readOnly) ?? (tool === 'polygon' && open === 'bbox-prompt' ? 'The bbox prompt takes rectangles only. Close its panel to draw polygons.' : undefined)}
            />
          ))}
        </Group>
        <Group name="AI tools">
          {AI.map(({ panel, icon: Icon, missing, ...button }) => (
            <ToolButton
              key={panel} {...button} icon={<Icon className="w-5 h-5" />} hasPanel isActive={open === panel} onClick={() => tools.togglePanel(panel)}
              blocked={readOnly ? readOnly : !selectedModel ? blocked ?? 'No model is configured for this project' : canUse(selectedModel, panel) ? blocked : `${selectedModel.name} does not support ${missing}`}
            />
          ))}
        </Group>
        {moondream.length > 0 && (
          <Group name="Moondream tools">
            {moondream.map(({ panel, icon: Icon, ...button }) => (
              <ToolButton key={panel} {...button} icon={<Icon className="w-5 h-5" />} hasPanel isActive={open === panel} onClick={() => tools.togglePanel(panel)} blocked={blocked ?? readOnly} />
            ))}
          </Group>
        )}
        <div className="flex-1" />
        <Group name="View">
          <ToolButton icon={<ZoomIn className="w-5 h-5" />} name="Zoom In" description="Zoom into the canvas to see more detail" shortcut="+" onClick={onZoomIn} blocked={blocked} />
          <ToolButton icon={<ZoomOut className="w-5 h-5" />} name="Zoom Out" description="Zoom out to see more of the canvas" shortcut="-" onClick={onZoomOut} blocked={blocked} />
          <ToolButton icon={<Maximize2 className="w-5 h-5" />} name="Autofit" description="Fit the entire image to the screen viewport" shortcut="Ctrl+0" onClick={onAutofit} blocked={blocked} />
        </Group>
        <Group name="History">
          <ToolButton icon={<Undo className="w-5 h-5" />} name="Undo" description="Undo your last annotation change" shortcut="Ctrl+Z" onClick={onUndo} blocked={readOnly ? readOnly : canUndo ? undefined : 'Nothing to undo on this image'} />
          <ToolButton icon={<Redo className="w-5 h-5" />} name="Redo" description="Redo the previously undone change" shortcut="Ctrl+Shift+Z" onClick={onRedo} blocked={readOnly ? readOnly : canRedo ? undefined : 'Nothing to redo on this image'} />
        </Group>
        <Group name="Help">
          <ToolButton icon={<Keyboard className="w-5 h-5" />} name="Shortcuts" description="View all available keyboard shortcuts and hotkeys" shortcut="?" onClick={onShowShortcuts} />
        </Group>
      </div>
      {/* On a narrow window there is no room beside the image, so it covers the lower part and leaves the image in the middle visible */}
      {children && <div className="w-80 glass-strong overflow-y-auto max-md:absolute max-md:z-20 max-md:bottom-0 max-md:left-16 max-md:right-0 max-md:w-auto max-md:h-[45%] max-md:border-t max-md:border-gray-300 max-md:bg-white max-md:shadow-xl">{children}</div>}
    </div>
  )
}
