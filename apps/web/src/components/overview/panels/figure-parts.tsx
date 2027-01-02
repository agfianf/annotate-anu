/** What the panels about objects and images share: how they wait, fail and say that there is nothing, and their rows of bars. */

import { Link } from '@tanstack/react-router';
import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { BarsFrame } from '@/components/analytics/boards/Histogram';
import type { Tick } from '@/components/analytics/boards/range-logic';
import { MarkTip, PanelError, type Failed } from '@/components/home/parts';
import type { ImageFilterContract } from '@/lib/explore-filter-contract';
import { isRefused } from '@/lib/overview-figures';
import { cn } from '@/lib/utils';
import type { PanelType } from '@/types/analytics';
import type { PanelProps } from '../panel';
import { explorePlace, openChartsAt } from './explore-places';
import { useSeesAll } from './useSeesAll';

/** The same room as `Panel` has, and what is inside can go by the width of the panel. */
const ROOM = 'min-w-0 flex-1 p-4 sm:px-6 sm:py-5';
const BLUE = 'bg-brand-500 dark:bg-(--brand-edge)';

interface FigureProps<Data> {
  query: Failed & { data: Data | undefined };
  /** What could not be loaded, such as "the labels". */
  what: string;
  /** A class for the height of what comes below the finding, so that nothing moves when it is there. */
  height: string;
  children: (data: Data) => ReactNode;
}

/** The body of a panel with one chart. */
export function Figure<Data>({ query, what, height, children }: FigureProps<Data>) {
  const { data, error } = query;
  if (data === undefined && error && !isRefused(error)) return <PanelError title={`Could not load ${what}`} query={query} />;
  return (
    <div className={ROOM}>
      <div className="@container">
        {data !== undefined ? (
          children(data)
        ) : error ? (
          <WholeProject />
        ) : (
          <div role="status" aria-label="Loading">
            <div className="skeleton mb-4 h-6 w-72 max-w-full" />
            <div className={cn('skeleton', height)} />
          </div>
        )}
      </div>
    </div>
  );
}

/** In the place of a chart without numbers: why, and what to do about it. */
export const Nothing = ({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) => (
  <>
    <h3 className="type-finding text-gray-900">{title}</h3>
    {children && <p className="mt-1.5 max-w-prose text-sm text-gray-600">{children}</p>}
    {action && <p className="mt-3 text-sm font-medium text-brand-700">{action}</p>}
  </>
);

/** For a member who was given only some tasks. */
export const WholeProject = () => <Nothing title="This is about the whole project">You were given only some of its tasks, so it is not shown to you.</Nothing>;

/** To Explore with one of its boards of charts open. */
export const ChartsLink = ({ projectId, board, children }: { projectId: number; board: PanelType; children: ReactNode }) => (
  <Link {...explorePlace(projectId)} onClick={() => openChartsAt(projectId, board)} className="text-brand-700 hover:underline">
    {children}
  </Link>
);

/** In the strip of a panel, for those who may see the whole project. */
export const End = ({ project, children }: { project: PanelProps['project']; children: ReactNode }) => (useSeesAll(project.id) ? children : null);

export const AnnotationChartsEnd = ({ project }: PanelProps) => (
  <End project={project}>
    <ChartsLink projectId={project.id} board="annotation-analysis">Annotation charts</ChartsLink>
  </End>
);
export const ImageChartsEnd = ({ project }: PanelProps) => (
  <End project={project}>
    <ChartsLink projectId={project.id} board="dataset-stats">Image charts</ChartsLink>
  </End>
);

interface BarRow {
  id: string;
  name: string;
  /** Of a label or a tag. */
  color?: string | null;
  count: number;
  /** All about it in words, on the mark under the pointer. */
  say: string;
  /** What Explore shows after a click. Without it, the row leads nowhere. */
  filters?: ImageFilterContract;
  /** In a fourth column. */
  end?: ReactNode;
}

interface BarRowsProps {
  projectId: number;
  rows: BarRow[];
  /** So many at first. */
  limit?: number;
  /** One of them, for the button that shows the rest. */
  noun?: string;
  /** The names of the columns, and with the last one there is a fourth. */
  heads?: [name: string, count: string, end?: string];
  /** Below the fourth column. */
  scale?: ReactNode;
}

/** Names with a bar and a number each. All rows share their columns, so the bars begin in one line however long a name is. */
export function BarRows({ projectId, rows, limit = 10, noun = 'row', heads, scale }: BarRowsProps) {
  const [isOpen, setIsOpen] = useState(false);
  const most = Math.max(...rows.map(({ count }) => count), 1);
  const shown = isOpen ? rows : rows.slice(0, limit);
  const hidden = rows.length - limit;
  const hasEnd = !!heads?.[2];
  return (
    <>
      <div className={cn('-mx-2 grid gap-x-3', hasEnd ? 'grid-cols-[fit-content(30%)_minmax(0,1fr)_auto_minmax(0,20%)] @min-[480px]:gap-x-4' : 'grid-cols-[fit-content(45%)_minmax(0,1fr)_auto]')}>
        {heads && (
          <div aria-hidden="true" className="col-span-full grid grid-cols-subgrid px-2 pb-1 text-xs text-gray-600">
            <span>{heads[0]}</span>
            <span className={cn(hasEnd && '@min-[480px]:col-span-2')}>{heads[1]}</span>
            {hasEnd && <span className="col-span-2 text-right @min-[480px]:col-span-1 @min-[480px]:text-left">{heads[2]}</span>}
          </div>
        )}
        <ul className="contents">
          {shown.map((row) => (
            <Row key={row.id} projectId={projectId} row={row} most={most} />
          ))}
        </ul>
        {scale && <div aria-hidden="true" className="col-span-full grid grid-cols-subgrid px-2"><div className="type-figure col-start-4 pt-0.5 text-gray-600">{scale}</div></div>}
      </div>
      {hidden > 0 && (
        <button type="button" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)} className="mt-2 rounded-xs text-sm font-medium text-brand-700 hover:underline">
          {isOpen ? `Show the first ${limit}` : `Show ${hidden.toLocaleString()} more ${noun}${hidden === 1 ? '' : 's'}`}
        </button>
      )}
    </>
  );
}

