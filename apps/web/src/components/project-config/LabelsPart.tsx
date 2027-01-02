import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { memo, useCallback, useDeferredValue, useMemo, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import ConfirmationModal from '@/components/ConfirmationModal'
import { Button } from '@/components/ui/button'
import { Image, Palette, Plus, Search, Trash2 } from '@/components/ui/icons'
import { EmptyState } from '@/components/ui/PageState'
import { useAuth } from '@/contexts/AuthContext'
import { encodeExploreView } from '@/hooks/useExploreUrlSync'
import { refreshBoards } from '@/lib/board-queries'
import { labelsApi, type Label } from '@/lib/api-client'
import { getApiErrorMessage } from '@/lib/api-error'
import { plural } from '@/lib/format'
import { labelsOverviewQuery, type LabelOverview } from '@/lib/project-config'
import { membersQuery, projectQuery } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { deletionText, inProjectOrder, isLimited, isUnused, KEYS, NEW, shownLabels, type LabelSort, unusedText } from './config-logic'
import { RowsSkeleton } from './ConfigSkeleton'
import { LabelCrop } from './LabelCrop'
import { LabelPanel } from './LabelPanel'
import { LabelTag } from './LabelTag'
import { Choice } from '@/components/ui/Choice'
import { HeaderAction, ListBar, ListFrame, ListHead, RowName } from './ListParts'
import { SearchField } from '@/components/ui/SearchField'
import { ActionsMenu } from '@/components/ui/ActionsMenu'
import { focusRow, neighbourOf, onRowClicked, rowClass } from './rows'
import type { PartProps } from './types'
import { useIsNear } from './useIsNear'

const SORT_KEY = 'projectLabelsSort'
/** So long a name does not fit into the narrow column. */
const LONG_NAME = 14

/** Large pictures while the list is short, one more line for each label otherwise. Without the numbers their columns are left out. */
const COLUMNS = {
  roomy: '@min-[520px]:grid-cols-[44px_minmax(0,1fr)_162px_62px_44px] @min-[720px]:grid-cols-[44px_166px_278px_minmax(0,1fr)_62px_44px]',
  dense: '@min-[520px]:grid-cols-[44px_minmax(0,1fr)_132px_62px_44px] @min-[720px]:grid-cols-[44px_278px_228px_minmax(0,1fr)_62px_44px]',
  bare: '@min-[520px]:grid-cols-[44px_minmax(0,2fr)_minmax(0,1fr)_44px]',
}

export function LabelsPart({ project, item, onChoose, onDraft, onChanged }: PartProps) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { user } = useAuth()
  const addButton = useRef<HTMLButtonElement>(null)
  const [text, setText] = useState('')
  const [isUnusedOnly, setIsUnusedOnly] = useState(false)
  const [sort, setSort] = useState<LabelSort>(() => (localStorage.getItem(SORT_KEY) === 'project' ? 'project' : 'used'))
  const [toDelete, setToDelete] = useState<Label | null>(null)
  const overviewQuery = useQuery(labelsOverviewQuery(project.id))
  const { data: members, isError: hasNoMembers } = useQuery({ ...membersQuery(project.id), enabled: project.user_role !== 'owner' })

  const labels = useMemo(() => inProjectOrder(project.labels), [project.labels])
  const isCounting = overviewQuery.isPending
  // An answer without a single label is none.
  const overview = overviewQuery.data?.size ? overviewQuery.data : undefined
  const hasNumbers = isCounting || !!overview

  // A maintainer of some tasks may add labels, but not change those that everybody else works with too.
  const canAdd = project.user_role === 'owner' || project.user_role === 'maintainer'
  const own = members?.find(({ user_id }) => user_id === user?.id)
  const canChange = project.user_role === 'owner' || (project.user_role === 'maintainer' && (hasNoMembers || !!members) && !isLimited(own))

  const isLong = labels.length > KEYS
  const isDense = isLong || labels.some(({ name }) => name.length > LONG_NAME)
  const layout = !hasNumbers ? 'bare' : isDense ? 'dense' : 'roomy'
  const usedSort = isLong && hasNumbers ? sort : 'project'
  const hasAttributes = labels.some(({ attributes_schema }) => attributes_schema?.length)
  const unusedCount = overview ? labels.filter(({ id }) => isUnused(overview.get(id))).length : 0
  const isFilteringUnused = isLong && isUnusedOnly && unusedCount > 0
  // Typing stays quick while hundreds of rows follow.
  const appliedText = useDeferredValue(text)
  const shown = useMemo(() => shownLabels(labels, { text: appliedText, sort: usedSort, isUnusedOnly: isFilteringUnused }, overview), [labels, appliedText, usedSort, isFilteringUnused, overview])
  const keys = useMemo(() => new Map(labels.slice(0, KEYS).map(({ id }, index) => [id, index + 1])), [labels])

  const isAdding = item === NEW && canAdd
  const chosen = isAdding ? undefined : labels.find(({ id }) => id === item)

  const close = useCallback(() => {
    focusRow(item, addButton.current)
    onChoose(undefined)
  }, [item, onChoose])

  const seeInExplore = useCallback(
    (label: Label) => void navigate({ to: '/dashboard/projects/$projectId', params: { projectId: String(project.id) }, search: { tab: 'explore', view: encodeExploreView({ filters: { labels: [label.id] } }) } }),
    [navigate, project.id]
  )

  const { refetch: recount } = overviewQuery
  const askDelete = useCallback(
    (label: Label) => {
      setToDelete(label)
      // The question names a number, so it has to be a fresh one.
      void recount()
    },
    [recount]
  )

  const remove = async (label: Label) => {
    try {
      await labelsApi.delete(project.id, label.id)
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'The label could not be deleted'))
      return
    }
    toast.success(`${label.name} was deleted`)
    const next = neighbourOf(label.id)
    if (item === label.id) onChoose(undefined, true)
    queryClient.setQueryData(projectQuery(project.id).queryKey, (old) => old && { ...old, labels: old.labels.filter(({ id }) => id !== label.id) })
    reload()
    // Once the question has closed, which gives the focus back to a button that is gone
    setTimeout(() => (document.activeElement === document.body || !document.activeElement) && focusRow(next, addButton.current), 200)
  }

  const reload = () => {
    onChanged()
    void queryClient.invalidateQueries({ queryKey: labelsOverviewQuery(project.id).queryKey })
    // The list of projects shows the labels, and the pictures everywhere have their colours.
    void queryClient.invalidateQueries({ queryKey: ['projects'] })
    void queryClient.invalidateQueries({ queryKey: ['previews'] })
    // A job that was loaded ahead has them too.
    void queryClient.invalidateQueries({ queryKey: ['job'] })
    // Explore and its charts
    for (const key of ['project-explore-infinite', 'sidebar-aggregations']) void queryClient.invalidateQueries({ queryKey: [key, String(project.id)] })
    refreshBoards(queryClient, String(project.id))
  }

  return (
    <>
      {canAdd && (
        <HeaderAction>
          <Button ref={addButton} size="sm" onClick={() => (isAdding ? document.getElementById('label-name')?.focus() : onChoose(NEW))}>
            <Plus />
            Add label
          </Button>
        </HeaderAction>
      )}
      <ListFrame chosen={chosen?.id} onChoose={onChoose}>
        {labels.length === 0 ? (
          <EmptyState icon={Palette} title="No labels yet" action={canAdd && !isAdding && <Button onClick={() => onChoose(NEW)}>Add the first label</Button>}>
            {canAdd ? 'Annotating needs at least one label, such as “car” or “person”.' : 'The people who manage this project have not added any yet.'}
          </EmptyState>
        ) : (
          <>
            <ListBar
              hint={isLong ? 'Keys 1 to 9 pick the first nine' : 'The key picks the label while annotating'}
              hintTitle={isLong ? 'While annotating, in the order the labels were added' : undefined}
            >
              <SearchField label="Find a label" value={text} onChange={setText} />
              {isLong && hasNumbers && (
                <Choice
                  label="Order"
                  value={sort}
                  onChange={(next) => {
                    setSort(next as LabelSort)
                    localStorage.setItem(SORT_KEY, next)
                  }}
                  options={[{ value: 'used', name: 'Most used first' }, { value: 'project', name: 'Project order' }]}
                />
              )}
              {isLong && unusedCount > 0 && (
                <Button variant="outline" size="sm" aria-pressed={isFilteringUnused} onClick={() => setIsUnusedOnly(!isUnusedOnly)} className={cn(isFilteringUnused && 'border-brand-500 bg-brand-50 text-brand-800')}>
                  Not used yet
                  <span className="type-figure text-gray-600">{unusedCount.toLocaleString()}</span>
                </Button>
              )}
              <span className="sr-only" aria-live="polite">
                {(appliedText || isFilteringUnused) && `${shown.length.toLocaleString()} of ${plural(labels.length, 'label')}`}
              </span>
            </ListBar>
            <ListHead
              className={COLUMNS[layout]}
              columns={
                <>
                  <span>Key</span>
                  <span>Label</span>
                  {hasNumbers && <span>Examples</span>}
                  <span className={cn(hasNumbers && '@max-[720px]:hidden')}>{hasAttributes && 'Attributes'}</span>
                  {hasNumbers && <span className="text-right">Images</span>}
                  <span />
                </>
              }
            />
            {usedSort === 'used' && isCounting ? (
              <RowsSkeleton label="Loading the labels" rows={Math.min(labels.length, 14)} className="h-[50px]" />
            ) : shown.length === 0 ? (
              <EmptyState
                icon={Search}
                title="No label matches"
                action={
                  <Button
                    variant="outline"
                    onClick={() => {
                      setText('')
                      setIsUnusedOnly(false)
                    }}
                  >
                    Show all labels
                  </Button>
                }
              />
            ) : (
              <ul aria-label="Labels">
                {shown.map((label) => (
                  <LabelRow
                    key={label.id}
                    label={label}
                    digit={keys.get(label.id)}
                    layout={layout}
                    overview={overview?.get(label.id)}
                    isCounting={isCounting || overviewQuery.isFetching}
                    unused={unusedText(isLimited(own))}
                    isChosen={label.id === chosen?.id}
                    onChoose={onChoose}
                    onExplore={seeInExplore}
                    onDelete={canChange ? askDelete : undefined}
                  />
                ))}
              </ul>
            )}
          </>
        )}
      </ListFrame>

      {(chosen || isAdding) && (
        <LabelPanel
          key={chosen?.id ?? NEW}
          project={project}
          label={chosen}
          overview={chosen && overview?.get(chosen.id)}
          isCounting={isCounting}
          canChange={isAdding || canChange}
          note={canAdd && !canChange && (hasNoMembers || members) ? 'You can open only some tasks of this project, so you cannot change its labels.' : undefined}
          onDraft={onDraft}
          onSaved={reload}
          onDelete={askDelete}
          onClose={close}
        />
      )}
      <ConfirmationModal
        isOpen={toDelete !== null}
        onClose={() => setToDelete(null)}
        onConfirm={() => (toDelete ? remove(toDelete) : undefined)}
        title={`Delete the label ${toDelete?.name}?`}
        message={<span className="wrap-anywhere">{toDelete && (overviewQuery.isFetching ? 'Counting its annotations. All of them are deleted with it, in all jobs of the project. This cannot be undone.' : deletionText(overviewQuery.isError ? undefined : overview?.get(toDelete.id)))}</span>}
        confirmText="Delete label"
        isDangerous
      />
    </>
  )
}

