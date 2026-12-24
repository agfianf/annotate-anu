import { useRef, useState } from 'react'
import { withoutSent } from './config-logic'

/** What was changed in a form and is not stored yet. The form stays open to typing while it saves, and nothing is sent twice. */
export function useEdits<Edits extends object>() {
  const [edits, setEdits] = useState<Edits>({} as Edits)
  const [isSaving, setIsSaving] = useState(false)
  const running = useRef<Promise<boolean> | null>(null)

  /** Resolves to whether it worked. With `isAnother` the form is empty at once for the next one, and `onFailed` has to put back what was sent. */
  const send = (store: () => Promise<void>, onFailed: (error: unknown, sent: Edits) => void, isAnother = false): Promise<boolean> => {
    if (running.current) return running.current
    const sent = edits
    const go = async () => {
      try {
        await store()
        if (!isAnother) setEdits((now) => withoutSent(now, sent))
        return true
      } catch (error) {
        onFailed(error, sent)
        return false
      } finally {
        running.current = null
        setIsSaving(false)
      }
    }
    setIsSaving(true)
    if (isAnother) setEdits({} as Edits)
    return (running.current = go())
  }

  return { edits, setEdits, isSaving, running, send }
}
