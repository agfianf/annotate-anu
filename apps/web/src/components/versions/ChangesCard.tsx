import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { ErrorState } from '@/components/ui/PageState'
import { Preview } from '@/components/ui/Preview'
import { kindsText } from '@/lib/dataset-versions'
import { versionChangesOfGroupQuery, versionChangesQuery, type ChangedPicture, type ChangeGroup, type VersionRules } from '@/lib/dataset-versions-client'
import { cn } from '@/lib/utils'

const GROUPS: { group: ChangeGroup; name: string; colour: string }[] = [
  { group: 'new', name: 'New', colour: 'bg-brand-500' },
  { group: 'changed', name: 'Changed', colour: 'bg-amber-500' },
  { group: 'gone', name: 'Gone', colour: 'bg-gray-500' },
]

function Pictures({ pictures, hasBadges }: { pictures: (ChangedPicture | undefined)[]; hasBadges: boolean }) {
  return (
    <ul className="grid grid-cols-2 gap-1 @min-[640px]:grid-cols-4">
      {pictures.map((picture, i) => (
        <li key={picture?.id ?? i} className="relative">
          <Preview picture={picture} size="2x" strokeWidth={1.4} className={cn('aspect-[216/178] rounded-md', picture?.group === 'gone' && 'opacity-60')} />
          {picture && hasBadges && (
            <span className={cn('absolute left-1.5 top-1.5 inline-flex h-[18px] items-center rounded-full px-2 text-[11px] font-semibold', picture.group === 'new' ? 'bg-[#2b5cff] text-[#ffffff]' : picture.group === 'changed' ? 'bg-[#f59e0b] text-[#1c1c21]' : 'bg-chip text-[#ffffff]')}>
              {picture.group === 'new' ? 'New' : picture.group === 'gone' ? 'Gone' : kindsText(picture.kinds)}
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}

function All({ projectId, rules, group, hasBadges }: { projectId: number; rules: VersionRules; group: ChangeGroup; hasBadges: boolean }) {
  const { data, error, isFetching, refetch, hasNextPage, isFetchingNextPage, fetchNextPage } = useInfiniteQuery(versionChangesOfGroupQuery(projectId, rules, group))
  if (!data && error) return <ErrorState title="Could not load the images" error={error} onRetry={() => void refetch()} isRetrying={isFetching} />
  return (
    <>
      <Pictures pictures={data ? data.pages.flatMap(({ pictures }) => pictures) : Array<undefined>(8).fill(undefined)} hasBadges={hasBadges} />
      {data?.pages[0].pictures.length === 0 && <p className="px-3 py-6 text-center text-sm text-gray-600">There are none</p>}
      {hasNextPage && (
        <div className="flex justify-center p-3">
          <Button type="button" variant="outline" size="sm" isLoading={isFetchingNextPage} onClick={() => void fetchNextPage()}>Show more</Button>
        </div>
      )}
    </>
  )
}

/** How this choice differs from the newest version, in pictures. */
export function ChangesCard({ projectId, rules }: { projectId: number; rules: VersionRules }) {
  /** The group all images are shown of, or null for some of them. */
  const [shown, setShown] = useState<ChangeGroup | null>(null)
  const { data, error, isFetching, refetch } = useQuery({ ...versionChangesQuery(projectId, rules), placeholderData: keepPreviousData })
  const isFirst = data?.number === null
  const counts = data?.counts
  const total = counts ? counts.new + counts.changed + counts.gone : 0

  return (
    <section aria-label="Differences" className="overflow-hidden rounded-xl border border-gray-200 bg-white">
      <header className="flex min-h-12 flex-wrap items-center gap-x-5 gap-y-1 px-4 py-2 text-sm text-gray-900">
        <h2 className="font-semibold">{!data ? 'Comparing' : isFirst ? 'What goes in' : `Compared with version ${data.number}`}</h2>
        {counts && !isFirst &&
          GROUPS.map(({ group, name, colour }) => {
            const content = (
              <>
                <span aria-hidden="true" className={cn('size-[9px] rounded-[3px]', colour)} />
                {name} <span className="font-semibold tabular-nums">{counts[group].toLocaleString()}</span>
              </>
            )
            return shown ? (
              <button key={group} type="button" aria-pressed={shown === group} onClick={() => setShown(group)} className={cn('-mx-2 flex h-7 items-center gap-2 rounded-md px-2', shown === group ? 'bg-brand-50 text-brand-700' : 'hover:bg-gray-50')}>
                {content}
              </button>
            ) : (
              <span key={group} className="flex items-center gap-2">{content}</span>
            )
          })}
        {total > (shown ? 0 : (data?.pictures.length ?? 0)) && (
          <button type="button" className="ml-auto rounded text-[13px] font-medium text-brand-700 hover:underline" onClick={() => setShown(shown ? null : (GROUPS.find(({ group }) => counts?.[group])?.group ?? 'new'))}>
            {shown ? 'Show some of them' : 'See all of them'}
          </button>
        )}
      </header>
      <div className="px-1 pb-1">
        {!data && error ? (
          <ErrorState title="Could not compare it" error={error} onRetry={() => void refetch()} isRetrying={isFetching} />
        ) : shown ? (
          <All key={shown} projectId={projectId} rules={rules} group={shown} hasBadges={!isFirst} />
        ) : data && data.pictures.length === 0 ? (
          <p className="px-3 pb-5 pt-3 text-center text-sm text-gray-600">{isFirst ? 'There are no images in this choice' : total === 0 ? `Nothing has changed since version ${data.number}` : 'Images are only taken out'}</p>
        ) : (
          <Pictures pictures={data?.pictures ?? Array<undefined>(8).fill(undefined)} hasBadges={!isFirst} />
        )}
      </div>
    </section>
  )
}
