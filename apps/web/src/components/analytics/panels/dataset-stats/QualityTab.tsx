import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/PageState';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { Remark } from '@/components/versions/Remark';
import type { PanelProps, QualityBucket } from '@/types/analytics';
import type { ExploreFilters } from '@/lib/data-management-client';
import type { useEnhancedDatasetStats } from '@/hooks/useEnhancedDatasetStats';
import { useQualityProgress } from '@/hooks/useQualityProgress';
import { projectQuery } from '@/lib/queries';
import { plural } from '@/lib/plural';
import { FilterHistogram } from '../../shared/FilterHistogram';
import { FilterRow, PanelContainer, Section } from '../../shared/PanelComponents';

type Stats = NonNullable<ReturnType<typeof useEnhancedDatasetStats>['data']>;

interface Metric {
  field: { [K in keyof Stats]-?: Stats[K] extends QualityBucket[] ? K : never }[keyof Stats];
  title: string;
  info: string;
  finding?: (share: string, bucket: string) => string;
  toFilter: (min: number, max: number) => Partial<ExploreFilters>;
}

// The quality charts, in the order they are shown.
const METRICS: Metric[] = [
  {
    field: 'quality_distribution',
    title: 'Overall quality',
    info: 'All measures below in one score, from 0 for poor to 1 for excellent. Choose bars to filter the images.',
    // "Good (0.5-0.7)" becomes "good"
    finding: (share, bucket) => `${share} checked images are ${bucket.split(' (')[0].toLowerCase()}`,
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
  },
  {
    field: 'green_histogram',
    title: 'Green',
    info: 'The average green of an image, from 0 to 1.',
    toFilter: (min, max) => ({ green_min: min, green_max: max }),
  },
  {
    field: 'blue_histogram',
    title: 'Blue',
    info: 'The average blue of an image, from 0 to 1.',
    toFilter: (min, max) => ({ blue_min: min, blue_max: max }),
  },
];

const issueName = (issue: string) => issue.replace(/_/g, ' ');
const LIST_CLASS = '-mx-4 -mb-2 sm:-mx-6';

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
    return <EmptyState title="No images yet">Add images to the project to see here which are blurry, dark or duplicates.</EmptyState>;
  }

  const charts = (metrics: Metric[]) =>
    metrics.map(({ field, ...metric }) => (
      <FilterHistogram key={field} {...metric} buckets={data[field]} onFilterUpdate={onFilterUpdate} prefersReducedMotion={prefersReducedMotion} />
    ));

  return (
    <PanelContainer>
      {(job.isProcessing || unchecked > 0 || failed > 0 || problem) && (
        <Section>
          <div className="mb-3 flex min-h-9 flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <p className="type-figure text-gray-900">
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
          {job.isProcessing ? (
            <div role="progressbar" aria-label="Images checked" aria-valuenow={Math.round(job.progressPct)} aria-valuemin={0} aria-valuemax={100}>
              <ProgressBar done={job.progressPct} total={100} />
            </div>
          ) : (
            <ProgressBar done={completed} total={data.total_images} />
          )}
          {failed > 0 && (
            <Remark tone="bad" className="mt-3">
              {plural(failed, 'image')} could not be checked.
            </Remark>
          )}
          {problem && (
            <Remark tone="bad" role="alert" className="mt-3">
              {problem}
            </Remark>
          )}
        </Section>
      )}

      {completed > 0 && (
        <>
          {issues.length > 0 && (
            <Section title="Problems found" info="Choose a problem to show its images.">
              <ul className={LIST_CLASS}>
                {issues.map(([issue, count]) => (
                  <FilterRow key={issue} onClick={() => onFilterUpdate({ issues: [issue] })}>
                    <span className="flex-1 truncate first-letter:uppercase">{issueName(issue)}</span>
                    <span className="type-figure">{count.toLocaleString()}</span>
                  </FilterRow>
                ))}
              </ul>
            </Section>
          )}
          {data.flagged_images.length > 0 && (
            <Section title="Worst images">
              <ul className={LIST_CLASS}>
                {data.flagged_images.slice(0, 5).map((image) => (
                  <FilterRow key={image.shared_image_id} onClick={() => onFilterUpdate({ image_uids: [image.shared_image_id] })}>
                    <span className="flex-1 truncate" title={image.filename}>
                      {image.filename}
                    </span>
                    <span className="max-w-[50%] truncate text-xs text-gray-600">{image.issues.map(issueName).join(', ')}</span>
                  </FilterRow>
                ))}
              </ul>
            </Section>
          )}
          {charts(METRICS)}
          {showsColors && charts(COLOR_METRICS)}
          <Section>
            <Button variant="outline" size="sm" onClick={() => setShowsColors(!showsColors)}>
              {showsColors ? 'Hide the colors' : 'Show red, green and blue'}
            </Button>
          </Section>
        </>
      )}
    </PanelContainer>
  );
}
