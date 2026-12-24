import { useMemo } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { describeError } from '@/lib/api-error'
import { useFileSelectionStore } from '../stores/fileSelectionStore'
import { choose, dragOver, isChosen, unchoose, unknownFolders, type Choice, type Selection } from '../utils/selection'
import { directoryQuery } from './useFileTree'

/** Changes what is chosen in the file share. */
export function useSelectionActions() {
  const queryClient = useQueryClient()
  return useMemo(() => {
    const listingOf = (folder: string) => queryClient.getQueryData(directoryQuery(folder).queryKey)?.items
    const { getState } = useFileSelectionStore

    /** Reads the folders that have to be known to take these out, then goes on. Does nothing when all of them are known. */
    const whenKnown = (selection: Selection, items: readonly Choice[], goOn: () => void) => {
      const folders = unknownFolders(selection, items, listingOf)
      if (folders.length === 0) return
      Promise.all(folders.map((folder) => queryClient.fetchQuery(directoryQuery(folder)))).then(goOn, (error: unknown) =>
        // One message, however many images a drag went over.
        toast.error(`Still selected, because the folder could not be read. ${describeError(error)}`, { id: 'still-selected' })
      )
    }

    const chooseItems = (items: readonly Choice[]) => getState().setSelection(choose(getState().selection, items))
    const unchooseItems = (items: readonly Choice[]) => {
      const takeOut = () => getState().setSelection(unchoose(getState().selection, items, listingOf))
      whenKnown(getState().selection, items, takeOut)
      takeOut()
    }
    return {
      choose: chooseItems,
      unchoose: unchooseItems,
      toggle: (item: Choice) => (isChosen(getState().selection, item.path) ? unchooseItems([item]) : chooseItems([item])),
      dragOver: (before: Selection, items: readonly Choice[], from: number, to: number, isChoosing: boolean) => {
        const selected = () => dragOver(before, items, from, to, isChoosing, listingOf)
        const now = selected()
        getState().setSelection(now)
        if (isChoosing) return
        whenKnown(before, items.slice(Math.min(from, to), Math.max(from, to) + 1), () => {
          // The drag went on, was given up, or something else was chosen since.
          if (getState().selection === now) getState().setSelection(selected())
        })
      },
    }
  }, [queryClient])
}
