import { Check, Cloud, CloudOff, Loader2 } from '@/components/ui/icons'
import type { AutoSaveConfig, SaveState } from '@/hooks/useAutoSave'
import type { LoadStatus } from '@/lib/annotation-loader'

const INTERVALS = [[3000, '3s'], [5000, '5s'], [10000, '10s'], [30000, '30s'], [60000, '1m']] as const

interface SaveStatusProps {
  saveState: SaveState
  /** Whether the annotations on screen are the stored ones. Without them nothing can be said about being up to date. */
  annotationStatus: LoadStatus
  isOnline: boolean
  config: AutoSaveConfig
  onConfigChange: (config: AutoSaveConfig) => void
  onSaveNow: () => void
}

function StatusText({ saveState, annotationStatus }: Pick<SaveStatusProps, 'saveState' | 'annotationStatus'>) {
  const { phase, pending, error, lastSavedAt } = saveState
  if (phase === 'saving') return <span className="flex items-center gap-1.5 text-blue-700"><Loader2 className="w-3.5 h-3.5 animate-spin" />Saving...</span>
  if (phase === 'error') return <span className="text-red-700 font-medium" title={error ?? undefined}>Save failed</span>
  if (pending > 0) return <span className="text-gray-700">{pending} pending</span>
  if (annotationStatus === 'loading') return <span className="text-gray-600">Loading...</span>
  if (annotationStatus === 'error') return <span className="text-red-700">Not loaded</span>
  if (lastSavedAt !== null) return <span className="flex items-center gap-1.5 text-success-700" title={`Last saved at ${new Date(lastSavedAt).toLocaleTimeString()}`}><Check className="w-3.5 h-3.5" />Saved</span>
  return <span className="text-gray-600">Up to date</span>
}

export function SaveStatus({ saveState, annotationStatus, isOnline, config, onConfigChange, onSaveNow }: SaveStatusProps) {
  const hasFailed = saveState.pending > 0 && (saveState.phase === 'error' || saveState.error !== null)
  return (
    <div className="shrink-0 flex items-center gap-3 px-3 py-1.5 glass rounded-lg border border-gray-200 text-xs">
      {isOnline
        ? <span title="Connected"><Cloud className="w-4 h-4 text-success-600" aria-label="Connected" /></span>
        : <span title="No connection. Changes are kept and saved once it is back."><CloudOff className="w-4 h-4 text-amber-600" aria-label="No connection" /></span>}
      {/* As wide as its longest text, so that the header does not move with every save */}
      <span role="status" className="w-[84px] shrink-0 whitespace-nowrap"><StatusText saveState={saveState} annotationStatus={annotationStatus} /></span>
      <select
        value={config.intervalMs}
        onChange={event => onConfigChange({ ...config, intervalMs: +event.target.value })}
        className="bg-white border border-gray-200 rounded px-1.5 py-0.5 text-gray-700 focus:outline-none focus:border-brand-500 focus-visible:ring-1 focus-visible:ring-brand-500"
        title="Auto-save interval"
        aria-label="Auto-save interval"
      >
        {INTERVALS.map(([ms, name]) => <option key={ms} value={ms}>{name}</option>)}
      </select>
      {/* Otherwise it is saved by itself */}
      {hasFailed && (
        <button onClick={onSaveNow} disabled={saveState.phase === 'saving'} className="px-2 py-0.5 bg-primary hover:bg-primary-hover disabled:bg-gray-400 text-primary-foreground rounded transition-colors">
          Sync now
        </button>
      )}
    </div>
  )
}
