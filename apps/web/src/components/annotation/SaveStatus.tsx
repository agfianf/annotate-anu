import { useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '@/components/ui/button'
import { Cloud, CloudAlert, CloudCheck, CloudOff, Loader2 } from '@/components/ui/icons'
import type { AutoSaveConfig, SaveState } from '@/hooks/useAutoSave'
import { usePopover } from '@/hooks/usePopover'
import type { LoadStatus } from '@/lib/annotation-loader'
import { plural } from '@/lib/plural'
import { cn } from '@/lib/utils'

const INTERVALS = [[3000, '3 seconds'], [5000, '5 seconds'], [10000, '10 seconds'], [30000, '30 seconds'], [60000, '1 minute']] as const

interface SaveStatusProps {
  saveState: SaveState
  /** Whether the annotations on screen are the stored ones. Without them nothing can be said about being up to date. */
  annotationStatus: LoadStatus
  isOnline: boolean
  config: AutoSaveConfig
  onConfigChange: (config: AutoSaveConfig) => void
  onSaveNow: () => void
}

interface Shown {
  icon: ReactNode
  text: string
  /** Something is wrong, so the word stands beside the icon. */
  tone?: 'red' | 'amber'
  /** Changes wait to be stored, which is a dot on the cloud. */
  isWaiting?: boolean
}

function shown({ saveState: { phase, pending, lastSavedAt }, annotationStatus, isOnline }: Pick<SaveStatusProps, 'saveState' | 'annotationStatus' | 'isOnline'>): Shown {
  if (phase === 'error') return { icon: <CloudAlert />, text: 'Save failed', tone: 'red' }
  if (!isOnline) return { icon: <CloudOff />, text: pending > 0 ? `Offline, ${pending} pending` : 'Offline', tone: 'amber' }
  if (phase === 'saving') return { icon: <Loader2 className="animate-spin" />, text: 'Saving...' }
  if (pending > 0) return { icon: <Cloud />, text: `${pending} pending`, isWaiting: true }
  if (annotationStatus === 'loading') return { icon: <Cloud className="opacity-60" />, text: 'Loading...' }
  if (annotationStatus === 'error') return { icon: <CloudAlert />, text: 'Not loaded', tone: 'red' }
  return { icon: <CloudCheck />, text: lastSavedAt !== null ? 'Saved' : 'Up to date' }
}

/** A cloud that says whether everything is stored. A word comes only with trouble, so that the header does not move with every save. The rest is behind the cloud. */
export function SaveStatus(props: SaveStatusProps) {
  const { saveState, onSaveNow } = props
  const button = useRef<HTMLButtonElement>(null)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const { icon, text, tone, isWaiting } = shown(props)
  const hasFailed = saveState.pending > 0 && (saveState.phase === 'error' || saveState.error !== null)
  return (
    <div className="flex shrink-0 items-center gap-1">
      <button
        ref={button} type="button" title={`${text}. Click for more about saving`} aria-haspopup="dialog" aria-expanded={anchor !== null} onClick={() => setAnchor(anchor ? null : button.current)}
        className={cn(
          'relative flex h-9 min-w-9 items-center justify-center gap-1.5 rounded-xs px-2 text-sm font-medium transition-colors hover:bg-band [&_svg]:size-[18px] [&_svg]:shrink-0',
          tone === 'red' ? 'text-red-700' : tone === 'amber' ? 'text-amber-800' : 'text-gray-600 hover:text-gray-900'
        )}
      >
        {icon}
        {isWaiting && <span aria-hidden="true" className="absolute right-1.5 top-1.5 size-2 rounded-full bg-amber-500" />}
        <span role="status" className={cn('whitespace-nowrap', tone ? 'max-md:sr-only' : 'sr-only')}>{text}</span>
      </button>
      {/* Otherwise it is saved by itself. Without room for the button, the cloud has it */}
      {hasFailed && <Button size="sm" variant="outline" className="max-lg:hidden" onClick={onSaveNow} disabled={saveState.phase === 'saving'}>Sync now</Button>}
      {anchor && <SaveDetails {...props} anchor={anchor} onClose={() => setAnchor(null)} />}
    </div>
  )
}

function SaveDetails({ saveState: { phase, pending, error, lastSavedAt }, isOnline, config, onConfigChange, onSaveNow, anchor, onClose }: SaveStatusProps & { anchor: HTMLElement; onClose: () => void }) {
  const element = usePopover(onClose, anchor)
  const [position] = useState(() => {
    const { bottom, right } = anchor.getBoundingClientRect()
    return { top: bottom + 4, right: Math.max(8, innerWidth - right) }
  })
  return createPortal(
    <div ref={element} role="dialog" aria-label="Saving" style={position} className="fixed z-[9999] w-72 max-w-[calc(100vw-1rem)] rounded-xs border border-rule bg-white text-sm text-gray-700 shadow-xl">
      <div className="space-y-1 border-b border-rule px-4 py-3">
        <p className="font-medium text-gray-900">{pending > 0 ? `${plural(pending, 'change')} not stored yet` : 'Everything is stored'}</p>
        {error && <p className="text-xs text-red-700">{error}</p>}
        {!isOnline && <p className="text-xs">There is no connection. Changes are kept and stored once it is back.</p>}
        {lastSavedAt !== null && <p className="text-xs text-gray-600">Last stored at <span className="type-figure">{new Date(lastSavedAt).toLocaleTimeString()}</span></p>}
      </div>
      <div className="space-y-3 px-4 py-3">
        <label className="flex items-center justify-between gap-3">
          Save after
          <select data-start value={config.intervalMs} onChange={event => onConfigChange({ ...config, intervalMs: +event.target.value })} aria-label="Auto-save interval" className="field w-36">
            {INTERVALS.map(([ms, name]) => <option key={ms} value={ms}>{name}</option>)}
          </select>
        </label>
        <Button size="sm" variant="outline" className="w-full" disabled={pending === 0 || phase === 'saving'} onClick={onSaveNow}>Save now</Button>
      </div>
    </div>,
    document.body,
  )
}
