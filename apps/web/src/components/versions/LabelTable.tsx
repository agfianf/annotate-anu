import { SoftTag } from '@/components/ui/SoftTag'
import { DEFAULT_TAG_COLOR } from '@/lib/colors'
import { signed } from '@/lib/dataset-versions'
import { cn } from '@/lib/utils'

interface LabelTableProps {
  rows: { id: string; name: string; color: string | null; before: number; after: number }[]
  title: string
  /** Without one before there is no difference to show. */
  hasBefore: boolean
  className?: string
}

/** How often each label is in a version, and how many more that is than in the other one. */
export function LabelTable({ rows, title, hasBefore, className }: LabelTableProps) {
  const after = rows.reduce((sum, row) => sum + row.after, 0)
  const before = rows.reduce((sum, row) => sum + row.before, 0)
  const number = 'whitespace-nowrap px-0 text-right tabular-nums'
  return (
    <table className={cn('w-full border-collapse text-sm text-gray-900 [&_td:first-child]:pl-4 [&_td:last-child]:pr-4 [&_th:first-child]:pl-4 [&_th:last-child]:pr-4', className)}>
      <thead>
        <tr className="h-8 border-b border-gray-200 bg-gray-100 text-xs text-gray-600 [&_th]:font-medium">
          <th scope="col" className="text-left">Labels</th>
          <th scope="col" className={cn(number, 'w-24')}>{title}</th>
          {hasBefore && <th scope="col" className={cn(number, 'w-24')}>Difference</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id} className="h-[38px] border-b border-gray-200">
            <td className="max-w-0">
              <SoftTag name={row.name} color={row.color ?? DEFAULT_TAG_COLOR} title={row.name} />
            </td>
            <td className={number}>{row.after.toLocaleString()}</td>
            {hasBefore && <td className={cn(number, row.after === row.before && 'text-gray-600')}>{signed(row.after - row.before)}</td>}
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr className="h-[38px] font-semibold">
          <th scope="row" className="text-left font-semibold">Together</th>
          <td className={number}>{after.toLocaleString()}</td>
          {hasBefore && <td className={number}>{signed(after - before)}</td>}
        </tr>
      </tfoot>
    </table>
  )
}
