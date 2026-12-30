/** Zero-dependency interactive SVG charts for the Home page: project progress/volume bars, workspace completion donut, and queue/QC health breakdown. */

import { Link } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { BarChart3 } from '@/components/ui/icons';
import type { Project } from '@/lib/api-client';
import { percent, plural } from '@/lib/format';
import type { MyWork } from '@/lib/my-work';
import type { ProjectOverview } from '@/lib/previews';
import type { QCSession } from '@/lib/qc-client';
import { isReturned } from '@/lib/status';
import { cn } from '@/lib/utils';

type BarMode = 'percent' | 'volume';

interface ProjectBarItem {
  id: number;
  name: string;
  annotated: number;
  total: number;
  remaining: number;
  pct: number;
  tasks: number;
}

interface HomeChartsProps {
  projects: Project[];
  overviews: ReadonlyMap<number, ProjectOverview> | undefined;
  overviewsLoading: boolean;
  work: MyWork | undefined;
  reviews: QCSession[] | undefined;
}

/** Crisp SVG donut ring without any heavy chart bundle overhead. */
function CompletionDonut({ annotated, total }: { annotated: number; total: number }) {
  const pct = percent(annotated, total);
  const size = 92;
  const stroke = 10;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const filled = total > 0 ? Math.min(1, annotated / total) * circumference : 0;

  return (
    <div className="relative grid size-[92px] shrink-0 place-items-center">
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="-rotate-90"
        role="img"
        aria-label={`${pct}% of images annotated (${annotated.toLocaleString()} of ${total.toLocaleString()})`}
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--color-gray-200)"
          strokeWidth={stroke}
        />
        {filled > 0 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={pct === 100 ? 'var(--color-success-500)' : 'var(--color-brand-500)'}
            strokeWidth={stroke}
            strokeDasharray={`${filled} ${circumference}`}
            strokeLinecap="round"
            className="transition-[stroke-dasharray] duration-300 motion-reduce:transition-none"
          />
        )}
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-lg font-semibold leading-none tabular-nums text-gray-900">{pct}%</span>
        <span className="mt-0.5 text-[10px] font-medium text-gray-500">done</span>
      </div>
    </div>
  );
}

/** Segmented horizontal distribution bar with legend pills. */
function SegmentedBar({
  segments,
  ariaLabel,
}: {
  segments: { key: string; label: string; count: number; barClass: string; dotClass: string }[];
  ariaLabel: string;
}) {
  const total = segments.reduce((sum, item) => sum + item.count, 0);
  if (total === 0) return null;

  return (
    <div>
      <div
        role="img"
        aria-label={ariaLabel}
        className="flex h-2.5 w-full overflow-hidden rounded-full bg-gray-100"
      >
        {segments.map(({ key, label, count, barClass }) =>
          count > 0 ? (
            <div
              key={key}
              title={`${label}: ${count.toLocaleString()} (${percent(count, total)}%)`}
              style={{ width: `${(count / total) * 100}%` }}
              className={cn('h-full transition-[width] duration-300 motion-reduce:transition-none first:rounded-l-full last:rounded-r-full', barClass)}
            />
          ) : null
        )}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-gray-600">
        {segments.map(({ key, label, count, dotClass }) =>
          count > 0 ? (
            <li key={key} className="flex items-center gap-1.5 tabular-nums">
              <span aria-hidden="true" className={cn('size-2 rounded-full', dotClass)} />
              <span>{label}</span>
              <span className="font-semibold text-gray-900">{count.toLocaleString()}</span>
            </li>
          ) : null
        )}
      </ul>
    </div>
  );
}

