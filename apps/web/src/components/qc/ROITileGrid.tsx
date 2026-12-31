import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { Button } from '@/components/ui/button'
import { CheckCircle2 } from '@/components/ui/icons'
import { EmptyState, ErrorState } from '@/components/ui/PageState'
import { SoftTag } from '@/components/ui/SoftTag'
import { API_BASE_URL } from '@/lib/api-client'
import { getApiErrorMessage } from '@/lib/api-error'
import { plural } from '@/lib/format'
import { qcClient, type QCStats, type ROIClass, type ROITile } from '@/lib/qc-client'
import { cn } from '@/lib/utils'
import { COLUMNS, STAGE } from './JudgeView'
import { LookOnlyNote } from './LookOnly'
import { VerdictDot } from './verdicts'

/** The most the API gives at once. */
const MOST_AT_ONCE = 500
/** So many crops are judged together. */
const PAGE = 120
const RENEW_AFTER_MS = 60_000
/** An object without a label still needs a colour for its tag. */
const NO_LABEL_COLOR = '#6b7280'
const nameOf = (label: ROIClass | undefined) => label?.label_name ?? 'No label'

interface ROITileGridProps {
  sessionId: string
  mayOnlyLook: boolean
  /** These have a verdict now. */
  onJudged: (itemKeys: string[], stats: QCStats) => void
  /** Crops whose verdict was taken back. They are shown by themselves first, because the buttons judge every crop in the grid. */
  again: string[]
  /** Nothing is left in any label. */
  onDone: () => void
}

/**
 * Odd-one-out review: crops of one label, click the ones that do not belong, then confirm the rest or give the wrong ones their real label.
 */
