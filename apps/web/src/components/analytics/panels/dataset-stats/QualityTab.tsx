import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from '@/components/ui/icons';
import { Button } from '@/components/ui/button';
import type { PanelProps, QualityBucket } from '@/types/analytics';
import type { ExploreFilters } from '@/lib/data-management-client';
import type { useEnhancedDatasetStats } from '@/hooks/useEnhancedDatasetStats';
import { useQualityProgress } from '@/hooks/useQualityProgress';
import { projectQuery } from '@/lib/queries';
import { plural } from '@/lib/plural';
import { FilterHistogram } from '../../shared/FilterHistogram';
import { PanelContainer, Section } from '../../shared/PanelComponents';

type Stats = NonNullable<ReturnType<typeof useEnhancedDatasetStats>['data']>;

interface Metric {
  field: { [K in keyof Stats]-?: Stats[K] extends QualityBucket[] ? K : never }[keyof Stats];
  title: string;
  info: string;
  toFilter: (min: number, max: number) => Partial<ExploreFilters>;
  color?: string;
}

// The quality charts, in the order they are shown.
const METRICS: Metric[] = [
  {
    field: 'quality_distribution',
    title: 'Overall quality',
    info: 'All measures below in one score, from 0 for poor to 1 for excellent. Choose bars to filter the images.',
    toFilter: (min, max) => ({ quality_min: min, quality_max: max }),
  },
  {
    field: 'sharpness_histogram',
    title: 'Sharpness',
    info: 'From 0 for very blurry to 1 for very sharp.',
    toFilter: (min, max) => ({ sharpness_min: min, sharpness_max: max }),
  },
  {
    field: 'brightness_histogram',
    title: 'Brightness',
    info: 'From 0 for very dark to 1 for very bright. Between 0.3 and 0.7 is best.',
    toFilter: (min, max) => ({ brightness_min: min, brightness_max: max }),
  },
  {
    field: 'contrast_histogram',
    title: 'Contrast',
    info: 'From 0 for flat and washed out to 1 for a strong difference between light and dark.',
    toFilter: (min, max) => ({ contrast_min: min, contrast_max: max }),
  },
  {
    field: 'uniqueness_histogram',
    title: 'Uniqueness',
    info: 'From 0 for a duplicate of another image to 1 for an image unlike any other.',
    toFilter: (min, max) => ({ uniqueness_min: min, uniqueness_max: max }),
  },
];

const COLOR_METRICS: Metric[] = [
  {
    field: 'red_histogram',
    title: 'Red',
    info: 'The average red of an image, from 0 to 1.',
    toFilter: (min, max) => ({ red_min: min, red_max: max }),
    color: '#DC2626',
  },
  {
    field: 'green_histogram',
    title: 'Green',
    info: 'The average green of an image, from 0 to 1.',
    toFilter: (min, max) => ({ green_min: min, green_max: max }),
    color: '#16A34A',
  },
  {
    field: 'blue_histogram',
    title: 'Blue',
    info: 'The average blue of an image, from 0 to 1.',
    toFilter: (min, max) => ({ blue_min: min, blue_max: max }),
    color: '#2563EB',
  },
];

const issueName = (issue: string) => issue.replace(/_/g, ' ');
const ROW_CLASS = '-mx-1.5 flex w-[calc(100%+0.75rem)] items-center gap-3 rounded px-1.5 py-1.5 text-left text-sm transition-colors hover:bg-gray-100';

