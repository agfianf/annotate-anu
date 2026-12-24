/** The README of a project: read by default, edited by owners and maintainers. */

import { useQueryClient } from '@tanstack/react-query';
import { useBlocker } from '@tanstack/react-router';
import { lazy, Suspense, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui/button';
import { BookOpen, Edit3 } from '@/components/ui/icons';
import { EmptyState } from '@/components/ui/PageState';
import { projectsApi, type ProjectDetail } from '@/lib/api-client';
import { getApiErrorMessage } from '@/lib/api-error';
import { projectQuery } from '@/lib/queries';
import ConfirmationModal from './ConfirmationModal';
import type { ProjectReadmeEditorHandle } from './ProjectReadmeEditor';
import ReadmeView from './ReadmeView';

// The editor is 270 KB compressed, so only editing loads it.
const ProjectReadmeEditor = lazy(() => import('./ProjectReadmeEditor'));

const DEFAULT_README = `# Project Overview

Welcome to this annotation project! This README provides important information for annotators.

## Annotation Guidelines

Describe the annotation guidelines here:

- **Object types**: What objects should be annotated?
- **Bounding boxes**: When to use bounding boxes
- **Polygons**: When to use polygon segmentation

## Label Definitions

| Label | Description | When to Use |
|-------|-------------|-------------|
| Example | Description | Guidelines |

## Additional Notes

Add any additional information that annotators should know.
`;

function TextSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading the README">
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
    <section className="surface overflow-hidden" aria-label="README">
      {(isEditing || (readme && canEdit)) && (
        <div className="flex items-center justify-end gap-2 border-b border-gray-100 px-5 py-2.5">
          {isEditing ? (
            <>
              <Button variant="ghost" size="sm" onClick={stopEditing} disabled={isSaving}>
                Cancel
              </Button>
              <Button size="sm" onClick={() => void save()} isLoading={isSaving}>
                Save README
              </Button>
            </>
          ) : (
            <Button variant="ghost" size="sm" onClick={() => setDraft(readme)}>
              <Edit3 />
              Edit
            </Button>
          )}
        </div>
      )}
      <div className="p-5 sm:p-6">
        {isEditing ? (
          <Suspense fallback={<TextSkeleton />}>
            <ProjectReadmeEditor
              ref={editorRef}
              markdown={draft}
              onChange={() => setIsChanged(true)}
              isEditing
            />
          </Suspense>
        ) : readme ? (
          <ReadmeView markdown={readme} />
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
      </div>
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
