import { useRef, useState, type CSSProperties, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Cpu, RefreshCw, Settings } from '@/components/ui/icons'
import { Tooltip, TooltipContent } from '@/components/ui/Tooltip'
import { onMenuKeyDown, usePopover } from '@/hooks/usePopover'
import { cn } from '@/lib/utils'
import type { AvailableModel } from '../types/byom'

interface ModelSelectorProps {
  selectedModel: AvailableModel | undefined
  allModels: AvailableModel[]
  onSelectModel: (id: string) => void
  /** Undefined where the models are set for the whole project. */
  onOpenSettings?: () => void
  onRefresh: () => void
  /** It is not known yet which models the project allows. */
  isLoading?: boolean
}

/** Which model the AI tools ask, as a button above them: what they can do depends on it. */
export function ModelSelector({ isLoading = false, ...props }: ModelSelectorProps) {
  const { selectedModel, allModels } = props
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [isPointed, setIsPointed] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const isMissing = !isLoading && allModels.length === 0
  const isBlocked = isLoading || isMissing
  const name = isLoading ? 'Loading' : isMissing ? 'No model' : selectedModel?.name ?? 'Choose'
  const explanation = isLoading ? 'The models are loading' : isMissing ? 'No model is configured for this project' : `${selectedModel && !selectedModel.is_healthy ? 'It does not answer at the moment. ' : ''}The AI tools below ask this model. Click to choose another one`
  return (
    <>
      <button
        ref={button} type="button" aria-haspopup="menu" aria-expanded={anchor !== null} aria-disabled={isBlocked} aria-label={isBlocked ? explanation : `Select Model: ${name}`}
        onClick={() => {
          setIsPointed(isBlocked)
          if (!isBlocked) setAnchor(open => open ? null : button.current)
        }}
        onPointerEnter={() => setIsPointed(true)} onPointerLeave={() => setIsPointed(false)}
        onFocus={event => { if (event.currentTarget.matches(':focus-visible')) setIsPointed(true) }} onBlur={() => setIsPointed(false)}
        className={cn(
          'relative flex w-full shrink-0 flex-col items-center gap-0.5 rounded-xs px-0.5 pb-1 pt-1.5 text-xs font-medium leading-[14px] transition-colors focus-visible:-outline-offset-2',
          isBlocked ? 'cursor-not-allowed! text-gray-400' : anchor ? 'bg-brand-50 text-gray-900' : 'text-gray-600 hover:bg-band hover:text-gray-900'
        )}
      >
        <span className="relative">
          <Cpu className="size-5" />
          {selectedModel && !selectedModel.is_healthy && <span aria-hidden="true" className="absolute -right-1 -top-0.5 size-2 rounded-full bg-red-600" />}
        </span>
        <span className="line-clamp-2 w-full break-words text-center">{name.replace(/ \(Built-in\)$/, '')}</span>
        <ChevronDown aria-hidden="true" className="absolute right-1 top-2 size-3 opacity-70" />
      </button>
      <Tooltip show={isPointed && anchor === null} anchorRef={button as RefObject<HTMLElement>} content={<TooltipContent title={isBlocked ? 'Model' : `Model: ${name}`} description={explanation} />} />
      {anchor && <ModelMenu {...props} anchor={anchor} onClose={() => setAnchor(null)} />}
    </>
  )
}

const Health = ({ model }: { model: AvailableModel }) => (
  <span
    role="img" title={model.is_healthy ? 'Healthy' : 'Unhealthy'} aria-label={model.is_healthy ? 'healthy' : 'unhealthy'}
    className={`w-2 h-2 shrink-0 rounded-full ${model.is_healthy ? 'bg-success-500' : 'bg-red-500'}`}
  />
)

const CAPABILITIES = [
  ['supports_text_prompt', 'text prompts'],
  ['supports_bbox_prompt', 'box prompts'],
  ['supports_auto_detect', 'auto-detect'],
  ['supports_classification', 'classify'],
] as const

const HEIGHT = 420

/** On the right of the button, and as far down as the window allows. */
function besideAnchor(anchor: HTMLElement): CSSProperties {
  const { top, right } = anchor.getBoundingClientRect()
  return { left: right + 12, top: Math.max(8, Math.min(top, innerHeight - HEIGHT - 8)) }
}

const focusClass = 'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600'

function ModelMenu({ selectedModel, allModels, onSelectModel, onOpenSettings, onRefresh, anchor, onClose }: Omit<ModelSelectorProps, 'isLoading'> & { anchor: HTMLElement; onClose: () => void }) {
  const element = usePopover(onClose, anchor)
  const [position] = useState(() => besideAnchor(anchor))
  const choose = (action: () => void) => () => {
    action()
    onClose()
  }
  return createPortal(
    <div ref={element} role="menu" aria-label="Models" onKeyDown={onMenuKeyDown} style={position} className="fixed z-[9999] w-72 max-w-[calc(100vw-5.5rem)] bg-white border border-rule rounded-xs shadow-xl overflow-hidden">
      <div className="flex h-10 items-center justify-between border-b border-rule bg-band px-3 text-gray-600">
        <span className="type-column">Model for the AI tools</span>
        <button role="menuitem" onClick={choose(onRefresh)} className={`p-1 hover:bg-band rounded-xs transition-colors ${focusClass}`} title="Refresh Models" aria-label="Refresh models"><RefreshCw className="w-3.5 h-3.5" /></button>
      </div>
      <div className="max-h-80 overflow-y-auto divide-y divide-rule">
        {allModels.map(model => {
          const isSelected = model.id === selectedModel?.id
          return (
            <button
              key={model.id} role="menuitemradio" aria-checked={isSelected} onClick={choose(() => onSelectModel(model.id))}
              className={`w-full px-3 py-2.5 text-left hover:bg-band transition-colors ${focusClass} ${isSelected ? 'bg-brand-50' : ''}`}
            >
              <span className="flex items-center gap-2">
                <span className={`font-medium min-w-0 truncate ${isSelected ? 'text-brand-800' : 'text-gray-900'}`}>{model.name}</span>
                <span className="flex-1" />
                {isSelected && <Check className="w-4 h-4 text-brand-700" />}
                <Health model={model} />
              </span>
              {model.description && <span className="mt-0.5 block line-clamp-1 text-xs text-gray-600">{model.description}</span>}
              <span className="mt-1 block text-xs text-gray-600">{CAPABILITIES.flatMap(([capability, name]) => model.capabilities[capability] ? [name] : []).join(', ')}</span>
            </button>
          )
        })}
      </div>
      {onOpenSettings && (
        <div className="px-3 py-2 border-t border-rule">
          <button role="menuitem" onClick={onOpenSettings} className={`w-full px-3 py-1.5 bg-brand-50 hover:bg-brand-100 text-brand-800 rounded-xs text-sm font-medium transition-colors flex items-center justify-center gap-2 ${focusClass}`}>
            <Settings className="w-4 h-4" />
            Manage Models
          </button>
        </div>
      )}
    </div>,
    document.body,
  )
}