/** How good the images are, and the check that finds it out. */
export function QualityTab({
  data,
  projectId,
  onRefresh,
  onFilterUpdate,
  prefersReducedMotion,
}: {
  data: Stats;
  projectId: string;
  onRefresh: () => void;
  onFilterUpdate: PanelProps['onFilterUpdate'];
  prefersReducedMotion: boolean;
}) {
  const { data: project } = useQuery(projectQuery(projectId));
  const mayProcess = !!project && project.user_role !== 'viewer';
  const job = useQualityProgress({ projectId });
  const { isComplete, isCancelled } = job;
  const [showsColors, setShowsColors] = useState(false);

  // When the tab opens, since images may have been added after the numbers were kept, and when a job ends
  useEffect(() => {
    onRefresh();
  }, [isComplete, isCancelled, onRefresh]);

  const { completed, failed, pending } = data.quality_status_counts;
  const tracked = Object.values(data.quality_status_counts).reduce((sum, count) => sum + count, 0);
  // The job also finds the images that nobody has registered for a check yet.
  const unchecked = pending + Math.max(0, data.total_images - tracked);
  // Each only while it still matters: nothing else takes it off the screen
  const startProblem = job.startError?.message || (job.isFailed ? 'The check stopped with an error.' : null);
  const problem = job.isProcessing ? job.cancelError?.message : unchecked > 0 ? startProblem : null;
  const issues = Object.entries(data.issue_breakdown).filter(([, count]) => count > 0);

  if (data.total_images === 0) {
    return <p className="p-4 text-sm text-gray-600">Add images to the project to see here which are blurry, dark or duplicates.</p>;
  }

  const charts = (metrics: Metric[]) =>
    metrics.map(({ field, ...metric }) => (
      <FilterHistogram key={field} {...metric} buckets={data[field]} onFilterUpdate={onFilterUpdate} prefersReducedMotion={prefersReducedMotion} />
    ));

  return (
    <PanelContainer>
      {(job.isProcessing || unchecked > 0 || failed > 0 || problem) && (
        <div className="space-y-2 text-sm">
          <div className="flex min-h-9 items-center justify-between gap-3">
            <p className="tabular-nums text-gray-700">
              {job.isProcessing ? `Checked ${job.processed.toLocaleString()} of ${plural(job.total, 'image')}` : `${completed.toLocaleString()} of ${plural(data.total_images, 'image')} checked`}
            </p>
            {mayProcess &&
              (job.isProcessing ? (
                <Button variant="outline" size="sm" onClick={() => job.cancelJob()} isLoading={job.isCancelling}>
                  Stop
                </Button>
              ) : (
                unchecked > 0 && (
                  <Button size="sm" onClick={() => job.startJob(50, { onSuccess: ({ job_id }) => { if (!job_id) onRefresh(); } })} isLoading={job.isStarting}>
                    Check {plural(unchecked, 'image')}
                  </Button>
                )
              ))}
          </div>
          {job.isProcessing && (
            <div role="progressbar" aria-label="Images checked" aria-valuenow={Math.round(job.progressPct)} aria-valuemin={0} aria-valuemax={100} className="h-1.5 bg-gray-200">
              <div className="h-full bg-brand-500 transition-[width] duration-300" style={{ width: `${job.progressPct}%` }} />
            </div>
          )}
          {failed > 0 && <p className="text-red-700">{plural(failed, 'image')} could not be checked.</p>}
          {problem && (
            <p role="alert" className="text-red-700 [overflow-wrap:anywhere]">
              {problem}
            </p>
          )}
        </div>
      )}

      {completed > 0 && (
        <>
          {issues.length > 0 && (
            <Section title="Problems found" info="Choose a problem to show its images.">
              <ul>
                {issues.map(([issue, count]) => (
                  <li key={issue}>
                    <button type="button" className={ROW_CLASS} onClick={() => onFilterUpdate({ issues: [issue] })}>
                      <span className="flex-1 truncate text-gray-900 first-letter:uppercase">{issueName(issue)}</span>
                      <span className="tabular-nums text-gray-600">{count.toLocaleString()}</span>
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-gray-500" />
                    </button>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {data.flagged_images.length > 0 && (
            <Section title="Worst images">
              <ul>
                {data.flagged_images.slice(0, 5).map((image) => (
                  <li key={image.shared_image_id}>
                    <button type="button" className={ROW_CLASS} onClick={() => onFilterUpdate({ image_uids: [image.shared_image_id] })}>
                      <span className="flex-1 truncate text-gray-900" title={image.filename}>
                        {image.filename}
                      </span>
                      <span className="max-w-[50%] truncate text-gray-600">{image.issues.map(issueName).join(', ')}</span>
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-gray-500" />
                    </button>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {charts(METRICS)}
          {showsColors && charts(COLOR_METRICS)}
          <Button variant="outline" size="sm" onClick={() => setShowsColors(!showsColors)}>
            {showsColors ? 'Hide the colors' : 'Show red, green and blue'}
          </Button>
        </>
      )}
    </PanelContainer>
  );
}