interface LabelRowProps {
  label: Label
  /** The key that picks it on the annotation page. */
  digit: number | undefined
  layout: keyof typeof COLUMNS
  overview: LabelOverview | undefined
  isCounting: boolean
  /** What to say when it has no examples because nothing uses it. */
  unused: string
  isChosen: boolean
  onChoose: (id: string) => void
  onExplore: (label: Label) => void
  onDelete?: (label: Label) => void
}

const LabelRow = memo(function LabelRow({ label, digit, layout, overview, isCounting, unused, isChosen, onChoose, onExplore, onDelete }: LabelRowProps) {
  const row = useRef<HTMLLIElement>(null)
  const isNear = useIsNear(row)
  const attributes = label.attributes_schema ?? []
  const attributeNames = attributes.map(({ name }) => name).join(', ')
  const isDense = layout === 'dense'
  const isBare = layout === 'bare'
  const size = isDense ? 36 : 46

  return (
    <li
      ref={row}
      onClick={(event) => onRowClicked(event, () => onChoose(label.id))}
      className={cn(
        rowClass(isChosen),
        '@max-[520px]:flex @max-[520px]:flex-wrap @max-[520px]:items-center @max-[520px]:gap-2 @max-[520px]:py-2.5 @min-[520px]:grid @min-[520px]:items-center',
        isDense || isBare ? '[contain-intrinsic-size:auto_50px] @min-[520px]:h-[50px]' : '[contain-intrinsic-size:auto_70px] @min-[520px]:h-[70px]',
        COLUMNS[layout]
      )}
    >
      <span className="@max-[520px]:hidden">
        {digit && (
          <kbd aria-label={`Key ${digit}`} title={`Press ${digit} while annotating`} className="type-figure grid size-6 place-items-center rounded-xs border border-rule text-gray-900">
            {digit}
          </kbd>
        )}
      </span>
      <span className="flex min-w-0 pr-4 @max-[520px]:flex-1">
        <RowName id={label.id} isChosen={isChosen} title={label.name}>
          <LabelTag name={label.name} color={label.color} />
        </RowName>
      </span>
      {!isBare && (
        <span className="flex min-w-0 gap-1.5 @max-[520px]:order-last @max-[520px]:w-full">
          {overview ? (
            overview.examples.length > 0 ? (
              overview.examples.map((example, index) => (
                <LabelCrop
                  key={`${example.picture.id}-${index}`}
                  example={isNear ? example : undefined}
                  color={label.color}
                  width={size}
                  height={size}
                  strokeWidth={isDense ? 1.2 : 1.4}
                  className={cn(isDense ? 'size-9' : 'size-[46px]', '@min-[520px]:@max-[720px]:nth-[n+4]:hidden')}
                />
              ))
            ) : (
              isUnused(overview) && <span className="text-xs text-gray-600">{unused}</span>
            )
          ) : (
            isCounting && [0, 1, 2].map((index) => <span key={index} className={cn('skeleton shrink-0', isDense ? 'size-9' : 'size-[46px]')} />)
          )}
        </span>
      )}
      <span title={attributeNames || undefined} className={cn('truncate pr-3 text-xs text-gray-600', isBare ? '@max-[520px]:hidden' : '@max-[720px]:hidden')}>
        <span className="sr-only">Attributes: {!attributeNames && 'none'}</span>
        {attributeNames}
      </span>
      {!isBare && (
        <span className="type-figure text-right text-gray-900">
          {overview ? (
            <>
              {overview.image_count.toLocaleString()}
              <span className="text-gray-600 @min-[520px]:sr-only"> {overview.image_count === 1 ? 'image' : 'images'}</span>
            </>
          ) : (
            isCounting && <span className="skeleton inline-block h-3.5 w-8 align-middle" />
          )}
        </span>
      )}
      <span className="flex justify-end">
        <ActionsMenu
          className="size-8"
          label={`More for ${label.name}`}
          items={[
            ...(isUnused(overview) ? [] : [{ name: 'See its images in Explore', icon: <Image />, onClick: () => onExplore(label) }]),
            ...(onDelete ? [{ name: 'Delete label', icon: <Trash2 />, onClick: () => onDelete(label), isDanger: true }] : []),
          ]}
        />
      </span>
    </li>
  )
})