const ROW = 'col-span-full grid h-[31px] grid-cols-subgrid items-center rounded-xs px-2 text-sm text-gray-900';

function Row({ projectId, row: { name, color, count, say, filters, end }, most }: { projectId: number; row: BarRow; most: number }) {
  const [isPointed, setIsPointed] = useState(false);
  const pointed = { onPointerEnter: () => setIsPointed(true), onPointerLeave: () => setIsPointed(false), onFocus: () => setIsPointed(true), onBlur: () => setIsPointed(false) };
  const content = (
    <>
      <span className="flex min-w-0 items-center gap-2">
        {color !== undefined && <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: color ?? 'var(--others)' }} />}
        <span className="truncate">{name}</span>
      </span>
      <span aria-hidden="true" className={cn('h-2.5 rounded-r-xs', BLUE)} style={{ width: `${(100 * count) / most}%`, minWidth: count > 0 ? 2 : undefined }} />
      <span className="type-figure text-right">{count.toLocaleString()}</span>
      {end}
    </>
  );
  return (
    <li className="relative col-span-full grid grid-cols-subgrid">
      {filters ? (
        <Link {...explorePlace(projectId, filters)} aria-label={`${say}. Show in Explore`} {...pointed} className={cn(ROW, 'hover:bg-band focus-visible:-outline-offset-2')}>
          {content}
        </Link>
      ) : (
        <div {...pointed} className={ROW}>
          {content}
        </div>
      )}
      {isPointed && <MarkTip x={0.5} bottom={30}>{say}</MarkTip>}
    </li>
  );
}

interface Column {
  count: number;
  say: string;
  filters: ImageFilterContract;
}

/** Of a chart alone in its panel, and of several beside each other. */
const HEIGHTS = { large: { class: 'h-[132px]', pixels: 132 }, small: { class: 'h-[72px]', pixels: 72 } };

interface ColumnsProps {
  projectId: number;
  label: string;
  columns: Column[];
  ticks: Tick[];
  size: keyof typeof HEIGHTS;
  /** From where to where something counts as a problem, in shares of the width. */
  zones?: [from: number, to: number][];
}

/** Numbers in bars next to each other, each of which leads to its images. It is one stop of the Tab key, and the arrow keys go from bar to bar. */
export function Columns({ projectId, label, columns, ticks, size, zones = [] }: ColumnsProps) {
  const [shown, setShown] = useState<number | null>(null);
  const counts = columns.map(({ count }) => count);
  const most = Math.max(...counts, 1);
  const first = counts.findIndex((count) => count > 0);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const bars = [...event.currentTarget.querySelectorAll('a')];
    bars[bars.indexOf(document.activeElement as HTMLAnchorElement) + step]?.focus();
  };
  const height = HEIGHTS[size];
  const column = shown === null ? undefined : columns[shown];
  return (
    <BarsFrame counts={counts} ticks={ticks} height={height.class}>
      <div role="group" aria-label={label} onKeyDown={onKeyDown} onPointerLeave={() => setShown(null)} onBlur={() => setShown(null)} className="absolute inset-0 flex items-stretch gap-0.5">
        {columns.map(({ count, say, filters }, index) => {
          const bar = <span aria-hidden="true" className={cn('absolute inset-x-0 bottom-0 rounded-t-xs', BLUE)} style={{ height: `${(100 * count) / most}%`, minHeight: count > 0 ? 2 : undefined }} />;
          const look = cn('relative min-w-0 flex-1', shown === index && 'bg-brand-500/10');
          return count > 0 ? (
            <Link key={index} {...explorePlace(projectId, filters)} tabIndex={index === (shown ?? first) ? 0 : -1} aria-label={`${say}. Show in Explore`} onPointerEnter={() => setShown(index)} onFocus={() => setShown(index)} className={cn(look, 'focus-visible:-outline-offset-2')}>
              {bar}
            </Link>
          ) : (
            <span key={index} onPointerEnter={() => setShown(index)} className={look} />
          );
        })}
      </div>
      {zones.map(([from, to]) => (
        <span key={from} aria-hidden="true" className="chart-zone absolute inset-y-0" style={{ left: `${100 * from}%`, right: `${100 * (1 - to)}%` }} />
      ))}
      {column && shown !== null && <MarkTip x={(shown + 0.5) / columns.length} bottom={Math.min((column.count / most) * height.pixels, height.pixels - 32) + 8}>{column.say}</MarkTip>}
    </BarsFrame>
  );
}
