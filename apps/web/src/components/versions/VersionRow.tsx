import { RowName } from '@/components/project-config/ListParts'
import { ActionsMenu, type ActionItem } from '@/components/ui/ActionsMenu'
import { onRowClicked, rowClass } from '@/components/project-config/rows'
import { Button } from '@/components/ui/button'
import { Compare, ShieldCheck, Trash2, X } from '@/components/ui/icons'
import { ProgressLine } from '@/components/ui/ProgressBar'
import { changesText } from '@/lib/dataset-versions'
import type { DatasetVersion } from '@/lib/dataset-versions-client'
import { cn } from '@/lib/utils'
import { DifferenceBar } from './DifferenceBar'
import { shortDate } from './dates'
import { VersionState } from './VersionState'

/** The columns of the list, for its rows and for their names above it. */
export const VERSION_COLUMNS = '@min-[760px]:grid @min-[760px]:gap-x-6 @min-[760px]:grid-cols-[minmax(0,1fr)_112px_56px_88px_104px_32px] @min-[1100px]:grid-cols-[minmax(0,1fr)_112px_56px_88px_220px_104px_32px]'

interface VersionRowProps {
  version: DatasetVersion
  isChosen: boolean
  canManage: boolean
  isBusy: boolean
  onChoose: () => void
  /** Not given when there is nothing to compare it with. */
  onCompare?: () => void
  onDownload: () => void
  onCheck: () => void
  /** Cancels it while it is being made. */
  onRemove: () => void
}

export function VersionRow({ version, isChosen, canManage, isBusy, onChoose, onCompare, onDownload, onCheck, onRemove }: VersionRowProps) {
  const { number, note, state, changes, files_done, files_total } = version
  const name = `Version ${number}`
  const isFrozen = state === 'frozen'
  const items: ActionItem[] = isFrozen
    ? [
        ...(onCompare ? [{ name: 'Compare', icon: <Compare />, onClick: onCompare }] : []),
        ...(canManage && !version.is_checking ? [{ name: 'Check the files', icon: <ShieldCheck />, onClick: onCheck }] : []),
        ...(canManage ? [{ name: 'Delete', icon: <Trash2 />, onClick: onRemove, isDanger: true }] : []),
      ]
    : !canManage || isBusy
      ? []
      : state === 'failed'
        ? [{ name: 'Delete', icon: <Trash2 />, onClick: onRemove, isDanger: true }]
        : [{ name: 'Cancel', icon: <X />, onClick: onRemove }]
  const step = isFrozen ? { name: 'Download', onClick: onDownload } : { name: state === 'failed' ? 'See why' : 'Open', onClick: onChoose }

  return (
    <li
      onClick={(event) => onRowClicked(event, onChoose)}
      className={cn(rowClass(isChosen), 'relative flex flex-wrap items-center gap-x-4 gap-y-3 py-3 [contain-intrinsic-size:auto_80px] @min-[760px]:h-20 @min-[760px]:py-0', VERSION_COLUMNS)}
    >
      <span className="min-w-0 @max-[760px]:basis-full @max-[760px]:pr-9">
        <RowName id={version.id} isChosen={isChosen} title={name} className="type-name text-gray-900">
          <span className="truncate">{name}</span>
        </RowName>
        {note && <span title={note} className="block truncate text-sm text-gray-900">{note}</span>}
        <span className="block truncate text-xs text-gray-600">
          {version.created_by && `${version.created_by}, `}
          {shortDate(version.created_at)}
        </span>
      </span>
      <VersionState state={state} />
      {isFrozen ? (
        <>
          <span className="type-figure text-gray-900 @min-[760px]:text-right">{version.images.toLocaleString()}<span className="text-gray-600 @min-[760px]:sr-only"> {version.images === 1 ? 'image' : 'images'}</span></span>
          <span className="type-figure text-gray-900 @min-[760px]:text-right">{version.label_count.toLocaleString()}<span className="text-gray-600 @min-[760px]:sr-only"> {version.label_count === 1 ? 'annotation' : 'annotations'}</span></span>
          <span title={changes ? `Compared with version ${changes.number}` : undefined} className="min-w-0 @max-[1100px]:hidden">
            {changes && (
              <>
                <DifferenceBar counts={changes} className="mb-1.5" />
                <span className="type-figure block truncate text-gray-600">{changesText(changes)}</span>
              </>
            )}
          </span>
        </>
      ) : state === 'failed' ? (
        <span title={version.error ?? undefined} className="line-clamp-2 min-w-0 break-words text-xs text-gray-600 @max-[760px]:basis-full @min-[760px]:col-span-2 @min-[1100px]:col-span-3">{version.error ?? 'It could not be made'}</span>
      ) : (
        <span className="min-w-0 @max-[760px]:basis-full @min-[760px]:col-span-2 @min-[1100px]:col-span-3">
          <ProgressLine done={files_done} total={files_total} text={files_total === 0 ? 'Copying the annotations' : undefined} />
        </span>
      )}
      <span className="flex justify-end @max-[760px]:ml-auto">
        <Button variant="open" size="sm" className="w-full min-w-22" aria-label={`${step.name}${step.name === 'See why' ? ' it failed:' : ''} version ${number}`} onClick={step.onClick}>
          {step.name}
        </Button>
      </span>
      <span className="@max-[760px]:absolute @max-[760px]:right-2 @max-[760px]:top-3">
        <ActionsMenu className="size-8" label={`More for version ${number}`} items={items} />
      </span>
    </li>
  )
}
