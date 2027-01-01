import { useState, type ComponentType, type ReactNode } from 'react'
import { FileText, Keyboard, MousePointer, Pentagon, Redo, Scissors, Square, Target, Undo, Wand2 } from '@/components/ui/icons'
import { canUse, type AiPanel, type Tools } from '@/hooks/useTools'
import type { Annotation, Label, Tool } from '@/types/annotations'
import type { AvailableModel } from '@/types/byom'
import { AutoDetectIcon, BboxPromptIcon, ClassifyIcon, TextPromptIcon } from './annotation/tool-icons'
import { LabelMenu } from './annotation/LabelMenu'
import { ToolButton } from './annotation/ToolButton'

type Icon = ComponentType<{ className?: string }>

const DRAWING: Array<{ tool: Tool; icon: Icon; name: string; description: string; shortcut: string }> = [
  { tool: 'select', icon: MousePointer, name: 'Select', description: 'Select annotations or drag to move them around the canvas', shortcut: 'V' },
  { tool: 'rectangle', icon: Square, name: 'Rectangle', description: 'Click and drag to draw rectangular bounding boxes for object annotation', shortcut: 'R' },
  { tool: 'polygon', icon: Pentagon, name: 'Polygon', description: 'Click multiple points to draw custom polygon shapes around objects', shortcut: 'P' },
  { tool: 'magic', icon: Wand2, name: 'Magic Select', description: 'Click an object and SAM3 segments that whole instance with the selected label. Then Alt + click leaves a part out, and Shift + click adds one', shortcut: 'G' },
]

const AI: Array<{ panel: AiPanel; icon: Icon; name: string; description: string; missing: string }> = [
  { panel: 'text-prompt', icon: TextPromptIcon, name: 'Text Prompt', description: "AI generates segmentation masks from text descriptions (e.g., 'person', 'car', 'tree')", missing: 'text prompts' },
  { panel: 'bbox-prompt', icon: BboxPromptIcon, name: 'Bbox Prompt', description: 'Draw bounding boxes to prompt AI for precise object segmentation', missing: 'bbox prompts' },
  { panel: 'auto-detect', icon: AutoDetectIcon, name: 'Auto-Detect', description: 'Automatically detect all objects in the image without prompts', missing: 'auto-detection' },
  { panel: 'classify', icon: ClassifyIcon, name: 'Classify', description: 'Classify the entire image into categories', missing: 'classification' },
]

/** Only shown for models that have them. */
const MOONDREAM: Array<{ panel: AiPanel; icon: Icon; name: string; description: string }> = [
  { panel: 'moondream-detect', icon: Target, name: 'Moondream Detect', description: 'Zero-shot object detection - describe any object to find it' },
  { panel: 'moondream-segment', icon: Scissors, name: 'Moondream Segment', description: 'Get precise segmentation masks for objects' },
  { panel: 'moondream-ocr', icon: FileText, name: 'Moondream OCR', description: 'Extract text from images (OCR)' },
]

const Group = ({ name, children }: { name: string; children: ReactNode }) => (
  <div role="group" aria-label={name} className="flex w-full flex-col items-center gap-2 border-b border-rule px-1 pb-3 mb-1 last:mb-0 last:border-0 last:pb-0">{children}</div>
)

interface LeftSidebarProps {
  tools: Tools
  /** Empty where nothing may be drawn. */
  labels: Label[]
  /** The one for new shapes. */
  selectedLabelId: string | null
  onSelectLabel: (labelId: string) => void
  /** Those of the image on screen, for the counts in the list of labels. */
  annotations: Annotation[]
  /** Chooses the model of the AI tools, and stands above them. */
  modelButton: ReactNode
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
  onShowShortcuts: () => void
  /** The open AI panel. */
  children?: ReactNode
}

export function LeftSidebar({
  tools, labels, selectedLabelId, onSelectLabel, annotations, modelButton, selectedModel, blocked, readOnly, canUndo, canRedo, onUndo, onRedo, onShowShortcuts, children,
}: LeftSidebarProps) {
  const { tool: current, panel: open } = tools
  /** The tool whose list of labels is open. */
  const [list, setList] = useState<{ tool: Tool; name: string; anchor: HTMLElement } | null>(null)
  const inUse = labels.find(({ id }) => id === selectedLabelId)
  const moondream = MOONDREAM.filter(({ panel }) => canUse(selectedModel, panel))

  return (
    <div className="flex shrink-0 border-r border-rule bg-white">
      <div className="flex w-[71px] flex-col items-center gap-2 overflow-y-auto overflow-x-hidden py-3 max-md:w-16">
        <Group name="Drawing tools">
          {DRAWING.map(({ tool, icon: Icon, name, ...button }) => {
            const hasList = tool !== 'select' && labels.length > 1
            return (
              <ToolButton
                key={tool} {...button} name={name} icon={<Icon className="w-5 h-5" />} isActive={current === tool}
                swatch={tool !== 'select' && current === tool ? inUse?.color : undefined} isListOpen={hasList ? list?.tool === tool : undefined}
                // The tool is ready at once: whoever wants the label in use draws, and that closes the list
                onClick={anchor => {
                  // In use already, it only offers the labels: choosing it again would close the bbox prompt and lose its boxes
                  if (current !== tool || !hasList) tools.chooseTool(tool)
                  setList(hasList && list?.tool !== tool ? { tool, name, anchor } : null)
                }}
                blocked={blocked ?? (tool === 'select' ? undefined : readOnly) ?? (tool === 'polygon' && open === 'bbox-prompt' ? 'The bbox prompt takes rectangles only. Close its panel to draw polygons.' : undefined)}
              />
            )
          })}
        </Group>
        <Group name="AI tools">
          {modelButton}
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
        <Group name="History">
          <ToolButton icon={<Undo className="w-5 h-5" />} name="Undo" description="Undo your last annotation change" shortcut="Ctrl+Z" onClick={onUndo} blocked={readOnly ? readOnly : canUndo ? undefined : 'Nothing to undo on this image'} />
          <ToolButton icon={<Redo className="w-5 h-5" />} name="Redo" description="Redo the previously undone change" shortcut="Ctrl+Shift+Z" onClick={onRedo} blocked={readOnly ? readOnly : canRedo ? undefined : 'Nothing to redo on this image'} />
        </Group>
        <Group name="Help">
          <ToolButton icon={<Keyboard className="w-5 h-5" />} name="Shortcuts" description="View all available keyboard shortcuts and hotkeys" shortcut="?" onClick={onShowShortcuts} />
        </Group>
      </div>
      {list && (
        <LabelMenu
          key={list.tool} title={`Label for ${list.name}`} labels={labels} selectedLabelId={selectedLabelId} annotations={annotations} anchor={list.anchor} isBeside
          onSelect={onSelectLabel} onClose={() => setList(null)}
        />
      )}
      {/* On a narrow window there is no room beside the image, so it covers the lower part and leaves the image in the middle visible */}
      {children && <div className="w-80 border-l border-rule bg-white overflow-y-auto max-md:absolute max-md:z-20 max-md:bottom-0 max-md:left-16 max-md:right-0 max-md:w-auto max-md:h-[45%] max-md:border-t max-md:shadow-xl">{children}</div>}
    </div>
  )
}
