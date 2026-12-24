import { useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, RefreshCw, Settings, Sparkles } from '@/components/ui/icons'
import { onMenuKeyDown, usePopover } from '@/hooks/usePopover'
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

export function ModelSelector({ isLoading = false, ...props }: ModelSelectorProps) {
  const { selectedModel, allModels } = props
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const button = useRef<HTMLButtonElement>(null)

  if (isLoading || allModels.length === 0) {
    return (
      <div className="glass flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm shadow-sm text-gray-600 whitespace-nowrap">
        <Sparkles className="w-4 h-4 text-gray-400" />
        {isLoading ? 'Loading models...' : 'No model configured'}
      </div>
    )
  }
  return (
    <>
      <button
        ref={button} aria-haspopup="menu" aria-expanded={anchor !== null} title="Select Model"
        onClick={() => setAnchor(open => open ? null : button.current)}
        className="min-w-0 glass flex items-center gap-2 px-3 py-1.5 hover:bg-white/80 rounded-lg transition-colors text-sm shadow-sm whitespace-nowrap [&_svg]:shrink-0"
      >
        <Sparkles className="w-4 h-4 text-emerald-600" />
        <span className="text-gray-900 font-medium truncate max-w-44">{selectedModel?.name ?? 'Select Model'}</span>
        {selectedModel && !selectedModel.is_healthy && <Health model={selectedModel} />}
        <ChevronDown className={`w-4 h-4 text-gray-600 transition-transform ${anchor ? 'rotate-180' : ''}`} />
      </button>
      {anchor && <ModelMenu {...props} anchor={anchor} onClose={() => setAnchor(null)} />}
    </>
  )
}

const Health = ({ model }: { model: AvailableModel }) => (
  <span
    role="img" title={model.is_healthy ? 'Healthy' : 'Unhealthy'} aria-label={model.is_healthy ? 'healthy' : 'unhealthy'}
    className={`w-2 h-2 shrink-0 rounded-full ${model.is_healthy ? 'bg-emerald-500' : 'bg-red-500'}`}
  />
)

const CAPABILITIES = [
  ['supports_text_prompt', 'Text', 'bg-blue-100 text-blue-800'],
  ['supports_bbox_prompt', 'BBox', 'bg-purple-100 text-purple-800'],
  ['supports_auto_detect', 'Auto', 'bg-orange-100 text-orange-800'],
] as const

const HEIGHT = 420

/** Below the button, or above it where there is more room. */
function besideAnchor(anchor: HTMLElement): CSSProperties {
  const { top, bottom, right } = anchor.getBoundingClientRect()
  const upward = innerHeight - bottom < HEIGHT && top > innerHeight - bottom
  return { right: innerWidth - right, ...(upward ? { bottom: innerHeight - top + 4 } : { top: bottom + 4 }) }
}

const focusClass = 'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-600'

function ModelMenu({ selectedModel, allModels, onSelectModel, onOpenSettings, onRefresh, anchor, onClose }: Omit<ModelSelectorProps, 'isLoading'> & { anchor: HTMLElement; onClose: () => void }) {
  const element = usePopover(onClose, anchor)
  const [position] = useState(() => besideAnchor(anchor))
  const choose = (action: () => void) => () => {
    action()
    onClose()
  }
  return createPortal(
    <div ref={element} role="menu" aria-label="Models" onKeyDown={onMenuKeyDown} style={position} className="fixed z-[9999] w-72 bg-white border border-gray-200 rounded-lg shadow-xl overflow-hidden">
      <div className="px-3 py-2 border-b border-gray-200 flex items-center justify-between text-xs font-semibold text-gray-600">
        Select Model
        <button role="menuitem" onClick={choose(onRefresh)} className={`p-1 hover:bg-gray-100 rounded transition-colors ${focusClass}`} title="Refresh Models" aria-label="Refresh models"><RefreshCw className="w-3.5 h-3.5" /></button>
      </div>
      <div className="max-h-80 overflow-y-auto divide-y divide-gray-200">
        {allModels.map(model => {
          const isSelected = model.id === selectedModel?.id
          return (
            <button
              key={model.id} role="menuitemradio" aria-checked={isSelected} onClick={choose(() => onSelectModel(model.id))}
              className={`w-full px-3 py-2.5 text-left hover:bg-gray-50 transition-colors ${focusClass} ${isSelected ? 'bg-emerald-50' : ''}`}
            >
              <span className="flex items-center gap-2">
                <span className={`font-medium min-w-0 truncate ${isSelected ? 'text-emerald-800' : 'text-gray-900'}`}>{model.name}</span>
                {model.type === 'builtin' && <span className="px-1.5 py-0.5 bg-emerald-100 text-emerald-800 text-xs rounded">Built-in</span>}
                <span className="flex-1" />
                {isSelected && <Check className="w-4 h-4 text-emerald-700" />}
                <Health model={model} />
              </span>
              {model.description && <span className="block text-xs text-gray-600 mt-0.5 line-clamp-1">{model.description}</span>}
              <span className="flex flex-wrap gap-1 mt-1.5">
                {CAPABILITIES.map(([capability, name, color]) => model.capabilities[capability] && <span key={capability} className={`px-1.5 py-0.5 text-xs rounded ${color}`}>{name}</span>)}
              </span>
            </button>
          )
        })}
      </div>
      {onOpenSettings && (
        <div className="px-3 py-2 border-t border-gray-200">
          <button role="menuitem" onClick={onOpenSettings} className={`w-full px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 rounded text-sm font-medium transition-colors flex items-center justify-center gap-2 ${focusClass}`}>
            <Settings className="w-4 h-4" />
            Manage Models
          </button>
        </div>
      )}
    </div>,
    document.body,
  )
}
