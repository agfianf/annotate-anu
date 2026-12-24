import { useState } from 'react'
import { useBlocker } from '@tanstack/react-router'
import toast from 'react-hot-toast'
import { SAVE_NOTICE } from './useAutoSave'

/** How long going back in the browser waits for the last edits to be stored before it asks. */
const PATIENCE_MS = 3000

interface LeaveGuardOptions {
  pendingEdits: () => number
  saveNow: () => Promise<void>
  discardUnsaved: () => void
  goBack: () => void
}

const inTime = (work: Promise<void>) => new Promise<void>((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('Saving takes too long')), PATIENCE_MS)
  work.then(resolve, reject).finally(() => clearTimeout(timer))
})

/** Leaving a job. The user is asked before edits that are not stored yet are left behind: with the page's own arrow at once, with the browser's Back button or a link when they cannot be stored. */
export function useLeaveGuard({ pendingEdits, saveNow, discardUnsaved, goBack }: LeaveGuardOptions) {
  const [isAsking, setIsAsking] = useState(false)
  // The sign-in page that follows an ended session is a redirect, which the router does not block
  const blocker = useBlocker({
    shouldBlockFn: async ({ current, next }) => {
      if (current.pathname === next.pathname || pendingEdits() === 0) return false
      return inTime(saveNow()).then(() => false, () => true)
    },
    withResolver: true,
    // Closing the tab is asked about for every job with unsaved edits, see useAutoSave
    enableBeforeUnload: false,
  })
  const isBlocked = blocker.status === 'blocked'

  const go = () => {
    setIsAsking(false)
    // The failures before this are over
    toast.dismiss(SAVE_NOTICE)
    if (isBlocked) blocker.proceed()
    else goBack()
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
