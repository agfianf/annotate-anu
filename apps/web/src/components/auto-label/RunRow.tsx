import { useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { RowName } from '@/components/project-config/ListParts'
import { ActionsMenu, type ActionItem } from '@/components/ui/ActionsMenu'
import { onRowClicked, rowClass } from '@/components/project-config/rows'
import { Button } from '@/components/ui/button'
import { RefreshCw, Trash2, X } from '@/components/ui/icons'
import { Preview } from '@/components/ui/Preview'
import { ProgressBar } from '@/components/ui/ProgressBar'
import { getApiErrorMessage } from '@/lib/api-error'
import { imagesLeft, isActive, stateText, type NewRunStart } from '@/lib/auto-label'
import { runDetailsQuery, type AutoLabelRun } from '@/lib/auto-label-client'
import type { PreviewPicture } from '@/lib/previews'
import { cn } from '@/lib/utils'
import { whereOf } from './where'
import { RunStatusBadge } from './RunStatusBadge'
import { againFrom } from './again'
import type { RunActions } from './useRunActions'

/** The columns of the list, for its rows and for their names above it. */
export const RUN_COLUMNS = '@min-[760px]:grid @min-[760px]:gap-x-6 @min-[760px]:grid-cols-[96px_minmax(0,1fr)_84px_minmax(0,160px)_56px_104px_32px] @min-[1100px]:grid-cols-[96px_minmax(0,1fr)_104px_260px_72px_104px_32px]'

interface RunRowProps {
  projectId: number
  run: AutoLabelRun
  /** Undefined while it loads, null when there is none. */
  picture: PreviewPicture | null | undefined
  isChosen: boolean
  canManage: boolean
  actions: RunActions
  onChoose: () => void
  onAgain: (start: NewRunStart) => void
  onRemoveOpen: () => void
}

export function RunRow({ projectId, run, picture, isChosen, canManage, actions, onChoose, onAgain, onRemoveOpen }: RunRowProps) {
  const queryClient = useQueryClient()
  const { total, done, failed } = run.images
  const isBusy = actions.busyId === run.id
  const again = async () => {
    try {
      const { choice } = await queryClient.fetchQuery(runDetailsQuery(projectId, run.id))
      onAgain(againFrom(run, choice))
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'The settings of the run could not be loaded'))
    }
  }

  const open = { name: run.status === 'failed' ? 'See why' : 'Open', onClick: onChoose }
  const step = isActive(run)
    ? open
    : canManage && imagesLeft(run) > 0
      ? { name: 'Continue', onClick: () => void actions.goOn(run) }
      : run.suggested > 0
        ? { name: 'Review', onClick: () => void actions.review(run) }
        : open
  const items: ActionItem[] = canManage
    ? [
        ...(isActive(run) && !isBusy ? [{ name: run.status === 'waiting' ? 'Cancel' : 'Stop', icon: <X />, onClick: () => void actions.stop(run) }] : []),
        { name: 'Run again', icon: <RefreshCw />, onClick: () => void again() },
        ...(!isActive(run) && run.suggested > 0 ? [{ name: 'Remove open suggestions', icon: <Trash2 />, onClick: onRemoveOpen, isDanger: true }] : []),
      ]
    : []
  const note = run.status === 'running' || run.status === 'waiting' ? stateText(run) : failed > 0 ? `${failed.toLocaleString()} left out` : ''

  return (
    <li
      onClick={(event) => onRowClicked(event, onChoose)}
      className={cn(rowClass(isChosen), 'relative flex flex-wrap items-center gap-x-4 gap-y-3 py-3 [contain-intrinsic-size:auto_88px] @min-[760px]:h-[88px] @min-[760px]:py-0', RUN_COLUMNS)}
    >
      <Preview picture={picture} size="1x" isDashed strokeWidth={1} className={cn('h-16 w-24 shrink-0 rounded-xs', picture === null && 'bg-band @max-[760px]:hidden')} />
      <span className={cn('min-w-0 flex-1 @max-[760px]:pr-9', picture === null ? '@max-[760px]:basis-full' : '@max-[760px]:basis-[calc(100%-7rem)]')}>
        <RowName id={run.id} isChosen={isChosen} title={run.name} className="type-name text-gray-900">
          <span className="truncate">{run.name}</span>
        </RowName>
        <span title={run.model_name} className="block truncate text-xs text-gray-600">{run.model_name}, {whereOf(run)}</span>
        {run.error && <span title={run.error} className="block truncate text-xs text-gray-600">{run.error}</span>}
      </span>
      <RunStatusBadge status={run.status} />
      <span className="min-w-0 @max-[760px]:order-last @max-[760px]:basis-full">
        <span className="type-figure block truncate text-gray-900">
          {done.toLocaleString()} <span className="text-gray-600">/ {total.toLocaleString()}{note && `, ${note.charAt(0).toLowerCase()}${note.slice(1)}`}</span>
        </span>
        {/* One that looked at everything has nothing left to show */}
        {run.status !== 'done' && <ProgressBar done={done + failed} total={total} isOver={!isActive(run)} className="mt-1.5" />}
      </span>
      <span className="type-figure text-right text-gray-900">
        {(run.status !== 'waiting' || run.suggested > 0) && <>{run.suggested.toLocaleString()}<span className="text-gray-600 @min-[760px]:sr-only"> {run.suggested === 1 ? 'suggestion' : 'suggestions'}</span></>}
      </span>
      <span className="flex justify-end @max-[760px]:ml-auto">
        <Button variant="open" size="sm" className="w-full min-w-22" isLoading={isBusy} aria-label={`${step.name}: ${run.name}`} onClick={step.onClick}>
          {step.name}
        </Button>
      </span>
      <span className="@max-[760px]:absolute @max-[760px]:right-2 @max-[760px]:top-3">
        <ActionsMenu className="size-8" label={`More for ${run.name}`} items={items} />
      </span>
    </li>
  )
}
