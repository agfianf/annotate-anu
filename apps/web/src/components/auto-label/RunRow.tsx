import { useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { RowName } from '@/components/project-config/ListParts'
import { RowMenu, type RowMenuItem } from '@/components/project-config/RowMenu'
import { onRowClicked, rowClass } from '@/components/project-config/rows'
import { Button } from '@/components/ui/button'
import { RefreshCw, Trash2 } from '@/components/ui/icons'
import { Preview } from '@/components/ui/Preview'
import { ProgressBar } from '@/components/ui/ProgressBar'
import { getApiErrorMessage } from '@/lib/api-error'
import { imagesLeft, imagesText, isActive, stateText, type NewRunStart } from '@/lib/auto-label'
import { runDetailsQuery, type AutoLabelRun } from '@/lib/auto-label-client'
import type { PreviewPicture } from '@/lib/previews'
import { cn } from '@/lib/utils'
import { RunStatusBadge } from './RunStatusBadge'
import { againFrom } from './again'
import type { RunActions } from './useRunActions'

interface RunRowProps {
  projectId: number
  run: AutoLabelRun
  /** Undefined while they load. */
  pictures: PreviewPicture[] | undefined
  isChosen: boolean
  canManage: boolean
  actions: RunActions
  onChoose: () => void
  onAgain: (start: NewRunStart) => void
  onRemoveOpen: () => void
}

export function RunRow({ projectId, run, pictures, isChosen, canManage, actions, onChoose, onAgain, onRemoveOpen }: RunRowProps) {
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

  const main: { name: string; onClick: () => void } | null = isActive(run)
    ? canManage
      ? { name: run.status === 'waiting' ? 'Cancel' : 'Stop', onClick: () => void actions.stop(run) }
      : null
    : canManage && imagesLeft(run) > 0
      ? { name: 'Continue', onClick: () => void actions.goOn(run) }
      : run.suggested > 0
        ? { name: 'Review', onClick: () => void actions.review(run) }
        : null
  const more: RowMenuItem[] = canManage
    ? [
        { name: 'Run again', icon: <RefreshCw />, onClick: () => void again() },
        ...(!isActive(run) && run.suggested > 0 ? [{ name: 'Remove open suggestions', icon: <Trash2 />, onClick: onRemoveOpen, isDanger: true }] : []),
      ]
    : []

  return (
    <li
      onClick={(event) => onRowClicked(event, onChoose)}
      className={cn(
        rowClass(isChosen),
        'grid grid-cols-[64px_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 py-3 [contain-intrinsic-size:auto_84px] @min-[860px]:h-[84px] @min-[860px]:grid-cols-[198px_minmax(0,1fr)_72px_minmax(150px,24%)_86px_78px_32px] @min-[860px]:py-0'
      )}
    >
      <span className="flex gap-[3px] @max-[860px]:row-span-2 @max-[860px]:self-start">
        {[0, 1, 2].map((i) => (
          <Preview key={i} picture={pictures ? (pictures[i] ?? null) : undefined} size="1x" isDashed strokeWidth={1.1} className={cn('h-14 w-16 shrink-0 rounded', i > 0 && '@max-[860px]:hidden', pictures && !pictures[i] && 'invisible')} />
        ))}
      </span>
      <span className="min-w-0">
        <RowName id={run.id} isChosen={isChosen} title={run.name} className="w-full text-sm font-semibold leading-5 text-gray-900">
          <span className="truncate">{run.name}</span>
        </RowName>
        <span title={run.model_name} className="block truncate text-xs leading-4 text-gray-600">{run.model_name}</span>
        <span className="block truncate text-xs leading-4 text-gray-600">{imagesText(run)}</span>
      </span>
      <span className="@max-[860px]:order-1 @max-[860px]:hidden">
        <RunStatusBadge status={run.status} />
      </span>
      <span className="min-w-0 @max-[860px]:order-2 @max-[860px]:col-span-2">
        <span className="mb-1.5 flex justify-between gap-2 whitespace-nowrap text-xs tabular-nums">
          <span className="text-gray-600">{done + failed === 0 ? '' : `${done.toLocaleString()} of `}{total.toLocaleString()}{done + failed === 0 && (total === 1 ? ' image' : ' images')}</span>
          <span className="truncate font-semibold text-gray-900" title={run.error ?? undefined}>{stateText(run)}</span>
        </span>
        <ProgressBar done={done + failed} total={total} isOver={run.status !== 'running'} className="h-1.5" />
      </span>
      <span className="text-right tabular-nums @max-[860px]:hidden">
        {(run.status !== 'waiting' || run.suggested > 0) && (
          <>
            <span className="block text-sm font-semibold leading-5 text-gray-900">{run.suggested.toLocaleString()}</span>
            <span className="block text-xs leading-4 text-gray-600">{run.suggested === 1 ? 'suggestion' : 'suggestions'}</span>
          </>
        )}
      </span>
      <span className="flex items-center justify-end @max-[860px]:row-start-1 @max-[860px]:col-start-3">
        {main && (
          <Button variant="outline" className="h-[30px] rounded-md px-2.5 text-[13px]" isLoading={isBusy} onClick={main.onClick}>
            {main.name}
          </Button>
        )}
        <span className="@min-[860px]:hidden">
          <RowMenu label={`More for ${run.name}`} items={more} />
        </span>
      </span>
      <span className="flex justify-end @max-[860px]:hidden">
        <RowMenu label={`More for ${run.name}`} items={more} />
      </span>
    </li>
  )
}
