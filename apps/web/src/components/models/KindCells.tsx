/** The first two cells of a model or a YOLO file: its name beside the drawing of its kind, and that kind in words. */

import type { ReactNode } from 'react'
import { Cpu } from '@/components/ui/icons'
import { KIND_NAMES, type ModelKind } from '@/lib/vision-models'
import { middleCell } from './columns'
import { MODEL_ICONS } from './model-icons'

export function NameCell({ kind, name, children }: { kind?: ModelKind; name: string; children?: ReactNode }) {
  const Icon = kind ? MODEL_ICONS[kind] : Cpu
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Icon className="size-6 shrink-0 text-gray-700" />
      <div className="min-w-0">
        <h3 className="type-name text-gray-900 [overflow-wrap:anywhere]">{name}</h3>
        {children}
      </div>
    </div>
  )
}

export const KindCell = ({ kind, children }: { kind?: ModelKind; children?: ReactNode }) => (
  <div className={middleCell}>
    <p className="text-sm text-gray-900">{kind ? KIND_NAMES[kind] : 'Kind not known'}</p>
    {children && <p className="text-xs text-gray-600 [overflow-wrap:anywhere]">{children}</p>}
  </div>
)
