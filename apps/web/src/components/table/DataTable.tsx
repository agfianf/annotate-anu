/** The table behind the task and job lists: sorting by keyboard, rows that open on click, and cards instead of rows on a phone. */

import {
  flexRender,
  type RowData,
  type SortingState,
} from '@tanstack/react-table';
// v9 moved the v8 table API behind the `/legacy` entry point. Aliasing here keeps
// the rest of this file on the v8 call style until we migrate to `useTable`.
import {
  getCoreRowModel,
  getSortedRowModel,
  useLegacyTable as useReactTable,
  type LegacyColumnDef,
} from '@tanstack/react-table/legacy';
import { useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp } from '@/components/ui/icons';
import { useIsNarrow } from '@/hooks/useIsNarrow';
import { isFinished } from '@/lib/status';
import { cn } from '@/lib/utils';

interface DataTableProps<Row extends RowData> {
  data: Row[];
  // `any` for TValue is the upstream-documented shape for a heterogeneous column
  // array: TValue is contravariant, so `unknown` rejects per-column accessor types.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  columns: LegacyColumnDef<Row, any>[];
  /** Columns to leave out where the table has little room, by id. */
  hideOnNarrow?: string[];
  /** The same row for a phone, where its columns do not fit next to each other. */
  renderCard?: (row: Row) => ReactNode;
  getRowId: (row: Row) => string;
  isDimmed?: (row: Row) => boolean;
  /** For the mouse only: each row must hold a link to the same place, for keyboard and new tabs. */
  onRowClick: (row: Row) => void;
  label: string;
}

export function DataTable<Row extends RowData>({
  data,
  columns,
  hideOnNarrow = [],
  renderCard,
  getRowId,
  isDimmed,
  onRowClick,
  label,
}: DataTableProps<Row>) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const table = useReactTable({
    data,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getRowId,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });
  const isNarrow = useIsNarrow();
  const narrow = (id: string) => hideOnNarrow.includes(id) && 'hidden @4xl:table-cell';

  if (isNarrow && renderCard) {
    const sortable = table.getAllLeafColumns().filter((column) => column.getCanSort() && typeof column.columnDef.header === 'string');
    return (
      <>
        {data.length > 1 && (
          <label className="flex items-center gap-2 border-b border-gray-200 bg-gray-50/80 px-4 py-2 text-xs font-medium text-gray-600">
            Sort by
            <select
              className="field !w-auto !py-1 text-sm"
              value={sorting[0] ? `${sorting[0].id}:${sorting[0].desc ? 'desc' : 'asc'}` : ''}
              onChange={({ target: { value } }) => {
                const [id, direction] = value.split(':');
                setSorting(id ? [{ id, desc: direction === 'desc' }] : []);
              }}
            >
              <option value="">Usual order</option>
              {sortable.flatMap(({ id, columnDef }) => [
                <option key={`${id}:asc`} value={`${id}:asc`}>{columnDef.header as string}, up</option>,
                <option key={`${id}:desc`} value={`${id}:desc`}>{columnDef.header as string}, down</option>,
              ])}
            </select>
          </label>
        )}
        <ul aria-label={label} className="divide-y divide-gray-200">
          {table.getRowModel().rows.map((row) => (
            <li key={row.id} className={cn('space-y-3 px-4 py-3.5', isDimmed?.(row.original) && 'bg-gray-50 text-gray-600')}>
              {renderCard(row.original)}
            </li>
          ))}
        </ul>
      </>
    );
  }

  return (
    <div className="@container relative overflow-x-auto">
      <table className="w-full text-sm" aria-label={label}>
        <thead>
          {table.getHeaderGroups().map((group) => (
            <tr key={group.id} className="border-b border-gray-200 bg-gray-50/80">
              {group.headers.map((header) => {
                const direction = header.column.getIsSorted();
                const title = flexRender(header.column.columnDef.header, header.getContext());
                return (
                  <th
                    key={header.id}
                    scope="col"
                    style={{ width: header.getSize() }}
                    aria-sort={direction === 'asc' ? 'ascending' : direction === 'desc' ? 'descending' : undefined}
                    className={cn('px-1.5 py-2.5 first:pl-4 last:pr-4 @4xl:px-3 min-[1400px]:px-4 text-left text-xs font-medium text-gray-600', narrow(header.column.id))}
                  >
                    {header.column.getCanSort() ? (
                      <button
                        type="button"
                        onClick={header.column.getToggleSortingHandler()}
                        className="-mx-1.5 inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium transition-colors hover:bg-gray-200/70 hover:text-gray-900"
                      >
                        {title}
                        {direction === 'asc' && <ArrowUp className="h-3 w-3 text-emerald-600" />}
                        {direction === 'desc' && <ArrowDown className="h-3 w-3 text-emerald-600" />}
                      </button>
                    ) : (
                      title
                    )}
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody>
          {table.getRowModel().rows.map((row) => (
            <tr
              key={row.id}
              onClick={(event) => {
                // Menus opened from a cell render elsewhere, yet their clicks bubble through React to here.
                const target = event.target as HTMLElement;
                if (!event.currentTarget.contains(target)) return;
                if (target.closest('a, button, input, select, label, [role="button"]')) return;
                if (window.getSelection()?.toString()) return;
                onRowClick(row.original);
              }}
              className={cn(
                'cursor-pointer border-b border-gray-100 transition-colors last:border-0 hover:bg-emerald-50/60',
                isDimmed?.(row.original) && 'bg-gray-50 text-gray-600'
              )}
            >
              {row.getVisibleCells().map((cell) => (
                <td key={cell.id} className={cn('px-1.5 py-3 first:pl-4 last:pr-4 @4xl:px-3 min-[1400px]:px-4', narrow(cell.column.id))}>
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** How far the annotation of a job or task is. Finished work shows no share, since an image may have had nothing to mark. */
export function WorkProgress({ work }: { work: { status: string; annotated_images: number; total_images: number } }) {
  if (!isFinished(work.status)) return <ProgressCell done={work.annotated_images} total={work.total_images} />;
  return (
    <p className="w-32 text-xs tabular-nums text-gray-600 @max-4xl:w-28">
      {work.annotated_images.toLocaleString()} of {work.total_images.toLocaleString()} with annotations
    </p>
  );
}

/** Done and total as numbers, with a bar. */
export function ProgressCell({ done, total }: { done: number; total: number }) {
  const share = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <div className="w-32 @max-4xl:w-28">
      <div className="flex justify-between whitespace-nowrap text-xs tabular-nums text-gray-600">
        <span>
          {done.toLocaleString()} of {total.toLocaleString()}
        </span>
        <span className="font-medium text-gray-900">{share}%</span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-gray-200" aria-hidden="true">
        <div className="h-full rounded-full bg-emerald-500" style={{ width: `${share}%` }} />
      </div>
    </div>
  );
}

export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Loading">
      <div className="h-9 border-b border-gray-200 bg-gray-50/80" />
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex h-14 items-center gap-6 border-b border-gray-100 px-4 last:border-0">
          <div className="skeleton h-4 w-40" />
          <div className="skeleton h-5 w-20 rounded-full" />
          <div className="skeleton hidden h-7 w-36 sm:block" />
          <div className="skeleton ml-auto h-3 w-32" />
        </div>
      ))}
    </div>
  );
}
