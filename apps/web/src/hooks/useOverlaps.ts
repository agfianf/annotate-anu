import { useCallback, useEffect, useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import type { AnnotationChange } from '../lib/annotation-store'
import type { Overlap, OverlapKind, OverlapOperation, Resolution } from '../lib/overlaps'
import { plural } from '../lib/plural'
import type { Annotation } from '../types/annotations'

const NONE: Overlap[] = []
export const OVERLAP_KINDS: OverlapKind[] = ['overlap', 'inside', 'touch']
/** With more pairs than this, what an operation on all of them does is not shown before it is done. */
const MOST_PREVIEWED = 200

interface OverlapsOptions {
  imageId: string | null
  /** Those of the image that are in sight. */
  annotations: readonly Annotation[]
  selectedIds: readonly string[]
  edit: (changes: AnnotationChange[]) => void
  zoomTo: (ids: readonly string[]) => void
}

/** Finds the shapes of the image that overlap or touch, and goes through them one pair at a time or changes all of them at once. */
export function useOverlaps({ imageId, annotations, selectedIds, edit, zoomTo }: OverlapsOptions) {
  const [isOn, setIsOn] = useState(false)
  const [library, setLibrary] = useState<typeof import('../lib/overlaps') | null>(null)
  const [chosenKind, setKind] = useState<OverlapKind | null>(null)
  const [sameLabel, setSameLabel] = useState(false)
  const [wantsAll, setIsForAll] = useState(false)
  const [previewed, setPreviewed] = useState<OverlapOperation | null>(null)
  /** With its place in the list, where the next one is once it is gone, and with what was selected then. */
  const [current, setCurrent] = useState<{ id: string; position: number; selected: readonly string[] } | null>(null)

  const toggle = useCallback(() => {
    setIsOn(isOn => !isOn)
    setIsForAll(false)
    setKind(null)
    setCurrent(null)
    setPreviewed(null)
  }, [])
  // Each image starts with the kind that it has
  const [shownImage, setShownImage] = useState(imageId)
  if (shownImage !== imageId) {
    setIsForAll(false)
    setShownImage(imageId)
    setKind(null)
    setCurrent(null)
    setPreviewed(null)
  }

  useEffect(() => {
    if (!isOn || library) return
    let isLeft = false
    import('../lib/overlaps').then(module => { if (!isLeft) setLibrary(module) }, () => {
      toast.error('The overlaps could not be looked for. Try again.')
      setIsOn(false)
    })
    return () => { isLeft = true }
  }, [isOn, library])

  const all = useMemo(() => isOn && library ? library.findOverlaps(annotations) : NONE, [isOn, library, annotations])
  const found = useMemo(() => sameLabel ? all.filter(({ smaller, larger }) => smaller.labelId === larger.labelId) : all, [all, sameLabel])
  const counts = useMemo(() => Object.fromEntries(OVERLAP_KINDS.map(kind => [kind, found.filter(pair => pair.kind === kind).length])) as Record<OverlapKind, number>, [found])
  const kind = chosenKind ?? OVERLAP_KINDS.find(kind => counts[kind] > 0) ?? 'overlap'
  const pairs = useMemo(() => found.filter(pair => pair.kind === kind), [found, kind])
  // With a single pair there is nothing to choose, and its shapes have their letters
  const isForAll = wantsAll && pairs.length > 1

  const position = useMemo(() => {
    if (pairs.length === 0) return -1
    // A shape that somebody clicks brings its pair along
    const at = pairs.findIndex(({ id }) => id === current?.id)
    const isAbout = ({ smaller, larger }: Overlap) => selectedIds.includes(smaller.id) || selectedIds.includes(larger.id)
    if (selectedIds.length === 1 && selectedIds !== current?.selected && !(at >= 0 && isAbout(pairs[at]))) {
      const selected = pairs.findIndex(isAbout)
      if (selected >= 0) return selected
    }
    return at >= 0 ? at : Math.min(current?.position ?? 0, pairs.length - 1)
  }, [pairs, current, selectedIds])
  const pair = pairs[position] as Overlap | undefined

  const isPossible = (operation: OverlapOperation) => operation === 'merge' || kind !== 'touch'
  const meant = useMemo(() => isForAll ? pairs : pair ? [pair] : NONE, [isForAll, pairs, pair])
  const outlines = useMemo(
    () => previewed && library && meant.length > 0 && meant.length <= MOST_PREVIEWED ? library.resolveOverlaps(meant, previewed).outlines : null,
    [previewed, library, meant],
  )

  const step = (by: number) => {
    if (pairs.length === 0) return
    const next = (position + by + pairs.length) % pairs.length
    setKind(kind)
    setCurrent({ id: pairs[next].id, position: next, selected: selectedIds })
    zoomTo([pairs[next].smaller.id, pairs[next].larger.id])
  }

  const apply = (operation: OverlapOperation) => {
    if (!library || meant.length === 0 || !isPossible(operation)) return
    const result = library.resolveOverlaps(meant, operation)
    edit(result.changes)
    // Stays with this kind until all are done, and goes on with the pair that takes the place of this one
    setKind(kind)
    setCurrent({ id: '', position: isForAll ? 0 : position, selected: selectedIds })
    setPreviewed(null)
    // The next press is about one pair again, unless somebody says otherwise
    setIsForAll(false)
    const words = wordsFor(result, isForAll ? meant.length : 0)
    if (words) toast.success(words)
  }

  return {
    isOn, toggle, isReady: library !== null, kind, setKind: (kind: OverlapKind) => { setKind(kind); setCurrent(null); setIsForAll(false) }, counts, sameLabel, setSameLabel, isForAll, setIsForAll,
    pairs, pair, position, step, isPossible, apply, preview: setPreviewed,
    /** For the canvas. */
    shown: useMemo(() => isOn ? { pairs, pair, outlines, isForAll } : undefined, [isOn, pairs, pair, outlines, isForAll]),
  }
}

/** What is not plain to see, or happened in many places at once. */
function wordsFor({ pieces, emptied }: Resolution, pairs: number): string {
  return [
    pairs > 1 && `${plural(pairs, 'pair')} done.`,
    emptied > 0 && `${plural(emptied, 'shape')} had nothing left and ${emptied === 1 ? 'is' : 'are'} gone.`,
    pieces > 0 && `${plural(pieces, 'new shape')}, because something fell into pieces.`,
  ].filter(Boolean).join(' ')
}

export type Overlaps = ReturnType<typeof useOverlaps>
export type ShownOverlaps = NonNullable<Overlaps['shown']>
