import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { CheckCircle2 } from '@/components/ui/icons'
import { EmptyState, ErrorState } from '@/components/ui/PageState'
import toast from 'react-hot-toast'
import { getApiErrorMessage } from '@/lib/api-error'
import { plural } from '@/lib/format'
import { qcClient, type QCStats, type ROIClass, type ROITile } from '@/lib/qc-client'
import { LookOnlyNote } from './LookOnly'

interface ROITileGridProps {
  sessionId: string
  mayOnlyLook?: boolean
  onStats?: (stats: QCStats) => void
  /** Filled with what takes a verdict back and shows that crop by itself. */
  judgeAgainRef?: React.RefObject<((itemKey: string) => Promise<void>) | null>
}

const API_BASE = import.meta.env.VITE_CORE_API_URL !== undefined
  ? import.meta.env.VITE_CORE_API_URL
  : 'http://localhost:18711'

/** The most the API gives at once. */
const MOST_AT_ONCE = 500

/**
 * Odd-one-out review: tiles of one predicted class, click the ones that do not
 * belong, then confirm the rest or reassign the wrong ones to a real class.
 */
export function ROITileGrid({ sessionId, mayOnlyLook = false, onStats, judgeAgainRef }: ROITileGridProps) {
  const [classes, setClasses] = useState<ROIClass[]>([])
  const [activeClass, setActiveClass] = useState<string | null>(null)
  const [tiles, setTiles] = useState<ROITile[]>([])
  const [remaining, setRemaining] = useState(0)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [reassignTo, setReassignTo] = useState<string>('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [loadError, setLoadError] = useState<unknown>(null)

  // Crop URLs carry a short-lived signed token minted when the list was fetched. The grid
  // lazy-loads, so a tile scrolled into view long after that will 403 on an expired token
  // and render broken with no way back. Refetching the list re-mints every token. Guarded
  // to once per list so a crop that is genuinely missing cannot spin.
  const staleTokenRetryRef = useRef(false)

  // Another session starts from the loading state, like the first one.
  const [shownSession, setShownSession] = useState(sessionId)
  if (shownSession !== sessionId) {
    setShownSession(sessionId)
    setLoading(true)
    setLoadError(null)
    setTiles([])
    setSelected(new Set())
  }

  /** The crop to judge again. It is shown alone, because the buttons judge every crop in the grid. */
  const wanted = useRef<ROITile | null>(null)
  const [isAlone, setIsAlone] = useState(false)

  const lastLoad = useRef(0)
  /** The class on screen, for what goes on after a request: another one may have been chosen meanwhile. */
  const shownClass = useRef(activeClass)
  useEffect(() => { shownClass.current = activeClass })

  /** The buttons judge every crop in the grid, so none may stay that are not shown or are of another class. */
  const clearTiles = () => {
    setTiles([])
    setSelected(new Set())
  }

  // Whoever asks for a load sets the loading state first; the effect below runs when it already is.
  const load = useCallback(
    (labelId: string | null) => {
      const thisLoad = ++lastLoad.current
      return qcClient.getROITiles(sessionId, labelId, 120).then(
        (result) => {
          if (thisLoad !== lastLoad.current) return
          staleTokenRetryRef.current = false
          // The first answer names the class to show, which is then loaded in turn.
          const isSwitching = labelId === null && result.classes.length > 0 && result.classes[0].label_id !== null
          if (isSwitching) setActiveClass(result.classes[0].label_id)
          setTiles(isSwitching ? [] : wanted.current ? [wanted.current] : result.tiles)
          setIsAlone(wanted.current !== null)
          setRemaining(result.remaining)
          setClasses(result.classes)
          setSelected(new Set())
          if (!isSwitching) setLoading(false)
        },
        (error: unknown) => {
          if (thisLoad !== lastLoad.current) return
          clearTiles()
          setLoadError(error)
          setLoading(false)
        }
      )
    },
    [sessionId]
  )

  useEffect(() => { void load(activeClass) }, [activeClass, load])

  const reload = useCallback(() => {
    setLoading(true)
    setLoadError(null)
    return load(shownClass.current)
  }, [load])
  const chooseClass = (labelId: string | null) => {
    if (wanted.current && labelId === activeClass) {
      wanted.current = null
      return void reload()
    }
    wanted.current = null
    if (labelId !== activeClass) {
      clearTiles()
      setLoading(true)
      setLoadError(null)
    }
    setActiveClass(labelId)
  }

  const judgeAgain = useCallback(
    async (itemKey: string) => {
      try {
        onStats?.((await qcClient.undo(sessionId, itemKey)).stats)
        const { tiles: open } = await qcClient.getROITiles(sessionId, null, MOST_AT_ONCE)
        const tile = open.find((candidate) => candidate.item_key === itemKey)
        if (!tile) toast('Your verdict was taken back. The crop is among those left to review.')
        wanted.current = tile ?? null
        setLoading(true)
        setLoadError(null)
        if (tile && tile.label_id !== shownClass.current) {
          clearTiles()
          setActiveClass(tile.label_id)
        } else await load(shownClass.current)
      } catch (error) {
        toast.error(getApiErrorMessage(error, 'The verdict could not be taken back'))
      }
    },
    [sessionId, load, onStats]
  )
  useEffect(() => {
    if (judgeAgainRef) judgeAgainRef.current = judgeAgain
  }, [judgeAgainRef, judgeAgain])

  const handleTileError = useCallback(() => {
    if (staleTokenRetryRef.current) return
    staleTokenRetryRef.current = true
    void reload()
  }, [reload])

  const activeClassName = useMemo(
    () => classes.find((c) => c.label_id === activeClass)?.label_name ?? 'all',
    [classes, activeClass]
  )

  const toggle = (key: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const submit = async (mode: 'confirm-rest' | 'reject-selected') => {
    if (busy || tiles.length === 0) return
    setBusy(true)
    try {
      const items =
        mode === 'reject-selected'
          ? Array.from(selected).map((key) => ({
              item_key: key,
              verdict: 'bad' as const,
              corrected_label_id: reassignTo || null,
            }))
          : tiles
              .filter((t) => !selected.has(t.item_key))
              .map((t) => ({ item_key: t.item_key, verdict: 'good' as const }))

      if (items.length === 0) {
        toast.error(mode === 'reject-selected' ? 'Mark the wrong crops first' : 'Every crop is marked as wrong')
        return
      }

      const result = await qcClient.recordBulk(sessionId, items)
      wanted.current = null
      onStats?.(result.stats)
      toast.success(`Saved ${plural(result.recorded, 'verdict')}`)
      await reload()
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'The verdicts were not saved. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex-shrink-0 flex flex-wrap items-center gap-2 px-3 py-2 border-b border-gray-200 bg-white">
        {classes.map((c) => (
          <button
            key={c.label_id ?? 'none'}
            type="button"
            onClick={() => chooseClass(c.label_id)}
            aria-pressed={activeClass === c.label_id}
            className={`px-3 py-1.5 rounded-lg text-sm border transition-colors ${
              activeClass === c.label_id
                ? 'bg-emerald-600 text-white border-emerald-600'
                : 'bg-white text-gray-800 border-gray-300 hover:bg-gray-100'
            }`}
          >
            <span
              className="inline-block w-2.5 h-2.5 rounded-sm mr-1.5 align-middle"
              style={{ backgroundColor: c.label_color || '#9ca3af' }}
            />
            {c.label_name ?? 'unlabelled'}
            <span className="ml-1.5 tabular-nums opacity-80">{c.count}</span>
          </button>
        ))}
        <span className="ml-auto text-sm tabular-nums text-gray-600">{remaining.toLocaleString()} left</span>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-3 bg-gray-50">
        {loadError ? (
          <ErrorState title="Could not load the crops" error={loadError} onRetry={() => void reload()} />
        ) : loading && tiles.length === 0 ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-2" role="status" aria-label="Loading the crops">
            {Array.from({ length: 24 }, (_, index) => (
              <div key={index} className="skeleton aspect-square" />
            ))}
          </div>
        ) : tiles.length === 0 ? (
          <EmptyState icon={CheckCircle2} title={`Nothing left to review in ${activeClassName}`} />
        ) : (
          <div className={`grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-2 transition-opacity ${loading ? 'opacity-50' : ''}`}>
            {tiles.map((tile) => {
              const isSelected = selected.has(tile.item_key)
              return (
                <button
                  key={tile.item_key}
                  type="button"
                  onClick={() => toggle(tile.item_key)}
                  disabled={mayOnlyLook}
                  aria-pressed={mayOnlyLook ? undefined : isSelected}
                  aria-label={mayOnlyLook ? tile.filename : `${tile.filename}, not ${activeClassName}`}
                  className={`relative aspect-square rounded-lg overflow-hidden border-2 transition-[border-color,transform] duration-150 ${
                    isSelected ? 'border-red-500 ring-2 ring-red-300 scale-95' : 'border-transparent enabled:hover:border-emerald-400'
                  }`}
                  title={`${tile.filename}${tile.confidence ? `, ${(tile.confidence * 100).toFixed(0)}%` : ''}`}
                >
                  <img
                    src={`${API_BASE}${tile.crop_url}`}
                    alt={tile.filename}
                    loading="lazy"
                    onError={handleTileError}
                    className="w-full h-full object-cover bg-gray-900"
                  />
                  {isSelected && (
                    <div className="absolute inset-0 bg-red-500/30 flex items-center justify-center">
                      <span className="text-white text-xs font-semibold px-1.5 py-0.5 bg-red-600 rounded">
                        not {activeClassName}
                      </span>
                    </div>
                  )}
                  {tile.confidence != null && (
                    <span className="absolute bottom-0 right-0 text-[0.6875rem] text-white bg-black/70 px-1 rounded-tl">
                      {(tile.confidence * 100).toFixed(0)}%
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {mayOnlyLook ? (
        <LookOnlyNote />
      ) : (
        <div className="flex-shrink-0 border-t border-gray-200 bg-white px-3 py-3 flex flex-wrap items-center gap-3">
          <span className="text-sm text-gray-700">
            <span className="font-semibold">{selected.size}</span> marked as not {activeClassName}
          </span>

          <select
            value={reassignTo}
            onChange={(e) => setReassignTo(e.target.value)}
            aria-label="What the marked crops are instead"
            className="field !w-auto !py-1.5 text-sm"
          >
            <option value="">They are something else</option>
            {classes
              .filter((c) => c.label_id && c.label_id !== activeClass)
              .map((c) => (
                <option key={c.label_id} value={c.label_id as string}>
                  {c.label_name}
                </option>
              ))}
          </select>

          <Button variant="destructive" onClick={() => void submit('reject-selected')} disabled={busy || selected.size === 0}>
            Reject {plural(selected.size, 'crop')}
          </Button>

          <Button
            className="ml-auto"
            onClick={() => void submit('confirm-rest')}
            disabled={tiles.length === selected.size}
            isLoading={busy}
          >
            {isAlone ? 'It is right' : `The other ${tiles.length - selected.size} are right`}
          </Button>
        </div>
      )}
    </div>
  )
}
