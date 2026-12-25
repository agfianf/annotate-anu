import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { Choice, HeaderAction, HeaderPlace } from '@/components/project-config/ListParts'
import { PROJECT_PLACE_ID } from '@/components/projectActions'
import { Button } from '@/components/ui/button'
import { ArrowLeft, ArrowRight, Download, Layers } from '@/components/ui/icons'
import { EmptyState, ErrorState } from '@/components/ui/PageState'
import { Preview } from '@/components/ui/Preview'
import { SoftTag } from '@/components/ui/SoftTag'
import { getApiErrorMessage } from '@/lib/api-error'
import { DEFAULT_TAG_COLOR } from '@/lib/colors'
import { changeChips } from '@/lib/dataset-versions'
import { comparedImageQuery, comparedImagesQuery, comparisonQuery, frozenVersionsQuery, versionsApi, type ChangeGroup, type ChangeKind, type Comparison, type DatasetVersion, type VersionShape } from '@/lib/dataset-versions-client'
import { saveBlob } from '@/lib/export-client'
import { isDialogOpen, isTyping } from '@/lib/shortcuts'
import { cn } from '@/lib/utils'
import { ComparePicture } from './ComparePicture'
import { shortDate } from './dates'
import { LabelTable } from './LabelTable'

interface CompareVersionsProps {
  projectId: number
  afterId: string
  /** The id of the other one, or `previous` for the one before. */
  from: string
  onChoose: (beforeId: string, afterId: string) => void
}

const KINDS: { kind: ChangeKind; name: string; chip: string }[] = [
  { kind: 'relabelled', name: 'Got another label', chip: 'got another label' },
  { kind: 'added', name: 'Added', chip: 'added' },
  { kind: 'removed', name: 'Removed', chip: 'removed' },
  { kind: 'moved', name: 'Outline moved', chip: 'moved' },
  { kind: 'details', name: 'Other attributes', chip: 'has other attributes' },
  { kind: 'split', name: 'Image in another split', chip: 'The image is in another split' },
  { kind: 'file', name: 'Another image file', chip: 'The image file was replaced' },
]

/** The one that was asked for, or else the one before it, or else any other. */
const otherOf = (versions: DatasetVersion[], after: DatasetVersion | undefined, from: string) =>
  versions.find(({ id }) => id === from && id !== after?.id) ?? versions.find(({ number }) => !!after && number < after.number) ?? versions.find(({ id }) => id !== after?.id)

export function CompareVersions({ projectId, afterId, from, onChoose }: CompareVersionsProps) {
  const { data: versions, error, isFetching, refetch } = useQuery(frozenVersionsQuery(projectId))
  const after = versions?.find(({ id }) => id === afterId)
  const before = versions && otherOf(versions, after, from)
  const comparison = useQuery(comparisonQuery(projectId, before?.id ?? '', after?.id ?? ''))
  const [isSaving, setIsSaving] = useState(false)

  if (!versions) {
    return error ? <ErrorState title="Could not load the versions" error={error} onRetry={() => void refetch()} isRetrying={isFetching} /> : <Waiting />
  }
  if (!before || !after) {
    return (
      <EmptyState icon={Layers} title={after ? 'There is no other version yet' : 'This version does not exist'}>
        {after ? 'Two of them can be compared.' : 'It may have been deleted, or it is still being made.'}
      </EmptyState>
    )
  }

  const save = async () => {
    setIsSaving(true)
    try {
      saveBlob(await versionsApi.comparedList(projectId, before.id, after.id), `version-${before.number}-to-${after.number}.csv`)
    } catch (failure) {
      toast.error(getApiErrorMessage(failure, 'The list could not be downloaded'))
    } finally {
      setIsSaving(false)
    }
  }

  const options = (other: string) =>
    versions.map(({ id, number }) => (
      <option key={id} value={id} disabled={id === other}>Version {number}</option>
    ))
  return (
    <>
      <HeaderPlace id={PROJECT_PLACE_ID}>
        <span className="flex items-center gap-2">
          <Choice label="Compare from" value={before.id} onChange={(id) => onChoose(id, after.id)}>{options(after.id)}</Choice>
          <ArrowRight className="size-4 shrink-0 text-gray-600" />
          <Choice label="Compare to" value={after.id} onChange={(id) => onChoose(before.id, id)}>{options(before.id)}</Choice>
        </span>
      </HeaderPlace>
      <HeaderAction>
        <Button variant="outline" className="h-9 px-[13px]" isLoading={isSaving} onClick={() => void save()}>
          {!isSaving && <Download />}
          Download the list
        </Button>
      </HeaderAction>
      {comparison.data ? (
        <Compared key={`${before.id} ${after.id}`} projectId={projectId} comparison={comparison.data} />
      ) : comparison.error ? (
        <ErrorState title="Could not compare them" error={comparison.error} onRetry={() => void comparison.refetch()} isRetrying={comparison.isFetching} />
      ) : (
        <Waiting />
      )}
    </>
  )
}

