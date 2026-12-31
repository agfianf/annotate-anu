import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { HeaderAction, HeaderPlace } from '@/components/project-config/ListParts'
import { PROJECT_PLACE_ID } from '@/components/projectActions'
import { Button } from '@/components/ui/button'
import { Choice } from '@/components/ui/Choice'
import { ArrowLeft, ArrowRight, Layers } from '@/components/ui/icons'
import { EmptyState, ErrorState } from '@/components/ui/PageState'
import { Panel, PanelStrip } from '@/components/ui/Panel'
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
import { imagesFinding } from './finding'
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
        <span className="flex items-center gap-2 lg:h-[68px]">
          <Choice label="Compare from" value={before.id} onChange={(id) => onChoose(id, after.id)}>{options(after.id)}</Choice>
          <ArrowRight className="size-4 shrink-0 text-gray-600" />
          <Choice label="Compare to" value={after.id} onChange={(id) => onChoose(before.id, id)}>{options(before.id)}</Choice>
        </span>
      </HeaderPlace>
      <HeaderAction>
        <Button variant="outline" size="sm" isLoading={isSaving} onClick={() => void save()}>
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
  <div role="status" aria-label="Comparing the versions" className="flex min-h-[calc(100dvh-69px)] max-lg:flex-col">
    <span className="space-y-3 border-rule p-6 lg:w-[360px] lg:border-r">
      {[0, 1, 2, 3].map((i) => <span key={i} className="skeleton block h-9" />)}
    </span>
    <span className="flex flex-1 gap-px">
      <span className="skeleton block h-[60vh] flex-1" />
      <span className="skeleton block h-[60vh] flex-1 max-sm:hidden" />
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
    { group: 'changed' as const, name: 'Changed', colour: 'bg-amber-500' },
    { group: 'new' as const, name: 'New', colour: 'bg-brand-500' },
    { group: 'gone' as const, name: 'Gone', colour: 'bg-gray-500' },
  ]
  const more = labels.reduce((sum, label) => sum + label.after - label.before, 0)
  const found = KINDS.filter((one) => kinds[one.kind])

  return (
    <div className="flex bg-white max-lg:flex-col lg:h-[calc(100dvh-69px)]">
      <div className="shrink-0 border-rule max-lg:border-b lg:w-[360px] lg:overflow-y-auto lg:border-r">
        <p className="type-finding border-b border-rule px-4 py-5 text-gray-900 sm:px-6">
          {more !== 0 && `${Math.abs(more).toLocaleString()} ${more > 0 ? 'more' : 'fewer'} ${Math.abs(more) === 1 ? 'annotation' : 'annotations'}, `}
          {more !== 0 && counts.new + counts.changed + counts.gone === 0 ? 'the same images' : imagesFinding(counts)}
        </p>
        <div role="group" aria-label="Which images">
          <PanelStrip className="type-column justify-between text-gray-600">
            <span>Images</span>
          </PanelStrip>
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
              className={cn(summary, 'transition-colors focus-visible:-outline-offset-2', group === one.group ? 'bg-brand-50' : 'enabled:hover:bg-band disabled:text-gray-600')}
            >
              <Summary {...one} count={counts[one.group]} />
            </button>
          ))}
          <p className={summary}>
            <Summary name="The same" colour="bg-track" count={counts.same} />
          </p>
        </div>
        {found.length > 0 && (
          <Panel title={counts.changed === 1 ? 'In the changed one' : 'In the changed ones'} id="compare-kinds" className="border-b border-rule">
            <dl className="divide-y divide-rule text-sm">
              {found.map((one) => (
                <div key={one.kind} className="flex h-9 items-center justify-between gap-3 px-4 sm:px-6">
                  <dt className="text-gray-900">{one.name}</dt>
                  <dd className="type-figure text-gray-900">{kinds[one.kind]!.toLocaleString()}</dd>
                </div>
              ))}
            </dl>
          </Panel>
        )}
        <LabelTable rows={labels} title={`Version ${after.number}`} hasBefore />
      </div>
      {counts.changed + counts.new + counts.gone === 0 ? (
        <EmptyState icon={Layers} title="Nothing differs" className="flex-1">Both versions have the same images with the same annotations.</EmptyState>
      ) : (
        <Images key={`${group} ${kind}`} projectId={projectId} before={before} after={after} group={group} kind={kind} kinds={found} onKind={setKind} colours={colours} names={names} />
      )}
    </div>
  )
}

const summary = 'flex h-10 w-full items-center gap-3 border-b border-rule px-4 text-left text-sm text-gray-900 sm:px-6'

