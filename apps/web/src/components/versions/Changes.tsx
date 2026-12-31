import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { ErrorState } from '@/components/ui/PageState'
import { PanelStrip } from '@/components/ui/Panel'
import { Preview } from '@/components/ui/Preview'
import { tabClass } from '@/components/ui/tab-class'
import { kindsText } from '@/lib/dataset-versions'
import { versionChangesOfGroupQuery, versionChangesQuery, type ChangedPicture, type ChangeGroup, type VersionRules } from '@/lib/dataset-versions-client'
import { plural } from '@/lib/format'
import { cn } from '@/lib/utils'
import { imagesFinding } from './finding'

const GROUPS: { group: ChangeGroup; name: string; dot: string }[] = [
  { group: 'new', name: 'New', dot: 'bg-brand-500' },
  { group: 'changed', name: 'Changed', dot: 'bg-amber-500' },
  { group: 'gone', name: 'Gone', dot: 'bg-gray-500' },
]

const nameOf = ({ group, kinds }: ChangedPicture) => (group === 'new' ? 'New' : group === 'gone' ? 'Gone' : kindsText(kinds))

function Pictures({ pictures, hasNames }: { pictures: (ChangedPicture | undefined)[]; hasNames: boolean }) {
  return (
    <ul className="grid grid-cols-2 gap-0.5 @min-[560px]:grid-cols-4">
      {pictures.map((picture, i) => (
        <li key={picture?.id ?? i} className="relative">
          <Preview picture={picture} size="2x" strokeWidth={1.4} className={cn('aspect-[4/3]', picture?.group === 'gone' && 'opacity-60')} />
          {picture && hasNames && (
            <span className="absolute bottom-1 left-1 flex max-w-[calc(100%-8px)] items-center gap-1.5 rounded-xs bg-white px-1.5 py-0.5 text-xs text-gray-900">
              <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', GROUPS.find(({ group }) => group === picture.group)?.dot)} />
              <span className="truncate">{nameOf(picture)}</span>
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}

function All({ projectId, rules, group, hasNames }: { projectId: number; rules: VersionRules; group: ChangeGroup; hasNames: boolean }) {
  const { data, error, isFetching, refetch, hasNextPage, isFetchingNextPage, fetchNextPage } = useInfiniteQuery(versionChangesOfGroupQuery(projectId, rules, group))
  if (!data && error) return <ErrorState title="Could not load the images" error={error} onRetry={() => void refetch()} isRetrying={isFetching} />
  const pictures = data?.pages.flatMap((page) => page.pictures)
  if (pictures?.length === 0) return <p className="px-4 py-5 text-sm text-gray-600 sm:px-6">None</p>
  return (
    <>
      <Pictures pictures={pictures ?? Array<undefined>(8).fill(undefined)} hasNames={hasNames} />
      {hasNextPage && (
        <div className="flex justify-center border-t border-rule p-3">
          <Button type="button" variant="outline" size="sm" isLoading={isFetchingNextPage} onClick={() => void fetchNextPage()}>Show more</Button>
        </div>
      )}
    </>
  )
}

/** How this choice differs from the newest version, in pictures. */
export function Changes({ projectId, rules }: { projectId: number; rules: VersionRules }) {
  /** The group all images are shown of, or null for some of them. */
  const [shown, setShown] = useState<ChangeGroup | null>(null)
  const { data, error, isFetching, refetch } = useQuery({ ...versionChangesQuery(projectId, rules), placeholderData: keepPreviousData })
  const isFirst = data?.number === null
  const counts = data?.counts
  const total = counts ? counts.new + counts.changed + counts.gone : 0
  const hasTabs = shown !== null && !isFirst && !!counts

  return (
    <section aria-label="Differences">
      <PanelStrip className={cn('justify-between', hasTabs && 'overflow-x-auto')}>
        {hasTabs ? (
          <div className="flex h-full gap-5">
            {GROUPS.map(({ group, name }) => (
              <button key={group} type="button" aria-pressed={shown === group} onClick={() => setShown(group)} className={tabClass(shown === group)}>
                {name} <span className="type-figure text-gray-600">{counts[group].toLocaleString()}</span>
              </button>
            ))}
          </div>
        ) : (
          <h2 className="type-column text-gray-600">{!data || isFirst ? 'What goes in' : `Since version ${data.number}`}</h2>
        )}
        {total > (shown ? 0 : (data?.pictures.length ?? 0)) && (
          <button type="button" className="shrink-0 rounded-xs text-sm font-medium text-brand-700 hover:underline" onClick={() => setShown(shown ? null : (GROUPS.find(({ group }) => counts?.[group])?.group ?? 'new'))}>
            {shown ? 'Show some' : 'See all'}
          </button>
        )}
      </PanelStrip>
      {counts && !hasTabs && (
        <p className="type-finding px-4 py-4 text-gray-900 sm:px-6">{isFirst ? plural(total, 'image') : imagesFinding(counts)}</p>
      )}
      {!data && error ? (
        <ErrorState title="Could not compare it" error={error} onRetry={() => void refetch()} isRetrying={isFetching} />
      ) : shown ? (
        <All key={shown} projectId={projectId} rules={rules} group={shown} hasNames={!isFirst} />
      ) : (
        (!data || data.pictures.length > 0) && <Pictures pictures={data?.pictures ?? Array<undefined>(8).fill(undefined)} hasNames={!isFirst} />
      )}
    </section>
  )
}