const Waiting = () => (
  <div role="status" aria-label="Comparing the versions" className="flex min-h-[calc(100dvh-69px)] bg-canvas max-lg:flex-col">
    <span className="space-y-3 border-gray-200 bg-white p-4 lg:w-[320px] lg:border-r">
      {[0, 1, 2, 3].map((i) => <span key={i} className="skeleton block h-11" />)}
    </span>
    <span className="flex flex-1 gap-3 p-4">
      <span className="skeleton block h-[60vh] flex-1 rounded-lg" />
      <span className="skeleton block h-[60vh] flex-1 rounded-lg max-sm:hidden" />
    </span>
  </div>
)

function Compared({ projectId, comparison }: { projectId: number; comparison: Comparison }) {
  const { before, after, counts, kinds, labels } = comparison
  const [group, setGroup] = useState<ChangeGroup>(counts.changed ? 'changed' : counts.new ? 'new' : counts.gone ? 'gone' : 'changed')
  const [kind, setKind] = useState<ChangeKind | ''>('')
  const colours = useMemo(() => new Map(labels.map(({ id, color }) => [id, color ?? DEFAULT_TAG_COLOR])), [labels])
  const names = useMemo(() => new Map(labels.map(({ id, name }) => [id, name])), [labels])
  const groups = [
    { group: 'changed' as const, name: 'Changed', detail: 'The same image, other labels', colour: 'bg-amber-500' },
    { group: 'new' as const, name: 'New', detail: `Only in version ${after.number}`, colour: 'bg-brand-500' },
    { group: 'gone' as const, name: 'Gone', detail: `Only in version ${before.number}`, colour: 'bg-gray-500' },
  ]
  const found = KINDS.filter((one) => kinds[one.kind])

  return (
    <div className="flex bg-white max-lg:flex-col lg:h-[calc(100dvh-69px)]">
      <div className="shrink-0 border-gray-200 max-lg:border-b lg:w-[320px] lg:overflow-y-auto lg:border-r">
        <div role="group" aria-label="Which images" className="space-y-0.5 p-2.5">
          {groups.map((one) => (
            <button
              key={one.group}
              type="button"
              aria-pressed={group === one.group}
              disabled={counts[one.group] === 0}
              onClick={() => {
                setGroup(one.group)
                setKind('')
              }}
              className={cn('flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors', group === one.group ? 'bg-brand-50' : 'enabled:hover:bg-gray-50')}
            >
              <Summary {...one} count={counts[one.group]} />
            </button>
          ))}
          <p className="flex items-center gap-3 px-2.5 py-2">
            <Summary name="The same" detail="Not a label differs" colour="bg-gray-200" count={counts.same} />
          </p>
        </div>
        <div className="border-t border-gray-200">
          <LabelTable rows={labels} title={`Version ${after.number}`} hasBefore />
        </div>
        {found.length > 0 && (
          <div className="border-t border-gray-200 px-[18px] py-3.5">
            <h2 className="mb-1.5 text-sm font-semibold text-gray-900">In the {counts.changed.toLocaleString()} changed {counts.changed === 1 ? 'image' : 'images'}</h2>
            <dl className="text-sm">
              {found.map((one) => (
                <div key={one.kind} className="flex h-7 items-center justify-between gap-3">
                  <dt className="text-gray-600">{one.name}</dt>
                  <dd className="tabular-nums text-gray-900">{kinds[one.kind]!.toLocaleString()}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}
      </div>
      {counts.changed + counts.new + counts.gone === 0 ? (
        <EmptyState icon={Layers} title="Nothing differs" className="flex-1 bg-canvas">Both versions have the same images with the same labels.</EmptyState>
      ) : (
        <Images key={`${group} ${kind}`} projectId={projectId} before={before} after={after} group={group} kind={kind} kinds={found} onKind={setKind} colours={colours} names={names} />
      )}
    </div>
  )
}

const Summary = ({ name, detail, colour, count }: { name: string; detail: string; colour: string; count: number }) => (
  <>
    <span aria-hidden="true" className={cn('size-2.5 shrink-0 rounded-[3px]', colour)} />
    <span className="min-w-0 flex-1">
      <span className="block text-sm font-medium leading-5 text-gray-900">{name}</span>
      <span className="block text-xs leading-4 text-gray-600">{detail}</span>
    </span>
    <span className="text-sm font-semibold tabular-nums text-gray-900">{count.toLocaleString()}</span>
  </>
)

interface ImagesProps extends Pick<Comparison, 'before' | 'after'> {
  projectId: number
  group: ChangeGroup
  kind: ChangeKind | ''
  kinds: typeof KINDS
  onKind: (kind: ChangeKind | '') => void
  colours: ReadonlyMap<string, string>
  names: ReadonlyMap<string, string>
}

const Key = ({ children }: { children: string }) => <kbd className="inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-[5px] border border-gray-300 bg-white px-1 font-sans text-xs text-gray-700">{children}</kbd>
const SPLIT_NAMES: Record<string, string> = { train: 'Train', val: 'Val', test: 'Test', none: 'No split' }

/** One image of the group in both versions, and the others below. */
function Images({ projectId, before, after, group, kind, kinds, onKind, colours, names }: ImagesProps) {
  const queryClient = useQueryClient()
  const [at, setAt] = useState(0)
  const [isFaded, setIsFaded] = useState(true)
  const strip = useRef<HTMLOListElement>(null)
  const { data, error, isFetching, refetch, hasNextPage, isFetchingNextPage, fetchNextPage } = useInfiniteQuery(comparedImagesQuery(projectId, before.id, after.id, group, kind))
  const images = useMemo(() => data?.pages.flatMap((page) => page.images) ?? [], [data])
  const total = data?.pages[0].total ?? 0
  const current = images[at]
  const image = useQuery(comparedImageQuery(projectId, before.id, after.id, current?.id ?? ''))
  const next = images[at + 1]

  useEffect(() => {
    if (next) void queryClient.prefetchQuery(comparedImageQuery(projectId, before.id, after.id, next.id))
  }, [queryClient, projectId, before.id, after.id, next])
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && !error && at >= images.length - 8) void fetchNextPage()
  }, [at, images.length, hasNextPage, isFetchingNextPage, error, fetchNextPage])
  useEffect(() => {
    strip.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [at])

  const go = useCallback((by: 1 | -1) => setAt((now) => Math.min(Math.max(0, now + by), Math.max(0, images.length - 1))), [images.length])
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target) || isDialogOpen()) return
      const by = { d: 1, arrowright: 1, a: -1, arrowleft: -1 }[event.key.toLowerCase()] as 1 | -1 | undefined
      if (!by) return
      event.preventDefault()
      go(by)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [go])

  if (!data) {
    return error ? (
      <ErrorState title="Could not load the images" error={error} onRetry={() => void refetch()} isRetrying={isFetching} className="flex-1" />
    ) : (
      <span role="status" aria-label="Loading the images" className="flex flex-1 gap-3 bg-canvas p-4">
        <span className="skeleton block h-[60vh] flex-1 rounded-lg" />
      </span>
    )
  }

  // The one before stays until the next one is here, so that nothing jumps
  const shown = image.data
  const place = shown && (shown.after ?? shown.before)
  const sides = [
    { version: before, side: shown?.before, changed: shown?.changes.flatMap((change) => change.before ?? []) ?? [] },
    { version: after, side: shown?.after, changed: shown?.changes.flatMap((change) => change.after ?? []) ?? [] },
  ].filter(({ version }) => group === 'changed' || version === (group === 'new' ? after : before))
  const chips = shown ? changeChips(shown.changes) : []
  const tags = sides.map(({ side }) => side?.shapes.filter((shape) => shape.kind === 'tag') ?? []).at(-1) ?? []
  const Tag = ({ label }: { label: string }) => <SoftTag name={names.get(label) ?? 'A deleted label'} color={colours.get(label) ?? DEFAULT_TAG_COLOR} />
  const placed = (shapes: VersionShape[] = []) => shapes.filter((shape) => shape.kind !== 'tag')

  return (
    <section aria-label="Images" className="flex min-w-0 flex-1 flex-col bg-canvas px-4 pb-4 lg:overflow-y-auto">
      <header className="flex min-h-[52px] shrink-0 flex-wrap items-center gap-x-3 gap-y-1 py-2">
        <h2 title={shown?.file_path} className="min-w-0 truncate text-sm font-semibold text-gray-900">{current?.filename}</h2>
        {place && <span className="truncate text-xs text-gray-600">{SPLIT_NAMES[place.split] ?? place.split}, {place.task_name}</span>}
        {group === 'changed' && (
          <span className="ml-auto flex items-center gap-3">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-gray-900">
              <input type="checkbox" checked={isFaded} onChange={(event) => setIsFaded(event.target.checked)} className="size-4 accent-brand-600" />
              Fade what is the same
            </label>
            {kinds.length > 1 && (
              <Choice label="Kind of change" value={kind} onChange={(value) => onKind(value as ChangeKind | '')} className="h-[30px] text-[13px]">
                <option value="">Any change</option>
                {kinds.map((one) => <option key={one.kind} value={one.kind}>{one.name}</option>)}
              </Choice>
            )}
          </span>
        )}
      </header>

      {image.error && !shown ? (
        <ErrorState title="Could not load the image" error={image.error} onRetry={() => void image.refetch()} isRetrying={image.isFetching} />
      ) : (
        <div className={cn('grid shrink-0 gap-3', sides.length > 1 && 'sm:grid-cols-2')}>
          {sides.map(({ version, side, changed }) => (
            <figure key={version.id} className="min-w-0">
              <figcaption className="mb-1.5 flex items-baseline gap-2 text-sm font-medium text-gray-900">
                Version {version.number}
                <span className="text-xs font-normal text-gray-600">{shortDate(version.frozen_at)}</span>
              </figcaption>
              {shown ? (
                <ComparePicture image={shown} same={placed(side?.shapes)} changed={placed(changed)} isFaded={isFaded && group === 'changed'} colours={colours} />
              ) : (
                <span className="skeleton block aspect-[4/3] rounded-lg" />
              )}
            </figure>
          ))}
        </div>
      )}

      <div aria-live="polite" className="flex min-h-[60px] shrink-0 flex-wrap items-center gap-2 py-3 text-sm text-gray-600">
        {chips.map((chip) => {
          const words = KINDS.find((one) => one.kind === chip.kind)?.chip
          return (
            <span key={`${chip.kind} ${chip.before} ${chip.after}`} className="flex h-9 items-center gap-2 rounded-lg border border-gray-200 bg-white px-3">
              {chip.before && <Tag label={chip.before} />}
              {chip.kind === 'relabelled' && <ArrowRight className="size-3.5" />}
              {chip.after && chip.after !== chip.before && <Tag label={chip.after} />}
              {(chip.before || chip.after) && <span className="font-semibold tabular-nums text-gray-900">{chip.count.toLocaleString()}</span>}
              {words}
            </span>
          )
        })}
        {group !== 'changed' && tags.map(({ label }) => <Tag key={label} label={label} />)}
        {group !== 'changed' && current && <span>{current.changes === 0 ? 'No labels' : `${current.changes.toLocaleString()} ${current.changes === 1 ? 'label' : 'labels'}`}</span>}
      </div>

      <div className="mb-2 mt-auto flex shrink-0 items-center justify-between gap-3">
        <p className="text-sm font-semibold tabular-nums text-gray-900">{total === 0 ? 'No image' : `${(at + 1).toLocaleString()} of ${total.toLocaleString()}`} {group} {total === 1 ? 'image' : 'images'}</p>
        <span className="flex items-center gap-2 text-xs text-gray-600">
          <Button variant="outline" size="icon" className="size-8 sm:hidden" aria-label="Previous image" disabled={at === 0} onClick={() => go(-1)}><ArrowLeft /></Button>
          <Button variant="outline" size="icon" className="size-8 sm:hidden" aria-label="Next image" disabled={at >= images.length - 1} onClick={() => go(1)}><ArrowRight /></Button>
          <span className="flex items-center gap-2 max-sm:hidden">Next <Key>D</Key> Previous <Key>A</Key></span>
        </span>
      </div>
      <ol ref={strip} aria-label="Images" className="-mx-1 flex shrink-0 gap-1.5 overflow-x-auto p-1 [scrollbar-width:thin]">
        {images.map((one, i) => (
          <li key={one.id} className="shrink-0">
            <button type="button" onClick={() => setAt(i)} aria-current={i === at || undefined} aria-label={`${one.filename}, ${one.changes} ${group === 'changed' ? (one.changes === 1 ? 'change' : 'changes') : (one.changes === 1 ? 'label' : 'labels')}`} className={cn('relative block rounded-md transition-shadow', i === at ? 'ring-[3px] ring-brand-500' : 'hover:ring-2 hover:ring-brand-200')}>
              <Preview picture={one} size="1x" strokeWidth={1} className="h-[104px] w-[139px] rounded-md max-sm:h-16 max-sm:w-20" />
              <span className="absolute right-[5px] top-[5px] inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-brand-100 px-1.5 text-[11px] font-semibold tabular-nums text-brand-800">{one.changes.toLocaleString()}</span>
            </button>
          </li>
        ))}
        {isFetchingNextPage && <li className="skeleton h-[104px] w-[139px] shrink-0 rounded-md max-sm:h-16 max-sm:w-20" />}
      </ol>
    </section>
  )
}
