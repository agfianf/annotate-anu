/** The README of a project: read by default, edited by owners and maintainers. */

import { useQueryClient } from '@tanstack/react-query';
import { useBlocker } from '@tanstack/react-router';
import { lazy, Suspense, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui/button';
import { BookOpen } from '@/components/ui/icons';
import { EmptyState } from '@/components/ui/PageState';
import { projectsApi, type ProjectDetail } from '@/lib/api-client';
import { getApiErrorMessage } from '@/lib/api-error';
import { projectQuery } from '@/lib/queries';
import { cn } from '@/lib/utils';
import ConfirmationModal from './ConfirmationModal';
import type { ProjectReadmeEditorHandle } from './ProjectReadmeEditor';
import ReadmeView from './ReadmeView';

// The editor is 270 KB compressed, so only editing loads it.
const ProjectReadmeEditor = lazy(() => import('./ProjectReadmeEditor'));

const DEFAULT_README = `# About this project

What the images show, and what the labels are for.

## What to mark

- **Objects**: which ones to mark, and which to leave out
- **Boxes**: when a box is enough
- **Polygons**: when to draw the outline

## Labels

| Label | What it is | When to use it |
|-------|------------|----------------|
| Example | Description | Rule |

## Good to know

Anything else people should know before they start.
`;

function TextSkeleton() {
  return (
    <div className="flex-1 space-y-4 p-4 sm:p-6" role="status" aria-label="Loading the README">
      <div className="skeleton h-8 w-1/3" />
      <div className="skeleton h-4 w-full max-w-prose" />
      <div className="skeleton h-4 w-4/5 max-w-prose" />
      <div className="skeleton h-4 w-3/5 max-w-prose" />
    </div>
  );
}

export default function ProjectReadmeTab({ project }: { project: ProjectDetail }) {
  const queryClient = useQueryClient();
  const editorRef = useRef<ProjectReadmeEditorHandle>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [isChanged, setIsChanged] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const isEditing = draft !== null;
  const canEdit = project.user_role === 'owner' || project.user_role === 'maintainer';
  const readme = project.readme?.trim() ? project.readme : null;

  // Leaving the tab used to drop the text without a word.
  const blocker = useBlocker({
    shouldBlockFn: () => isEditing && isChanged,
    enableBeforeUnload: () => isEditing && isChanged,
    withResolver: true,
  });

  const stopEditing = () => {
    setDraft(null);
    setIsChanged(false);
  };

  const save = async () => {
    setIsSaving(true);
    try {
      const markdown = editorRef.current?.getMarkdown() ?? draft ?? '';
      await projectsApi.update(project.id, { readme: markdown });
      queryClient.setQueryData(projectQuery(project.id).queryKey, { ...project, readme: markdown });
      stopEditing();
      toast.success('README saved');
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'The README could not be saved. Your text is still here.'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <section aria-label="README">
      {isEditing ? (
        // Up to the edges of the page, whose padding ends here
        <div className={cn('-mx-4 -mb-4 flex flex-col shadow-[-1px_0_var(--rule),1px_0_var(--rule)] sm:-mx-6 sm:-mb-6', project.description ? 'min-h-[calc(100dvh-93px)] border-t border-rule' : '-mt-4 min-h-[calc(100dvh-69px)] sm:-mt-6')}>
          <Suspense fallback={<TextSkeleton />}>
            <ProjectReadmeEditor ref={editorRef} markdown={draft} onChange={() => setIsChanged(true)} />
          </Suspense>
          <div className="sticky bottom-0 z-20 mt-auto flex min-h-[60px] shrink-0 items-center justify-end gap-2 border-t border-rule bg-white px-4 py-2 sm:px-6">
            <Button variant="ghost" onClick={stopEditing} disabled={isSaving}>
              Cancel
            </Button>
            <Button onClick={() => void save()} isLoading={isSaving}>
              Save README
            </Button>
          </div>
        </div>
      ) : readme ? (
        <ReadmeView
          markdown={readme}
          isPage
          action={
            canEdit && (
              <Button variant="outline" onClick={() => setDraft(readme)}>
                Edit
              </Button>
            )
          }
        />
      ) : (
        <EmptyState
          icon={BookOpen}
          title="No README yet"
          action={canEdit && <Button onClick={() => setDraft(DEFAULT_README)}>Write the README</Button>}
        >
          {canEdit
            ? 'Tell annotators what to mark and how. The README opens first once it exists.'
            : 'The project owner has not written any guidelines yet.'}
        </EmptyState>
      )}
      <ConfirmationModal
        isOpen={blocker.status === 'blocked'}
        onClose={() => blocker.reset?.()}
        onConfirm={() => blocker.proceed?.()}
        title="Leave without saving?"
        message="Your changes to the README are lost."
        confirmText="Leave"
        cancelText="Keep editing"
        isDangerous
      />
    </section>
  );
}
