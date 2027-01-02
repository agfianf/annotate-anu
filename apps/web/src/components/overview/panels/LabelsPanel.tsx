/** How many objects each label has, and how large they usually are. */

import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { plural } from '@/lib/format';
import { overviewObjectsQuery } from '@/lib/overview-client';
import { byObjects, labelFinding, type LabelFigure } from '@/lib/overview-figures';
import { isMaintainer, type PanelProps } from '../panel';
import { BarRows, Figure, Nothing } from './figure-parts';

const pixels = (size: number) => Math.round(size).toLocaleString();

const sayOf = ({ name, objects, size }: LabelFigure) => `${name}: ${plural(objects, 'object')}${size ? `, 8 of 10 from ${pixels(size.low)} to ${pixels(size.high)} px, half below ${pixels(size.middle)} px` : objects > 0 ? ', of unknown size' : ''}`;

/** Where 8 of 10 objects are between 0 and the largest of all labels, and a mark for the one in the middle. */
const Range = ({ size, most }: { size: LabelFigure['size']; most: number }) => (
  <span aria-hidden="true" className="relative block h-3 before:absolute before:inset-x-0 before:top-1/2 before:border-t before:border-rule">
    {size && (
      <>
        <span className="absolute top-[3px] h-1.5 min-w-0.5 rounded-xs bg-others" style={{ left: `${(100 * size.low) / most}%`, width: `${(100 * (size.high - size.low)) / most}%` }} />
        <span className="absolute inset-y-0 -ml-px w-0.5 bg-(--chart-mark)" style={{ left: `${(100 * size.middle) / most}%` }} />
      </>
    )}
  </span>
);

export function LabelsPanel({ project }: PanelProps) {
  const query = useQuery(overviewObjectsQuery(project.id));
  return (
    <Figure query={query} what="the labels" height="h-[253px]">
      {({ labels }) => {
        if (labels.length === 0) {
          return (
            <Nothing title="The project has no labels yet" action={isMaintainer(project.user_role) && <Link to="/dashboard/projects/$projectId" params={{ projectId: String(project.id) }} search={{ tab: 'configuration', part: 'labels' }} className="hover:underline">Add labels</Link>}>
              A label says what an object is, such as its kind.
            </Nothing>
          );
        }
        if (labels.every(({ objects }) => objects === 0)) return <Nothing title="Nothing is annotated yet">{plural(labels.length, 'label')} {labels.length === 1 ? 'waits' : 'wait'} for the first object.</Nothing>;
        const sorted = byObjects(labels);
        const most = Math.max(...labels.map(({ size }) => size?.high ?? 0), 1);
        return (
          <>
            <h3 className="type-finding mb-3 text-gray-900 [overflow-wrap:anywhere]">{labelFinding(sorted)}</h3>
            <BarRows
              projectId={project.id}
              noun="label"
              heads={['Label', 'Objects', 'Usual size, px']}
              rows={sorted.map((label) => ({ id: label.id, name: label.name, color: label.color, count: label.objects, say: sayOf(label), filters: label.objects > 0 ? { labels: [label.id] } : undefined, end: <Range size={label.size} most={most} /> }))}
              scale={<span className="flex justify-between"><span>0</span><span>{pixels(most)}</span></span>}
            />
          </>
        );
      }}
    </Figure>
  );
}
