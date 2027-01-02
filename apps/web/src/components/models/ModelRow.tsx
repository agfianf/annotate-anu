import { ActionsMenu } from '@/components/ui/ActionsMenu'
import { Button } from '@/components/ui/button'
import { Edit2, Trash2 } from '@/components/ui/icons'
import { rowClass } from '@/components/ui/Panel'
import { formatRelativeTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { RegisteredModel } from '@/types/byom'
import { columns, lastCell, middleCell } from './columns'
import { StateDot } from '@/components/ui/StateDot'
import { KindCell, NameCell } from './KindCells'
import { addressOf, describeAbilities, kindOfModel } from './model-words'

/** SAM3 is there without being registered, and nothing on this page tests it. */
export function BuiltInRow() {
  return (
    <li className={cn(rowClass, columns, 'min-h-15')}>
      <NameCell kind="sam3" name="SAM3" />
      <KindCell kind="sam3">{describeAbilities({ supports_text_prompt: true, supports_bbox_prompt: true })}</KindCell>
      <p className={cn(middleCell, 'text-sm text-gray-600')}>Built in</p>
    </li>
  )
}

function Health({ model, isChecking }: { model: RegisteredModel; isChecking: boolean }) {
  if (isChecking) return <StateDot tone="quiet">Checking</StateDot>
  if (!model.is_active) return <StateDot tone="quiet">Turned off</StateDot>
  if (model.is_healthy) return <StateDot tone="good">Answers</StateDot>
  return model.last_health_check ? <StateDot tone="bad">Does not answer</StateDot> : <StateDot tone="quiet">Not checked yet</StateDot>
}

interface ModelRowProps {
  model: RegisteredModel
  isChecking: boolean
  /** What the last check in this visit said when it failed. */
  problem?: string
  onCheck: () => void
  /** Missing for people who may not change it, as is the next one. */
  onEdit?: () => void
  onDelete?: () => void
}

export function ModelRow({ model, isChecking, problem, onCheck, onEdit, onDelete }: ModelRowProps) {
  const kind = kindOfModel(model)
  const address = addressOf(model)
  return (
    <li className={cn(rowClass, columns)}>
      <NameCell kind={kind} name={model.name}>
        <p title={address} className="truncate text-xs text-gray-600">
          {address}
        </p>
      </NameCell>
      <KindCell kind={kind}>{model.description || describeAbilities(model.capabilities)}</KindCell>
      <div className={cn(middleCell, 'max-md:flex max-md:items-baseline max-md:gap-3')}>
        <Health model={model} isChecking={isChecking} />
        {model.last_health_check && <p className="type-figure text-gray-600 md:pl-4">{formatRelativeTime(model.last_health_check)}</p>}
      </div>
      <div className={lastCell}>
        <Button variant="open" size="sm" className="min-w-22" onClick={onCheck} disabled={isChecking} aria-label={`Check ${model.name}`}>
          Check
        </Button>
        {onEdit && onDelete && (
          <ActionsMenu
            label={`Actions for ${model.name}`}
            items={[
              { icon: <Edit2 />, name: 'Edit', onClick: onEdit },
              { icon: <Trash2 />, name: 'Delete', isDanger: true, onClick: onDelete },
            ]}
          />
        )}
      </div>
      {problem && !model.is_healthy && <p className="col-span-full text-sm text-red-700 [overflow-wrap:anywhere]">{problem}</p>}
    </li>
  )
}
