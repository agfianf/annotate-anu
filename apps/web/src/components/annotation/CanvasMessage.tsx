import type { ReactNode } from 'react'
import { AlertTriangle, Image as ImageIcon, Loader2 } from '@/components/ui/icons'

const ICONS = {
  loading: <Loader2 className="w-6 h-6 animate-spin text-brand-600" />,
  error: <AlertTriangle className="w-10 h-10 text-red-500" />,
  empty: <ImageIcon className="w-14 h-14 text-gray-400" />,
}

/** In place of the canvas while there is no image to show. */
export function CanvasMessage({ kind, title, children }: { kind: keyof typeof ICONS; title: string; children?: ReactNode }) {
  return (
    <div role={kind === 'error' ? 'alert' : 'status'} className="h-full flex flex-col items-center justify-center gap-3 p-8 text-center text-gray-700">
      {ICONS[kind]}
      <p className={kind === 'loading' ? '' : 'text-lg font-medium text-gray-900'}>{title}</p>
      {children}
    </div>
  )
}

/** On top of the canvas, about the image that is shown. */
export function CanvasNotice({ children, action }: { children: ReactNode; action?: { name: string; onClick: () => void } }) {
  return (
    <div role="alert" className="absolute z-10 top-4 left-1/2 -translate-x-1/2 bg-white border border-red-300 rounded-lg shadow-lg px-4 py-3 flex items-center gap-4 text-sm text-gray-900">
      <span>{children}</span>
      {action && <button onClick={action.onClick} className="shrink-0 px-3 py-1 rounded bg-primary hover:bg-primary-hover text-primary-foreground">{action.name}</button>}
    </div>
  )
}
