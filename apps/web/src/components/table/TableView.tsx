/** The tasks as a list, one group per split that has some. */

import { COLUMN_CONFIGS } from '../kanban/types';
import { groupBySplit, sortTasks, type TaskSort } from '../tasks/task-list';
import type { TaskRowContext } from '../tasks/types';
import TableSection from './TableSection';
import type { TableViewProps } from './types';

const GROUPS = ['train', 'val', 'test', 'null'] as const;

export default function TableView({ tasks, sort, ...section }: TableViewProps & TaskRowContext & { sort: TaskSort }) {
  const groups = groupBySplit(sortTasks(tasks, sort));
  const filled = GROUPS.filter((key) => groups[key].length > 0);
  return (
    <div>
      {filled.map((key, index) => (
        // Tasks without a split need no title when there are no others. A split does: it says what these are for.
        <TableSection key={key} {...section} config={COLUMN_CONFIGS[key]} tasks={groups[key]} isFirst={index === 0} isOnly={key === 'null' && filled.length === 1} />
      ))}
    </div>
  );
}