export function HomeCharts({ projects, overviews, overviewsLoading, work, reviews }: HomeChartsProps) {
  const [barMode, setBarMode] = useState<BarMode>('percent');
  const [hoveredId, setHoveredId] = useState<number | null>(null);

  const { bars, maxVolume, totalAnnotated, totalImages } = useMemo(() => {
    if (!overviews) return { bars: [] as ProjectBarItem[], maxVolume: 0, totalAnnotated: 0, totalImages: 0 };
    let sumAnnotated = 0;
    let sumImages = 0;
    const all: ProjectBarItem[] = [];
    for (const project of projects) {
      const ov = overviews.get(project.id);
      if (!ov) continue;
      sumAnnotated += ov.annotated_images;
      sumImages += ov.total_images;
      if (ov.total_images > 0) {
        all.push({
          id: project.id,
          name: project.name,
          annotated: ov.annotated_images,
          total: ov.total_images,
          remaining: Math.max(0, ov.total_images - ov.annotated_images),
          pct: percent(ov.annotated_images, ov.total_images),
          tasks: ov.task_count,
        });
      }
    }
    const top = (barMode === 'volume' ? [...all].sort((a, b) => b.total - a.total) : all).slice(0, 6);
    const maxVol = top.reduce((m, item) => Math.max(m, item.total), 0);
    return { bars: top, maxVolume: maxVol, totalAnnotated: sumAnnotated, totalImages: sumImages };
  }, [projects, overviews, barMode]);

  const queueSegments = useMemo(() => {
    const next = work?.next ?? [];
    const returned = next.filter(({ job }) => isReturned(job)).length;
    const inProgress = next.filter(({ job }) => !isReturned(job) && job.status === 'in_progress').length;
    const assigned = next.filter(({ job }) => !isReturned(job) && job.status !== 'in_progress').length;
    const toReview = work?.to_review.length ?? 0;
    return [
      { key: 'returned', label: 'Returned', count: returned, barClass: 'bg-red-500', dotClass: 'bg-red-500' },
      { key: 'in_progress', label: 'In progress', count: inProgress, barClass: 'bg-brand-500', dotClass: 'bg-brand-500' },
      { key: 'assigned', label: 'Assigned', count: assigned, barClass: 'bg-amber-500', dotClass: 'bg-amber-500' },
      { key: 'review', label: 'To review', count: toReview, barClass: 'bg-success-500', dotClass: 'bg-success-500' },
    ];
  }, [work]);

  const qcVerdicts = useMemo(() => {
    let good = 0;
    let refine = 0;
    let bad = 0;
    let disputed = 0;
    for (const session of reviews ?? []) {
      const by = session.stats?.by_verdict;
      if (!by) continue;
      good += by.good ?? 0;
      refine += by.refine ?? 0;
      bad += by.bad ?? 0;
      disputed += by.disputed ?? 0;
    }
    const total = good + refine + bad + disputed;
    return {
      total,
      goodPct: percent(good, total),
      segments: [
        { key: 'good', label: 'Good', count: good, barClass: 'bg-success-500', dotClass: 'bg-success-500' },
        { key: 'refine', label: 'Refine', count: refine, barClass: 'bg-amber-500', dotClass: 'bg-amber-500' },
        { key: 'bad', label: 'Bad', count: bad, barClass: 'bg-red-500', dotClass: 'bg-red-500' },
        { key: 'disputed', label: 'Disputed', count: disputed, barClass: 'bg-purple-500', dotClass: 'bg-purple-500' },
      ],
    };
  }, [reviews]);

  const queueTotal = queueSegments.reduce((sum, item) => sum + item.count, 0);

  if (overviewsLoading && !overviews) {
    return (
      <section aria-label="Loading charts" className="grid grid-cols-1 gap-px border-b border-gray-200 bg-gray-200 lg:grid-cols-12">
        <div className="bg-white p-4 lg:col-span-7">
          <div className="skeleton h-4 w-44" />
          <div className="mt-4 space-y-3">
            {[0, 1, 2, 3].map((row) => (
              <div key={row} className="skeleton h-5 w-full" />
            ))}
          </div>
        </div>
        <div className="bg-white p-4 lg:col-span-5">
          <div className="skeleton h-4 w-36" />
          <div className="mt-4 flex items-center gap-4">
            <div className="skeleton size-[92px] rounded-full" />
            <div className="flex-1 space-y-2">
              <div className="skeleton h-4 w-32" />
              <div className="skeleton h-3 w-40" />
            </div>
          </div>
        </div>
      </section>
    );
  }

  // Nothing to chart: the progress of the projects could not be read, or they are brand-new, with zero images and zero queue/QC data
  if (!overviews) return null;
  if (totalImages === 0 && queueTotal === 0 && qcVerdicts.total === 0) return null;

  const remainingTotal = Math.max(0, totalImages - totalAnnotated);

  return (
    <section
      aria-label="Workspace charts"
      className="grid grid-cols-1 gap-px border-b border-gray-200 bg-gray-200 lg:grid-cols-12"
    >
      {/* Left chart: Project Progress / Backlog Bars */}
      <div className="flex min-w-0 flex-col bg-white p-4 lg:col-span-7">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BarChart3 className="size-4 text-brand-600" />
            <h2 className="text-sm font-semibold text-gray-900">
              {barMode === 'percent' ? 'Completion by project' : 'Dataset volume by project'}
            </h2>
          </div>
          {bars.length > 0 && (
            <div role="group" aria-label="Chart mode" className="inline-flex rounded-lg border border-gray-200 bg-gray-50 p-0.5 text-xs">
              <button
                type="button"
                aria-pressed={barMode === 'percent'}
                onClick={() => setBarMode('percent')}
                className={cn(
                  'rounded-md px-2 py-0.5 font-medium transition-colors',
                  barMode === 'percent' ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-600 hover:text-gray-900'
                )}
              >
                Progress %
              </button>
              <button
                type="button"
                aria-pressed={barMode === 'volume'}
                onClick={() => setBarMode('volume')}
                className={cn(
                  'rounded-md px-2 py-0.5 font-medium transition-colors',
                  barMode === 'volume' ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-600 hover:text-gray-900'
                )}
              >
                Volume
              </button>
            </div>
          )}
        </div>

        {bars.length === 0 ? (
          <p className="my-auto py-6 text-xs text-gray-600">
            Upload images to a project task to see completion and dataset volume across projects.
          </p>
        ) : (
          <ul className="mt-3 space-y-2.5" aria-label="Project annotation chart">
            {bars.map((item) => {
              const totalWidth = barMode === 'volume' && maxVolume > 0 ? Math.max(6, (item.total / maxVolume) * 100) : 100;
              const doneRatio = item.total > 0 ? (item.annotated / item.total) * 100 : 0;
              const isHovered = hoveredId === item.id;

              return (
                <li key={item.id}>
                  <Link
                    to="/dashboard/projects/$projectId"
                    params={{ projectId: String(item.id) }}
                    search={{ tab: 'explore' }}
                    onMouseEnter={() => setHoveredId(item.id)}
                    onMouseLeave={() => setHoveredId(null)}
                    title={`${item.name}: ${item.annotated.toLocaleString()} annotated, ${item.remaining.toLocaleString()} left (${item.pct}%) · Click to explore`}
                    className="group block rounded-md px-1.5 py-1 -mx-1.5 transition-colors hover:bg-brand-50/60"
                  >
                    <div className="flex items-baseline justify-between gap-2 text-xs">
                      <span className="min-w-0 truncate font-medium text-gray-900 group-hover:text-brand-700">
                        {item.name}
                      </span>
                      <span className="shrink-0 tabular-nums text-gray-600">
                        {barMode === 'percent' ? (
                          <>
                            <span className="font-semibold text-gray-900">{item.pct}%</span>
                            <span className="ml-1.5 text-gray-500">
                              ({item.annotated.toLocaleString()}/{item.total.toLocaleString()})
                            </span>
                          </>
                        ) : (
                          <>
                            <span className="font-semibold text-gray-900">{item.total.toLocaleString()}</span>
                            <span className="ml-1.5 text-gray-500">
                              ({item.remaining.toLocaleString()} left)
                            </span>
                          </>
                        )}
                      </span>
                    </div>
                    <div className="mt-1 h-2.5 w-full overflow-hidden rounded-full bg-gray-100">
                      <div
                        style={{ width: `${totalWidth}%` }}
                        className={cn(
                          'flex h-full overflow-hidden rounded-full bg-gray-200 transition-[width] duration-300 motion-reduce:transition-none',
                          isHovered && 'ring-1 ring-brand-400'
                        )}
                      >
                        <div
                          style={{ width: `${doneRatio}%` }}
                          className={cn(
                            'h-full transition-[width] duration-300 motion-reduce:transition-none',
                            item.pct === 100 ? 'bg-success-500' : 'bg-brand-500'
                          )}
                        />
                      </div>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Right chart: Overall Completion Donut + Queue & Quality Health */}
      <div className="flex min-w-0 flex-col justify-between gap-4 bg-white p-4 lg:col-span-5">
        <div>
          <h2 className="text-sm font-semibold text-gray-900">Coverage & workload</h2>
          <div className="mt-3 flex items-center gap-4">
            <CompletionDonut annotated={totalAnnotated} total={totalImages} />
            <dl className="min-w-0 flex-1 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <dt className="flex items-center gap-1.5 text-gray-600">
                  <span aria-hidden="true" className="size-2 rounded-full bg-brand-500" />
                  Annotated
                </dt>
                <dd className="font-semibold tabular-nums text-gray-900">{totalAnnotated.toLocaleString()}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="flex items-center gap-1.5 text-gray-600">
                  <span aria-hidden="true" className="size-2 rounded-full bg-gray-300" />
                  Remaining
                </dt>
                <dd className="font-semibold tabular-nums text-gray-900">{remainingTotal.toLocaleString()}</dd>
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-gray-100 pt-1.5">
                <dt className="text-gray-600">Total pool</dt>
                <dd className="font-semibold tabular-nums text-gray-900">{plural(totalImages, 'image')}</dd>
              </div>
            </dl>
          </div>
        </div>

        {queueTotal > 0 && (
          <div className="border-t border-gray-100 pt-3">
            <p className="mb-1.5 text-xs font-medium text-gray-700">Your job queue breakdown</p>
            <SegmentedBar segments={queueSegments} ariaLabel="Breakdown of your job queue by status" />
          </div>
        )}

        {qcVerdicts.total > 0 && (
          <div className="border-t border-gray-100 pt-3">
            <div className="mb-1.5 flex items-baseline justify-between gap-2">
              <p className="text-xs font-medium text-gray-700">Quality review verdicts</p>
              <Link to="/dashboard/qc" className="text-[11px] font-medium tabular-nums text-brand-700 hover:underline">
                {qcVerdicts.goodPct}% good ({qcVerdicts.total.toLocaleString()})
              </Link>
            </div>
            <SegmentedBar segments={qcVerdicts.segments} ariaLabel="Distribution of quality review verdicts" />
          </div>
        )}
      </div>
    </section>
  );
}
