import { RowName } from '@/components/project-config/ListParts'
import { RowMenu, type RowMenuItem } from '@/components/project-config/RowMenu'
import { onRowClicked, rowClass } from '@/components/project-config/rows'
import { Button } from '@/components/ui/button'
import { Compare, Download, ShieldCheck, Trash2 } from '@/components/ui/icons'
import { Preview } from '@/components/ui/Preview'
import { ProgressBar } from '@/components/ui/ProgressBar'
import { changesText, freezingText } from '@/lib/dataset-versions'
import type { DatasetVersion } from '@/lib/dataset-versions-client'
import { percent, plural } from '@/lib/format'
import type { PreviewPicture } from '@/lib/previews'
import { cn } from '@/lib/utils'
import { DifferenceBar } from './DifferenceBar'
import { shortDate } from './dates'

interface VersionRowProps {
  version: DatasetVersion
  /** Undefined while they load. */
  pictures: PreviewPicture[] | undefined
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

const Count = ({ count, one }: { count: number; one: string }) => (
  <span className="text-right tabular-nums @max-[860px]:hidden">
    <span className="block text-sm font-semibold leading-5 text-gray-900">{count.toLocaleString()}</span>
    <span className="block text-xs leading-4 text-gray-600">{count === 1 ? one : `${one}s`}</span>
  </span>
)

export function VersionRow({ version, pictures, isChosen, canManage, isBusy, onChoose, onCompare, onDownload, onCheck, onRemove }: VersionRowProps) {
  const { number, note, state, changes, files_done, files_total } = version
  const name = `Version ${number}`
  const isFrozen = state === 'frozen'
  const items: RowMenuItem[] = isFrozen
    ? [
        { name: 'Download', icon: <Download />, onClick: onDownload },
        ...(onCompare ? [{ name: 'Compare', icon: <Compare />, onClick: onCompare }] : []),
        ...(canManage && !version.is_checking ? [{ name: 'Check the files', icon: <ShieldCheck />, onClick: onCheck }] : []),
        ...(canManage ? [{ name: 'Delete', icon: <Trash2 />, onClick: onRemove, isDanger: true }] : []),
      ]
    : []

  return (
    <li
      onClick={(event) => onRowClicked(event, onChoose)}
      className={cn(
        rowClass(isChosen),
        'grid grid-cols-[64px_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 py-3 [contain-intrinsic-size:auto_84px] @min-[860px]:h-[84px] @min-[860px]:grid-cols-[198px_minmax(0,1fr)_60px_60px_minmax(150px,22%)_108px_32px] @min-[860px]:py-0'
      )}
    >
      <span className="flex gap-[3px]">
        {[0, 1, 2].map((i) => (
          <Preview key={i} picture={pictures ? (pictures[i] ?? null) : undefined} size="1x" strokeWidth={1.1} className={cn('h-14 w-16 shrink-0 rounded', i > 0 && '@max-[860px]:hidden', i > 0 && pictures && !pictures[i] && 'invisible')} />
        ))}
      </span>
      <span className="min-w-0">
        <RowName id={version.id} isChosen={isChosen} title={name} className="w-full text-sm font-semibold leading-5 text-gray-900">
          <span className="truncate">{name}</span>
        </RowName>
        {note && <span title={note} className="block truncate text-sm leading-5 text-gray-900">{note}</span>}
        <span className="block truncate text-xs leading-4 text-gray-600">
          {version.created_by && `${version.created_by}, `}
          {shortDate(version.created_at)}
        </span>
        {isFrozen && <span className="block truncate text-xs tabular-nums leading-4 text-gray-600 @min-[860px]:hidden">{plural(version.images, 'image')}, {plural(version.label_count, 'label')}</span>}
      </span>
      {isFrozen ? (
        <>
          <Count count={version.images} one="image" />
          <Count count={version.label_count} one="label" />
          <span className="min-w-0 @max-[860px]:hidden">
            {changes ? (
              <>
                <DifferenceBar counts={changes} />
                <span title={`Compared with version ${changes.number}`} className="mt-1.5 block truncate text-xs tabular-nums leading-4 text-gray-600">{changesText(changes)}</span>
              </>
            ) : (
              <span className="text-xs text-gray-600">Nothing to compare with</span>
            )}
          </span>
          <span className="flex justify-end @max-[860px]:hidden">
            <Button variant="outline" className="h-[30px] rounded-md px-2.5 text-[13px]" aria-label={`Download version ${number}`} onClick={onDownload}>
              <Download />
              Download
            </Button>
          </span>
        </>
      ) : (
        <span className="min-w-0 @max-[860px]:order-last @max-[860px]:col-span-3 @min-[860px]:col-span-3">
          {state === 'failed' ? (
            <span className="line-clamp-2 text-xs leading-4 text-red-700" title={version.error ?? undefined}>{version.error ?? 'It could not be made'}</span>
          ) : (
            <>
              <span className="mb-1.5 flex justify-between gap-3 text-xs tabular-nums">
                <span className="truncate text-gray-600">{freezingText(version)}</span>
                {files_total > 0 && <span className="font-semibold text-gray-900">{percent(files_done, files_total)}%</span>}
              </span>
              <ProgressBar done={files_done} total={files_total} className="h-1.5" />
            </>
          )}
        </span>
      )}
      {!isFrozen && canManage ? (
        <span className="flex justify-end @min-[860px]:col-span-2">
          <Button variant="outline" className="h-[30px] rounded-md px-2.5 text-[13px]" isLoading={isBusy} aria-label={`${state === 'failed' ? 'Delete' : 'Cancel'} version ${number}`} onClick={onRemove}>
            {state === 'failed' ? 'Delete' : 'Cancel'}
          </Button>
        </span>
      ) : (
        <span className={cn('flex justify-end', !isFrozen && '@min-[860px]:col-span-2')}>
          <RowMenu label={`More for version ${number}`} items={items} />
        </span>
      )}
    </li>
  )
}