const Summary = ({ name, colour, count }: { name: string; colour: string; count: number }) => (
  <>
    <span aria-hidden="true" className={cn('size-2.5 shrink-0 rounded-xs', colour)} />
    <span className="min-w-0 flex-1">{name}</span>
    <span className="type-figure">{count.toLocaleString()}</span>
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

const Key = ({ children }: { children: string }) => <kbd className="type-figure inline-flex size-5 items-center justify-center rounded-xs border border-rule text-gray-900">{children}</kbd>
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
      <span role="status" aria-label="Loading the images" className="flex flex-1">
        <span className="skeleton block h-[60vh] flex-1" />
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
    <section aria-label="Images" className="flex min-w-0 flex-1 flex-col lg:overflow-y-auto">
      <header className="flex min-h-[52px] shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-rule px-4 py-2 sm:px-6">
        <span className="min-w-0">
          <h2 title={shown?.file_path} className="type-name truncate text-gray-900">{current?.filename}</h2>
          {place && <span className="block truncate text-xs text-gray-600">{SPLIT_NAMES[place.split] ?? place.split}, {place.task_name}</span>}
        </span>
        <span className="ml-auto flex flex-wrap items-center gap-4">
          {group === 'changed' && (
            <>
              <label className="flex cursor-pointer items-center gap-2 text-sm text-gray-900">
                <input type="checkbox" checked={isFaded} onChange={(event) => setIsFaded(event.target.checked)} className="size-4 accent-brand-600" />
                Fade what is the same
              </label>
              {kinds.length > 1 && (
                <Choice label="Kind of change" value={kind} onChange={(value) => onKind(value as ChangeKind | '')}>
                  <option value="">Any change</option>
                  {kinds.map((one) => <option key={one.kind} value={one.kind}>{one.name}</option>)}
                </Choice>
              )}
            </>
          )}
        </span>
      </header>

      {image.error && !shown ? (
        <ErrorState title="Could not load the image" error={image.error} onRetry={() => void image.refetch()} isRetrying={image.isFetching} />
      ) : (
        <div className={cn('grid shrink-0 divide-rule border-b border-rule max-sm:divide-y sm:divide-x', sides.length > 1 && 'sm:grid-cols-2')}>
          {sides.map(({ version, side, changed }) => (
            <figure key={version.id} className="flex min-w-0 flex-col">
              <PanelStrip className="shrink-0 justify-between text-gray-600">
                <figcaption className="type-column">Version {version.number}</figcaption>
                <span className="type-figure">{shortDate(version.frozen_at)}</span>
              </PanelStrip>
              <span className="flex flex-1 justify-center">
                {shown ? (
                  <ComparePicture image={shown} same={placed(side?.shapes)} changed={placed(changed)} isFaded={isFaded && group === 'changed'} colours={colours} />
                ) : (
                  <span className="skeleton block aspect-[4/3] w-full" />
                )}
              </span>
            </figure>
          ))}
        </div>
      )}

      <div aria-live="polite" className="flex min-h-[52px] shrink-0 flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2 text-sm text-gray-900 sm:px-6">
        {chips.map((chip) => {
          const words = KINDS.find((one) => one.kind === chip.kind)?.chip
          return (
            <span key={`${chip.kind} ${chip.before} ${chip.after}`} className="flex items-center gap-2">
              {(chip.before || chip.after) && <span className="type-figure">{chip.count.toLocaleString()}</span>}
              {chip.before && <Tag label={chip.before} />}
              {chip.kind === 'relabelled' && <ArrowRight className="size-3.5 text-gray-600" />}
              {chip.after && chip.after !== chip.before && <Tag label={chip.after} />}
              {/* The arrow says it, but not to a screen reader */}
              <span className={chip.kind === 'relabelled' ? 'sr-only' : undefined}>{words}</span>
            </span>
          )
        })}
        {group !== 'changed' && tags.map(({ label }) => <Tag key={label} label={label} />)}
        {group !== 'changed' && current && <span>{current.changes === 0 ? 'No annotations' : `${current.changes.toLocaleString()} ${current.changes === 1 ? 'annotation' : 'annotations'}`}</span>}
      </div>

      <PanelStrip className="mt-auto shrink-0 justify-between border-t">
        <p className="type-figure text-gray-900">{total === 0 ? '0' : (at + 1).toLocaleString()} <span className="text-gray-600">/ {total.toLocaleString()} {group}</span></p>
        <span className="flex items-center gap-2 text-xs text-gray-600">
          <Button variant="ghost" size="icon" className="sm:hidden" aria-label="Previous image" disabled={at === 0} onClick={() => go(-1)}><ArrowLeft /></Button>
          <Button variant="ghost" size="icon" className="sm:hidden" aria-label="Next image" disabled={at >= images.length - 1} onClick={() => go(1)}><ArrowRight /></Button>
          <span className="flex items-center gap-2 max-sm:hidden">Previous <Key>A</Key> Next <Key>D</Key></span>
        </span>
      </PanelStrip>
      <ol ref={strip} aria-label="Images" className="flex shrink-0 gap-0.5 overflow-x-auto [scrollbar-width:thin]">
        {images.map((one, i) => (
          <li key={one.id} className="shrink-0">
            <button type="button" onClick={() => setAt(i)} aria-current={i === at || undefined} aria-label={`${one.filename}, ${one.changes} ${group === 'changed' ? (one.changes === 1 ? 'change' : 'changes') : (one.changes === 1 ? 'annotation' : 'annotations')}`} className="group relative block focus-visible:-outline-offset-2">
              <Preview picture={one} size="1x" strokeWidth={1} className="h-24 w-32 max-sm:h-16 max-sm:w-20" />
              {/* Over the picture, because the row cuts off what stands out of it */}
              <span aria-hidden="true" className={cn('absolute inset-0 border-brand-500', i === at ? 'border-3' : 'group-hover:border-2')} />
              <span className="type-figure absolute bottom-1 right-1 rounded-xs bg-white px-1 text-gray-900">{one.changes.toLocaleString()}</span>
            </button>
          </li>
        ))}
        {isFetchingNextPage && <li className="skeleton h-24 w-32 shrink-0 max-sm:h-16 max-sm:w-20" />}
      </ol>
    </section>
  )
}