export function ROITileGrid({ sessionId, mayOnlyLook, onJudged, again, onDone }: ROITileGridProps) {
  const [classes, setClasses] = useState<ROIClass[]>([])
  const [activeClass, setActiveClass] = useState<string | null>(null)
  const [tiles, setTiles] = useState<ROITile[]>([])
  const [remaining, setRemaining] = useState(0)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [reassignTo, setReassignTo] = useState('')
  const [isLoading, setIsLoading] = useState(true)
  const [isBusy, setIsBusy] = useState(false)
  const [loadError, setLoadError] = useState<unknown>(null)
  /** Another label with crops left, once this one has none. */
  const [nextClass, setNextClass] = useState<string | null>(null)

  // The link to a crop holds only for a while, and the grid loads a crop when it scrolls into sight. Reading the list again makes new links, at most once a minute, so that a crop that is really gone cannot do it for ever.
  const lastRenewed = useRef(0)

  /** The crops to judge again that have no new verdict yet. They are shown one label after the other. */
  const wanted = useRef<ROITile[]>([])
  const [isByItself, setIsByItself] = useState(false)

  const lastLoad = useRef(0)
  /** The label on screen, for what goes on after a request: another one may have been chosen meanwhile. */
  const shownClass = useRef(activeClass)
  useEffect(() => {
    shownClass.current = activeClass
  })
  const done = useRef(onDone)
  useEffect(() => {
    done.current = onDone
  })

  /** The buttons judge every crop in the grid, so none may stay that are not shown or are of another label. */
  const clearTiles = () => {
    setTiles([])
    setSelected(new Set())
  }

  // Whoever asks for a load sets the loading state first; the effect below runs when it already is.
  const load = useCallback(
    async (labelId: string | null, keepsMarks = false) => {
      const thisLoad = ++lastLoad.current
      try {
        const result = await qcClient.getROITiles(sessionId, labelId, PAGE)
        if (thisLoad !== lastLoad.current) return
        // The first answer names the label to show, which is then loaded in turn: one with crops left, if there is any.
        const first = labelId === null && wanted.current.length === 0 ? (result.tiles[0]?.label_id ?? result.classes[0]?.label_id ?? null) : null
        if (wanted.current.length > 0) {
          const label = wanted.current[0].label_id
          if (label !== labelId) {
            clearTiles()
            setReassignTo('')
            return setActiveClass(label)
          }
        }
        const again = wanted.current.filter((tile) => tile.label_id === labelId)
        if (labelId === null && result.remaining === 0 && again.length === 0 && !mayOnlyLook && result.classes.length > 0) return done.current()
        let next: string | null = null
        if (labelId !== null && result.remaining === 0 && !mayOnlyLook && wanted.current.length === 0) {
          const all = await qcClient.getROITiles(sessionId, null, 1)
          if (thisLoad !== lastLoad.current) return
          if (all.remaining === 0) return done.current()
          next = all.tiles[0]?.label_id ?? null
        }
        const isSwitching = first !== null
        if (isSwitching) setActiveClass(first)
        setTiles(isSwitching ? [] : again.length > 0 ? again : result.tiles)
        setIsByItself(again.length > 0)
        setRemaining(result.remaining)
        setClasses(result.classes)
        setNextClass(next)
        if (!keepsMarks) setSelected(new Set())
        if (!isSwitching) setIsLoading(false)
      } catch (error) {
        if (thisLoad !== lastLoad.current) return
        clearTiles()
        setLoadError(error)
        setIsLoading(false)
      }
    },
    [sessionId, mayOnlyLook]
  )

  /** These crops with new links. An older server only has them when they are among the first ones left. */
  const findCrops = useCallback(
    async (keys: string[]) => {
      const crops = await qcClient.findCrops(sessionId, keys)
      if (crops) return { crops, isOld: false }
      const { tiles: open } = await qcClient.getROITiles(sessionId, null, MOST_AT_ONCE)
      return { crops: open.filter((tile) => keys.includes(tile.item_key)), isOld: true }
    },
    [sessionId]
  )

  const findAgain = useRef(again)
  useEffect(() => {
    const keys = findAgain.current
    if (keys.length === 0) return void load(activeClass)
    findAgain.current = []
    void findCrops(keys)
      .then(({ crops, isOld }) => {
        const missing = keys.length - crops.length
        const verdicts = keys.length === 1 ? 'Your verdict was' : 'Your verdicts were'
        const which = missing === keys.length ? (missing === 1 ? 'The crop' : 'The crops') : plural(missing, 'crop')
        if (missing > 0) toast(`${verdicts} taken back. ${which} ${isOld ? `${missing === 1 ? 'is' : 'are'} among those left to judge` : `${missing === 1 ? 'is' : 'are'} not in this review any more`}.`)
        wanted.current = crops
        const label = crops[0]?.label_id ?? null
        if (label === null) return load(null)
        shownClass.current = label
        setActiveClass(label)
      })
      .catch(() => load(null))
  }, [activeClass, load, findCrops])

  const reload = useCallback(
    (keepsMarks = false) => {
      setIsLoading(true)
      setLoadError(null)
      return load(shownClass.current, keepsMarks)
    },
    [load]
  )

  const chooseClass = (labelId: string | null) => {
    const wasByItself = wanted.current.length > 0
    wanted.current = []
    if (labelId === activeClass) return wasByItself ? void reload() : undefined
    clearTiles()
    setReassignTo('')
    setIsLoading(true)
    setLoadError(null)
    setActiveClass(labelId)
  }

  const onCropError = useCallback(() => {
    if (Date.now() - lastRenewed.current < RENEW_AFTER_MS) return
    lastRenewed.current = Date.now()
    const old = wanted.current
    if (old.length === 0) return void reload(true)
    void findCrops(old.map(({ item_key }) => item_key)).then(
      ({ crops }) => {
        // Meanwhile they can have been judged, or another label chosen.
        if (wanted.current !== old) return
        wanted.current = crops
        void reload(true)
      },
      () => undefined
    )
  }, [reload, findCrops])

  const active = useMemo(() => classes.find(({ label_id }) => label_id === activeClass), [classes, activeClass])
  const activeName = nameOf(active)

  const toggle = (key: string) =>
    setSelected((before) => {
      const next = new Set(before)
      if (!next.delete(key)) next.add(key)
      return next
    })

  const submit = async (mode: 'confirm-rest' | 'reject-selected') => {
    if (isBusy || isLoading || tiles.length === 0) return
    const items =
      mode === 'reject-selected'
        ? [...selected].map((item_key) => ({ item_key, verdict: 'bad' as const, corrected_label_id: reassignTo || null }))
        : tiles.filter(({ item_key }) => !selected.has(item_key)).map(({ item_key }) => ({ item_key, verdict: 'good' as const }))
    if (items.length === 0) return
    setIsBusy(true)
    try {
      const result = await qcClient.recordBulk(sessionId, items)
      const judged = new Set(items.map(({ item_key }) => item_key))
      // Those of a set to judge again that have no verdict yet stay by themselves.
      wanted.current = wanted.current.filter(({ item_key }) => !judged.has(item_key))
      onJudged([...judged], result.stats)
      toast.success(`Saved ${plural(result.recorded, 'verdict')}`)
      await reload()
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'The verdicts were not saved. Try again.'))
    } finally {
      setIsBusy(false)
    }
  }

  const rest = tiles.length - selected.size
  return (
    <div className={cn(COLUMNS, 'max-lg:grid-rows-[auto_minmax(0,1fr)_auto]')}>
      <section aria-label="Labels" className="flex min-h-0 min-w-0 flex-col border-rule bg-white max-lg:border-b lg:col-start-2 lg:border-l">
        <h2 className="type-column flex h-10 shrink-0 items-center justify-between gap-2 border-b border-rule bg-band px-4 text-gray-600 max-lg:hidden">
          Label
          <span>Crops</span>
        </h2>
        <ul className="min-h-0 lg:overflow-y-auto max-lg:flex max-lg:gap-1.5 max-lg:overflow-x-auto max-lg:p-2">
          {classes.length === 0 && isLoading && [0, 1, 2].map((row) => <li key={row} className="skeleton m-2 h-7 max-lg:m-0 max-lg:w-24 max-lg:shrink-0" />)}
          {classes.map((label) => {
            const isActive = label.label_id === activeClass
            return (
              <li key={label.label_id ?? 'none'} className="lg:border-b lg:border-rule max-lg:shrink-0">
                <button
                  type="button"
                  onClick={() => chooseClass(label.label_id)}
                  aria-pressed={isActive}
                  className={cn(
                    'flex h-10 w-full items-center gap-2 text-sm transition-colors focus-visible:-outline-offset-2 max-lg:max-w-60 max-lg:rounded-xs max-lg:border max-lg:px-2.5 lg:border-l-[3px] lg:pl-[13px] lg:pr-4',
                    isActive ? 'border-brand-500 bg-brand-50' : 'border-transparent hover:bg-band max-lg:border-(--control-line)'
                  )}
                >
                  <SoftTag name={nameOf(label)} color={label.label_color || NO_LABEL_COLOR} title={nameOf(label)} className="min-w-0" />
                  <span className="type-figure ml-auto text-gray-900">{label.count.toLocaleString()}</span>
                </button>
              </li>
            )
          })}
        </ul>
      </section>

      <section aria-label={`Crops of ${activeName}`} className={cn(STAGE, 'min-h-0 overflow-y-auto p-2 lg:col-start-1 lg:row-start-1')}>
        {loadError ? (
          <ErrorState title="Could not load the crops" error={loadError} onRetry={() => void reload()} />
        ) : isLoading && tiles.length === 0 ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-1" role="status" aria-label="Loading the crops">
            {Array.from({ length: 40 }, (_, index) => (
              <div key={index} className="skeleton aspect-square" />
            ))}
          </div>
        ) : tiles.length === 0 ? (
          <EmptyState
            icon={CheckCircle2}
            title={classes.length === 0 ? 'No crops yet' : `Nothing left to judge in ${activeName}`}
            action={nextClass !== null && <Button onClick={() => chooseClass(nextClass)}>Go on with {nameOf(classes.find(({ label_id }) => label_id === nextClass))}</Button>}
          >
            {classes.length === 0 && 'They appear here as soon as somebody annotates an image.'}
          </EmptyState>
        ) : (
          <ul className={cn('grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-1', isLoading && 'opacity-50')}>
            {tiles.map((tile) => {
              const isSelected = selected.has(tile.item_key)
              const confidence = tile.confidence == null ? null : `${(tile.confidence * 100).toFixed(0)}%`
              return (
                <li key={tile.item_key} className="[contain-intrinsic-size:120px] [content-visibility:auto]">
                  <button
                    type="button"
                    onClick={() => toggle(tile.item_key)}
                    disabled={mayOnlyLook}
                    aria-pressed={mayOnlyLook ? undefined : isSelected}
                    aria-label={mayOnlyLook ? tile.filename : `${tile.filename}, not ${activeName}`}
                    title={confidence ? `${tile.filename}, ${confidence}` : tile.filename}
                    className={cn(
                      'relative block aspect-square w-full overflow-hidden rounded-xs border-2 bg-gray-200 bg-clip-padding focus-visible:-outline-offset-2',
                      isSelected ? 'border-red-500' : 'border-transparent enabled:hover:border-brand-400'
                    )}
                  >
                    <img src={`${API_BASE_URL}${tile.crop_url}`} alt="" loading="lazy" onError={onCropError} className="size-full object-cover" />
                    {isSelected && (
                      <span className="absolute inset-0 flex items-end bg-red-500/25">
                        <span className="truncate bg-white px-1.5 text-xs font-medium leading-5 text-gray-900">Not {activeName}</span>
                      </span>
                    )}
                    {confidence && <span className="type-figure absolute right-0 top-0 bg-gray-950/65 px-1 text-white">{confidence}</span>}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <div className="min-w-0 border-t border-rule bg-white px-4 pb-4 pt-3 lg:col-start-2 lg:border-l max-lg:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {/* While all of them are on screen the label and the button say this number already. */}
        <p className={cn('text-sm text-gray-900', !isByItself && remaining === tiles.length && remaining > 0 && 'sr-only')} aria-live="polite">
          {isByItself ? plural(tiles.length, 'crop') + ' to judge again' : `${remaining.toLocaleString()} left`}
          {tiles.length > 0 && !isByItself && remaining > tiles.length && <span className="text-gray-600">, {tiles.length.toLocaleString()} shown</span>}
        </p>
        {mayOnlyLook ? (
          <div className="mt-1.5">
            <LookOnlyNote />
          </div>
        ) : (
          tiles.length > 0 && (
            <div className="grid gap-2 not-first:mt-1 max-lg:grid-cols-2">
              <p className="text-sm text-gray-600 max-lg:col-span-2">{selected.size === 0 ? `Click the crops that are not ${activeName}.` : `${selected.size.toLocaleString()} marked as not ${activeName}`}</p>
              {selected.size > 0 && (
                <>
                  <select value={reassignTo} onChange={(event) => setReassignTo(event.target.value)} aria-label="What the marked crops are instead" className="field h-9 !py-0 text-sm">
                    <option value="">They are something else</option>
                    {classes
                      .filter(({ label_id }) => label_id && label_id !== activeClass)
                      .map(({ label_id, label_name }) => (
                        <option key={label_id} value={label_id!}>
                          {label_name}
                        </option>
                      ))}
                  </select>
                  <Button variant="outline" onClick={() => void submit('reject-selected')} disabled={isBusy || isLoading}>
                    <VerdictDot verdict="bad" />
                    Reject {plural(selected.size, 'crop')}
                  </Button>
                </>
              )}
              <Button className="max-lg:col-span-2" onClick={() => void submit('confirm-rest')} disabled={rest === 0 || isLoading} isLoading={isBusy}>
                {isByItself && tiles.length === 1 ? 'It is right' : selected.size === 0 ? `All ${rest.toLocaleString()} are right` : `The other ${rest.toLocaleString()} are right`}
              </Button>
            </div>
          )
        )}
      </div>
    </div>
  )
}
