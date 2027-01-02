import { useState } from 'react'
import { useBlocker } from '@tanstack/react-router'
import toast from 'react-hot-toast'
import { PROJECT_TABS } from '../lib/project-tabs'
import { SAVE_NOTICE } from './useAutoSave'

/** How long going back in the browser waits for the last edits to be stored before it asks. */
const PATIENCE_MS = 3000

interface LeaveGuardOptions {
  pendingEdits: () => number
  saveNow: () => Promise<void>
  discardUnsaved: () => void
  goBack?: () => void
  /** The edits are only stored when the user says so. Then it asks without trying to store them first, and also before another section of the same page or an address in the browser tab. */
  isDraft?: boolean
}

/** A section of a page is part of its address. Without one, the first is open. */
const sectionOf = (search: unknown) => (search as { tab?: string }).tab ?? PROJECT_TABS[0].id

const inTime = (work: Promise<void>) => new Promise<void>((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('Saving takes too long')), PATIENCE_MS)
  work.then(resolve, reject).finally(() => clearTimeout(timer))
})

/** Leaving a job. The user is asked before edits that are not stored yet are left behind: with the page's own arrow at once, with the browser's Back button or a link when they cannot be stored. */
export function useLeaveGuard({ pendingEdits, saveNow, discardUnsaved, goBack, isDraft = false }: LeaveGuardOptions) {
  const [isAsking, setIsAsking] = useState(false)
  // The sign-in page that follows an ended session is a redirect, which the router does not block
  const blocker = useBlocker({
    shouldBlockFn: async ({ current, next }) => {
      const isSamePlace = current.pathname === next.pathname && (!isDraft || sectionOf(current.search) === sectionOf(next.search))
      if (isSamePlace || pendingEdits() === 0) return false
      if (isDraft) return true
      return inTime(saveNow()).then(() => false, () => true)
    },
    withResolver: true,
    // Closing the tab is asked about for every job with unsaved edits, see useAutoSave
    enableBeforeUnload: () => isDraft && pendingEdits() > 0,
  })
  const isBlocked = blocker.status === 'blocked'

  const go = () => {
    setIsAsking(false)
    // The failures before this are over
    toast.dismiss(SAVE_NOTICE)
    if (isBlocked) blocker.proceed()
    else goBack?.()
  }
  return {
    isAsking: isAsking || isBlocked,
    leave: () => { if (pendingEdits() > 0) setIsAsking(true); else go() },
    stay: () => {
      setIsAsking(false)
      if (isBlocked) blocker.reset()
    },
    saveAndLeave: async () => {
      try {
        await saveNow()
      } catch {
        toast.error('The changes could not be saved. Try again, or leave without them.', { id: SAVE_NOTICE })
        return
      }
      go()
    },
    discardAndLeave: () => {
      discardUnsaved()
      go()
    },
  }
}
