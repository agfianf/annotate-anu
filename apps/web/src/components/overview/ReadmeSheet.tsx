/** The README at the side, to look something up without leaving the page. */

import { Link } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';
import { buttonVariants } from '@/components/ui/button-variants';
import { BookOpen, Edit2 } from '@/components/ui/icons';
import { EmptyState } from '@/components/ui/PageState';
import type { ProjectDetail } from '@/lib/api-client';
import { isMaintainer } from './panel';
import { SideSheet } from './SideSheet';

// The parser of markdown
const ReadmeView = lazy(() => import('@/components/ReadmeView'));

export function ReadmeSheet({ project, isOpen, onClose }: { project: ProjectDetail; isOpen: boolean; onClose: () => void }) {
  const readme = project.readme?.trim();
  const canEdit = isMaintainer(project.user_role);
  const editor = (children: React.ReactNode, className: string) => (
    <Link to="/dashboard/projects/$projectId" params={{ projectId: String(project.id) }} search={{ tab: 'readme' }} className={className}>
      {children}
    </Link>
  );
  return (
    <SideSheet
      isOpen={isOpen}
      onClose={onClose}
      label="README"
      title="README"
      badge={
        canEdit &&
        readme && (
          <div className="flex flex-1 justify-end">
            {editor(<><Edit2 />Edit</>, buttonVariants({ variant: 'outline', size: 'sm' }))}
          </div>
        )
      }
    >
      {readme ? (
        <div className="p-4 sm:p-6">
          {project.description && <p className="mb-4 text-sm text-gray-700">{project.description}</p>}
          <Suspense fallback={<div role="status" aria-label="Loading the README" className="skeleton h-5 w-64 max-w-full" />}>
            <ReadmeView markdown={readme} />
          </Suspense>
        </div>
      ) : (
        <EmptyState icon={BookOpen} title="No README yet" action={canEdit && editor('Write the README', buttonVariants())}>
          {canEdit ? 'Tell annotators what to mark and how. They find it here and on the overview.' : 'The project owner has not written any guidelines yet.'}
        </EmptyState>
      )}
    </SideSheet>
  );
}
