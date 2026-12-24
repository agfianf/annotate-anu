/** The task board as tables, one section per split. */

import { useKanbanStats, type SortField, type SortOrder } from '../kanban/useKanbanStats';
import { COLUMN_CONFIGS, SPLIT_ORDER } from '../kanban/types';
import TableSection from './TableSection';
import type { TableViewProps } from './types';

export default function TableView({ tasks, ...section }: TableViewProps) {
  // The order that was chosen in the Kanban view, so both views agree.
  const sortField = (localStorage.getItem('kanban-sort-field') || 'created_at') as SortField;
  const sortOrder = (localStorage.getItem('kanban-sort-order') || 'desc') as SortOrder;
  const { tasksBySplit, columnStats } = useKanbanStats(tasks, sortField, sortOrder);
  // Splits with work in them come first.
  const splits = SPLIT_ORDER.map((split) => split ?? 'null').sort(
    (a, b) => Number(tasksBySplit[b].length > 0) - Number(tasksBySplit[a].length > 0)
  );

  return (
    <div className="space-y-3">
      {splits.map((key) => (
        <TableSection
          key={key}
          {...section}
          config={COLUMN_CONFIGS[key]}
          tasks={tasksBySplit[key]}
          stats={columnStats[key]}
        />
      ))}
    </div>
  );
}
