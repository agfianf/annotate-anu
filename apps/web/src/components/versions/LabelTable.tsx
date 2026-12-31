import { SoftTag } from '@/components/ui/SoftTag'
import { DEFAULT_TAG_COLOR } from '@/lib/colors'
import { signed } from '@/lib/dataset-versions'
import { cn } from '@/lib/utils'

interface LabelTableProps {
  rows: { id: string; name: string; color: string | null; before: number; after: number }[]
  /** Whose numbers these are. */
  title: string
  /** Without one before there is no difference to show. */
  hasBefore: boolean
}

/** How often each label is in a version, and how many more that is than in the other one. */
export function LabelTable({ rows, title, hasBefore }: LabelTableProps) {
  const after = rows.reduce((sum, row) => sum + row.after, 0)
  const before = rows.reduce((sum, row) => sum + row.before, 0)
  const number = 'w-24 whitespace-nowrap text-right'
  return (
    <table className="w-full border-collapse text-sm text-gray-900 [&_td:first-child]:pl-4 [&_td:last-child]:pr-4 [&_th:first-child]:pl-4 [&_th:last-child]:pr-4 sm:[&_td:first-child]:pl-6 sm:[&_td:last-child]:pr-6 sm:[&_th:first-child]:pl-6 sm:[&_th:last-child]:pr-6">
      <thead>
        <tr className="type-column h-10 border-b border-rule bg-band text-gray-600 [&_th]:font-normal">
          <th scope="col" className="text-left">Annotations</th>
          <th scope="col" className={number}>{title}</th>
          {hasBefore && <th scope="col" className={cn(number, 'w-28')}>Difference</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id} className="h-9 border-b border-rule">
            <td className="max-w-0">
              <span className="flex">
                <SoftTag name={row.name} color={row.color ?? DEFAULT_TAG_COLOR} title={row.name} />
              </span>
            </td>
            <td className={cn(number, 'type-figure')}>{row.after.toLocaleString()}</td>
            {hasBefore && <td className={cn(number, 'type-figure', row.after === row.before && 'text-gray-600')}>{signed(row.after - row.before)}</td>}
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr className="h-9">
          <th scope="row" className="text-left font-medium">Together</th>
          <td className={cn(number, 'type-figure')}>{after.toLocaleString()}</td>
          {hasBefore && <td className={cn(number, 'type-figure')}>{signed(after - before)}</td>}
        </tr>
      </tfoot>
    </table>
  )
}
