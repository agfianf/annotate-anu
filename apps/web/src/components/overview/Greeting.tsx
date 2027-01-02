/** "Hi Rina!", what matters most to her role, and the black button for it. */

import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import { useAuth } from '@/contexts/AuthContext';
import type { ProjectDetail } from '@/lib/api-client';
import { describeError } from '@/lib/api-error';
import { overviewJobsQuery, versionsNowQuery } from '@/lib/overview-client';
import { firstName, greetAnnotator, greetMaintainer, greetViewer, isGreetedByVersion, jobsOf, type Greeting as Words } from './jobs';
import { greetingClass } from './OverviewSkeleton';
import { isMaintainer } from './panel';

const statusOf = (error: unknown) => (error as { response?: { status?: number } } | null)?.response?.status;

export function Greeting({ project }: { project: ProjectDetail }) {
  const { user } = useAuth();
  const role = project.user_role;
  const isByVersion = isGreetedByVersion(role);
  const jobs = useQuery({ ...overviewJobsQuery(project.id), enabled: !isByVersion });
  const versions = useQuery({ ...versionsNowQuery(project.id), enabled: isByVersion });
  const source = isByVersion ? versions : jobs;

  let words: Words | undefined;
  // The other one can be in the cache for a panel, and is not what this role hears about
  if (isByVersion && versions.data) words = greetViewer(versions.data);
  else if (!isByVersion && jobs.data) words = (isMaintainer(role) ? greetMaintainer : greetAnnotator)(jobsOf(jobs.data.tasks), user?.id);
  // Somebody who is limited to some tasks may not see the versions
  else if (statusOf(source.error) === 403) words = { text: 'Here is the part of this project that is open to you.' };
  const failure = !words && source.isError ? `${isByVersion ? 'The versions' : 'The jobs'} could not be read. ${describeError(source.error)}` : undefined;
  const text = words?.text ?? failure;

  return (
    <section aria-label="Greeting" className={greetingClass}>
      <div className="min-w-0">
        <h2 className="type-title mb-0.5 truncate text-gray-900">{user ? `Hi ${firstName(user)}!` : 'Hi!'}</h2>
        <div role="status" className="h-10 text-sm text-gray-600 sm:h-5">
          {text ? (
            <p title={text} className="line-clamp-2 [overflow-wrap:anywhere] sm:line-clamp-1">
              {text}
            </p>
          ) : (
            <span aria-label="Loading" className="skeleton mt-1 block h-4 w-64 max-w-full" />
          )}
        </div>
      </div>
      {words?.next && (
        <Link to="/annotation" search={{ jobId: String(words.next.jobId) }} className={buttonVariants({ className: 'shrink-0' })}>
          {words.next.label}
        </Link>
      )}
      {failure && (
        <Button variant="outline" className="shrink-0" onClick={() => void source.refetch()} isLoading={source.isFetching}>
          Try again
        </Button>
      )}
    </section>
  );
}
