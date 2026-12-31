/** The one thing to do now, with the only black button of the page. */

import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { ProjectShape } from '@/components/projects/ProjectShape';
import { buttonVariants } from '@/components/ui/button-variants';
import { Panel } from '@/components/ui/Panel';
import type { Job } from '@/lib/api-client';
import { formatRelativeTime, plural } from '@/lib/format';
import { jobName, nextStep, type WorkItem } from '@/lib/my-work';
import { isReturned } from '@/lib/status';
import { reviewPlace, workPlace } from './home';
import { PanelError, type Failed } from './parts';

interface NextPanelProps {
  /** Missing while it loads. */
  next: { step: 'work' | 'review'; item: WorkItem } | { step: 'none' } | undefined;
  /** Set when the jobs could not be read. */
  failed?: Failed;
  /** Where somebody without a job can look for one. */
  project?: { id: number; name: string; changedAt: string; canManage: boolean };
}

const imagesLeft = ({ total_images, annotated_images }: Job) => {
  const left = total_images - annotated_images;
  if (total_images === 0) return 'no images yet';
  return left > 0 ? `${plural(left, 'image')} left` : 'every image has annotations';
};

const buttonClass = buttonVariants();
const NOTHING = 'No open job is assigned to you';

function Body({ id, name, detail, title, children, action }: { id?: number; name?: string; detail?: string; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <>
      {id !== undefined && (
        <div className="mb-5 flex w-full items-center gap-4">
          <ProjectShape id={id} className="size-14 shrink-0" />
          <div className="min-w-0">
            <p title={name} className="type-name truncate text-gray-900">
              {name}
            </p>
            <p title={detail} className="truncate text-xs text-gray-600">
              {detail}
            </p>
          </div>
        </div>
      )}
      <h3 title={title} className="type-title line-clamp-3 text-gray-900 [overflow-wrap:anywhere]">
        {title}
      </h3>
      {children}
      {action && <div className="mt-auto pt-5">{action}</div>}
    </>
  );
}

const Text = ({ children }: { children: ReactNode }) => (
  <p className="mt-1.5 text-sm text-gray-900 [overflow-wrap:anywhere]">
    {children}
  </p>
);

function Content({ next, project }: Pick<NextPanelProps, 'next' | 'project'>) {
  if (!next) {
    return (
      <div role="status" aria-label="Loading" className="flex w-full flex-1 flex-col">
        <div className="mb-5 flex items-center gap-4">
          <div className="skeleton size-14 shrink-0" />
          <div className="flex-1 space-y-2">
            <div className="skeleton h-4 w-32" />
            <div className="skeleton h-3 w-40" />
          </div>
        </div>
        <div className="skeleton h-7 w-64 max-w-full" />
        <div className="mt-auto pt-5">
          <div className="skeleton h-9 w-28" />
        </div>
      </div>
    );
  }
  if (next.step === 'none') {
    if (!project) return <Body title={NOTHING} />;
    return (
      <Body
        id={project.id}
        name={project.name}
        detail={`Changed ${formatRelativeTime(project.changedAt)}`}
        title={NOTHING}
        action={
          <Link to="/dashboard/projects/$projectId" params={{ projectId: String(project.id) }} search={{ tab: 'tasks' }} className={buttonClass}>
            See the tasks
          </Link>
        }
      >
        <Text>{project.canManage ? 'Its tasks show which jobs nobody has yet.' : 'Whoever manages a project can give you one.'}</Text>
      </Body>
    );
  }
  const { job, task, project: home } = next.item;
  if (next.step === 'review') {
    const person = job.assignee?.full_name || job.assignee?.username;
    return (
      <Body
        id={home.id}
        name={home.name}
        detail={person ? `${jobName(job)}, ${person}` : jobName(job)}
        title={`${task.name} is ready for review`}
        action={
          <Link {...reviewPlace(next.item)} className={buttonClass}>
            Review job {job.id}
          </Link>
        }
      >
        <Text>{NOTHING}.</Text>
      </Body>
    );
  }
  const isBack = isReturned(job);
  return (
    <Body
      id={home.id}
      name={home.name}
      detail={`${jobName(job)}, ${imagesLeft(job)}`}
      title={isBack ? `${task.name} came back` : task.name}
      action={
        <Link {...workPlace(next.item)} className={buttonClass}>
          {nextStep(job)} job {job.id}
        </Link>
      }
    >
      {isBack && <Text>Reviewer: “{job.rejection_reason}”</Text>}
    </Body>
  );
}

export function NextPanel({ next, failed, project, className }: NextPanelProps & { className?: string }) {
  return (
    <Panel id="next-heading" title="Next" className={`flex flex-col ${className ?? ''}`}>
      {failed ? (
        <PanelError title="Could not load your jobs" query={failed} />
      ) : (
        <div className="flex min-h-[244px] flex-1 flex-col items-start p-4 sm:px-6 sm:pb-6 sm:pt-5">
          <Content next={next} project={project} />
        </div>
      )}
    </Panel>
  );
}
