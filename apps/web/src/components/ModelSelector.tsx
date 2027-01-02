import { useRef, useState, type RefObject } from 'react'
import { Check, ChevronDown, Cpu, RefreshCw, Settings } from '@/components/ui/icons'
import { Floating } from '@/components/ui/Floating'
import { actionClass } from '@/components/ui/dropdown-class'
import { Tooltip, TooltipContent } from '@/components/ui/Tooltip'
import { onMenuKeyDown } from '@/hooks/usePopover'
import { cn } from '@/lib/utils'
import { kindOf, type ModelKind } from '@/lib/vision-models'
import { MODEL_ICONS } from './models/model-icons'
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
  const Icon = selectedModel && !isLoading ? MODEL_ICONS[kindOf(selectedModel)] : Cpu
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
          <Icon className="size-5" />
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
  ['supports_classification', 'classifies images'],
] as const

/** Nothing for SAM3, whose name says what it is. */
const KINDS: Record<ModelKind, string> = {
  sam3: '',
  'vision-llm': 'Vision LLM',
  segmentation: 'Segmentation',
  detection: 'Detection',
  classification: 'Image classifier',
}

const describe = (kind: ModelKind, model: AvailableModel) => kind === 'classification'
  ? KINDS[kind]
  : [KINDS[kind], ...CAPABILITIES.map(([capability, name]) => model.capabilities[capability] && name)].filter(Boolean).join(', ')

/** The chosen one can be further down in a long list. */
const reveal = (element: HTMLElement | null) => element?.scrollIntoView({ block: 'nearest' })


function ModelMenu({ selectedModel, allModels, onSelectModel, onOpenSettings, onRefresh, anchor, onClose }: Omit<ModelSelectorProps, 'isLoading'> & { anchor: HTMLElement; onClose: () => void }) {
  const choose = (action: () => void) => () => {
    action()
    onClose()
  }
  return (
    <Floating anchor={anchor} onClose={onClose} side="right" most={420} role="menu" aria-label="Models" onKeyDown={onMenuKeyDown} className="w-72">
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-rule bg-band px-3 text-gray-600">
        <span className="type-column">Model for the AI tools</span>
        <button role="menuitem" onClick={choose(onRefresh)} className="rounded-xs p-1 transition-colors hover:bg-tint/5 hover:text-gray-900" title="Refresh Models" aria-label="Refresh models"><RefreshCw className="w-3.5 h-3.5" /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1">
        {allModels.map(model => {
          const isSelected = model.id === selectedModel?.id
          const kind = kindOf(model)
          const Icon = MODEL_ICONS[kind]
          return (
            <button
              key={model.id} ref={isSelected ? reveal : undefined} role="menuitemradio" aria-checked={isSelected} onClick={choose(() => onSelectModel(model.id))}
              className={cn(actionClass({ isChosen: isSelected }), 'items-start gap-3 py-2')}
            >
              <Icon className="size-6! shrink-0 text-gray-700" />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate font-medium text-gray-900">{model.name}</span>
                  {isSelected && <Check className="text-brand-600" />}
                  <Health model={model} />
                </span>
                {model.description && <span className="mt-0.5 block line-clamp-1 text-xs text-gray-600">{model.description}</span>}
                <span className="mt-1 block text-xs text-gray-600">{describe(kind, model)}</span>
              </span>
            </button>
          )
        })}
      </div>
      {onOpenSettings && (
        <div className="shrink-0 border-t border-rule py-1">
          <button role="menuitem" onClick={onOpenSettings} className={actionClass()}>
            <Settings />
            Manage Models
          </button>
        </div>
      )}
    </Floating>
  )
}
