import { RefreshCw, Trash2 } from '@/components/ui/icons'
import { Button } from '@/components/ui/button'
import { formatRelativeTime } from '@/lib/format'
import type { ModelCapabilities, RegisteredModel } from '@/types/byom'

const ABILITY_NAMES: [keyof ModelCapabilities, string][] = [
  ['supports_auto_detect', 'Finds objects by itself'],
  ['supports_text_prompt', 'Text prompt'],
  ['supports_bbox_prompt', 'Box prompt'],
  ['supports_classification', 'Classification'],
  ['supports_detect', 'Detection by description'],
  ['supports_segment', 'Segmentation by description'],
  ['supports_ocr', 'Text recognition'],
  ['supports_query', 'Questions about an image'],
]

interface ModelRowProps {
  model: RegisteredModel
  isChecking: boolean
  /** What the last check in this visit said when it failed. */
  problem?: string
  onCheck: () => void
  /** Missing for people who may not delete it. */
  onDelete?: () => void
}

export function ModelRow({ model, isChecking, problem, onCheck, onDelete }: ModelRowProps) {
  const abilities = ABILITY_NAMES.filter(([key]) => model.capabilities?.[key])
  const isBuiltIn = model.endpoint_url.startsWith('internal://')
  const state = !model.is_active
    ? { text: 'Turned off', dot: 'bg-gray-500' }
    : model.is_healthy
      ? { text: 'Answers', dot: 'bg-emerald-600' }
      : model.last_health_check
        ? { text: 'Does not answer', dot: 'bg-red-600' }
        : { text: 'Not checked yet', dot: 'bg-amber-600' }

  return (
    <li className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h3 className="font-medium text-gray-900">{model.name}</h3>
          <span className="flex items-center gap-1.5 text-sm text-gray-700">
            <span className={`h-2 w-2 rounded-full ${state.dot}`} />
            {isChecking ? 'Checking' : state.text}
          </span>
          {model.last_health_check && <span className="text-sm text-gray-600">Checked {formatRelativeTime(model.last_health_check)}</span>}
        </div>
        {model.description && <p className="mt-0.5 text-sm text-gray-700">{model.description}</p>}
        <p className="mt-0.5 break-all text-sm text-gray-600">{isBuiltIn ? 'Made-up results, no server' : model.endpoint_url}</p>
        {problem && !model.is_healthy && <p className="mt-1 text-sm text-red-700">{problem}</p>}
        {abilities.length > 0 && (
          <ul aria-label="What it can do" className="mt-2 flex flex-wrap gap-1.5">
            {abilities.map(([key, name]) => (
              <li key={key} className="rounded-md bg-emerald-50 px-2 py-0.5 text-xs text-emerald-900">
                {name}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex shrink-0 gap-1">
        <Button variant="outline" size="sm" onClick={onCheck} disabled={isChecking}>
          <RefreshCw className={isChecking ? 'animate-spin' : ''} />
          Check
        </Button>
        {onDelete && (
          <Button variant="ghost" size="icon" onClick={onDelete} aria-label={`Delete ${model.name}`} title={`Delete ${model.name}`} className="text-red-700 hover:bg-red-50 hover:text-red-800">
            <Trash2 />
          </Button>
        )}
      </div>
    </li>
  )
}
