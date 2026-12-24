/** Creates a task from images, uploaded here or already in the file share, and opens its jobs. */

import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useState, type FormEvent } from 'react';
import toast from 'react-hot-toast';
import AssigneeDropdown from '@/components/AssigneeDropdown';
import SplitSelect from '@/components/table/SplitSelect';
import type { Split } from '@/components/table/types';
import { Button } from '@/components/ui/button';
import { ChevronRight, FolderOpen, Upload, X } from '@/components/ui/icons';
import { Modal } from '@/components/ui/Modal';
import { DropZone, FileExplorer, fileTreeKeys, shareApi, uploadImages, useFileSelectionStore, type UploadProgress, type UploadResult } from '@/features/file-explorer';
import type { ProjectDetail } from '@/lib/api-client';
import { describeError, getApiErrorMessage } from '@/lib/api-error';
import { taskFilePathsApi } from '@/lib/data-management-client';
import { plural } from '@/lib/format';
import { invalidateWork } from '@/lib/queries';
import { cn } from '@/lib/utils';

type Source = 'upload' | 'share';

const SOURCES: { id: Source; label: string; icon: typeof Upload }[] = [
  { id: 'upload', label: 'From this computer', icon: Upload },
  { id: 'share', label: 'From the file share', icon: FolderOpen },
];
/** The server takes this many images in one task. */
const MAX_IMAGES = 10_000;
const SHOWN_FILES = 100;

interface CreateTaskDialogProps {
  project: ProjectDetail;
  initialSplit: Split;
  suggestedName: string;
  onClose: () => void;
}

const formatSize = (bytes: number): string =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

const isSameFile = (a: File, b: File) =>
  a.name === b.name && a.size === b.size && a.lastModified === b.lastModified && a.webkitRelativePath === b.webkitRelativePath;

function ChosenFiles({ files, onRemove, onClear }: { files: File[]; onRemove: (file: File) => void; onClear: () => void }) {
  return (
    <div className="mt-3 rounded-lg border border-gray-200">
      <div className="flex items-center justify-between border-b border-gray-200 py-1 pl-3 pr-1 text-sm">
        <span className="font-medium text-gray-800">
          {plural(files.length, 'image')}, {formatSize(files.reduce((sum, file) => sum + file.size, 0))}
        </span>
        <Button variant="ghost" size="sm" onClick={onClear}>
          Remove all
        </Button>
      </div>
      <ul className="max-h-40 overflow-y-auto py-1 text-sm">
        {files.slice(0, SHOWN_FILES).map((file, index) => (
          <li key={`${file.name}-${index}`} className="flex items-center gap-2 py-0.5 pl-3 pr-1.5">
            <span className="min-w-0 flex-1 truncate text-gray-800">{file.name}</span>
            <span className="text-xs tabular-nums text-gray-600">{formatSize(file.size)}</span>
            <button
              type="button"
              onClick={() => onRemove(file)}
              aria-label={`Remove ${file.name}`}
              className="rounded p-1 text-gray-500 transition-colors hover:bg-gray-100 hover:text-red-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </li>
        ))}
        {files.length > SHOWN_FILES && (
          <li className="px-3 py-1 text-gray-600">and {(files.length - SHOWN_FILES).toLocaleString()} more</li>
        )}
      </ul>
    </div>
  );
}

export default function CreateTaskDialog({ project, initialSplit, suggestedName, onClose }: CreateTaskDialogProps) {
  const projectId = String(project.id);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [name, setName] = useState(suggestedName);
  const [source, setSource] = useState<Source>('upload');
  const [files, setFiles] = useState<File[]>([]);
  // Kept so that trying again after a failure does not upload the same images twice.
  const [uploaded, setUploaded] = useState<ReadonlyMap<File, string>>(new Map());
  const [assigneeId, setAssigneeId] = useState<string | null>(null);
  const [split, setSplit] = useState<Split>(initialSplit);
  const [description, setDescription] = useState('');
  const [chunkSize, setChunkSize] = useState('25');
  const [isShuffled, setIsShuffled] = useState(false);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refused, setRefused] = useState<UploadResult['failed']>([]);

  const selectedPaths = useFileSelectionStore((state) => state.selectedPaths);
  const clearSelection = useFileSelectionStore((state) => state.clearSelection);
  const selection = Array.from(selectedPaths).sort();
  // Folders are opened up by the server, so the number of images comes from there.
  const resolved = useQuery({
    queryKey: [...fileTreeKeys.all, 'resolve', selection],
    queryFn: () => shareApi.resolveSelection(selection),
    enabled: source === 'share' && selection.length > 0,
    placeholderData: keepPreviousData,
  });

  // The selection lives outside this dialog; start and leave with an empty one.
  useEffect(() => {
    clearSelection();
    return clearSelection;
  }, [clearSelection]);

  const sharePaths = selection.length > 0 ? (resolved.data ?? []) : [];
  const imageCount = source === 'upload' ? files.length : sharePaths.length;
  const imagesPerJob = Number(chunkSize);
  const isChunkValid = Number.isInteger(imagesPerJob) && imagesPerJob >= 1 && imagesPerJob <= 500;
  const jobCount = isChunkValid ? Math.ceil(imageCount / imagesPerJob) : 0;
  const isCounting = source === 'share' && resolved.isFetching;

  const addFiles = (added: File[]) => {
    setError(null);
    setFiles((current) => [...current, ...added.filter((file) => !current.some((other) => isSameFile(file, other)))]);
  };

  /** Upload what is not there yet. Returns nothing when some images failed and the user has to decide. */
  const upload = async (): Promise<string[] | null> => {
    const missing = files.filter((file) => !uploaded.has(file));
    if (missing.length === 0) return files.map((file) => uploaded.get(file)!);

    setProgress({ done: 0, total: missing.length });
    const folder = `uploads/project-${project.id}`;
    // A folder that exists already is reported as skipped, not as an error.
    await shareApi.createNestedDirectories('', folder);
    const result = await uploadImages(folder, missing, setProgress);
    setProgress(null);
    const all = new Map([...uploaded, ...result.paths]);
    setUploaded(all);
    void queryClient.invalidateQueries({ queryKey: fileTreeKeys.all });

    if (result.failed.length > 0) {
      setError(`${plural(result.failed.length, 'image')} could not be uploaded. Create the task again to retry, or remove ${result.failed.length === 1 ? 'it' : 'them'} from the list.`);
      setRefused(result.failed);
      return null;
    }
    return files.map((file) => all.get(file)!);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return setError('Give the task a name.');
    if (imageCount === 0) return setError('Add at least one image. A task is made of images.');
    if (imageCount > MAX_IMAGES) {
      return setError(`A task takes up to ${MAX_IMAGES.toLocaleString()} images. Split these over several tasks.`);
    }
    if (!isChunkValid) return setError('Images per job must be a number from 1 to 500.');

    setError(null);
    setRefused([]);
    setIsCreating(true);
    try {
      const paths = source === 'upload' ? await upload() : sharePaths;
      if (!paths) return;
      const result = await taskFilePathsApi.createWithFilePaths(projectId, {
        name: name.trim(),
        description: description.trim() || undefined,
        assignee_id: assigneeId ?? undefined,
        split: split ?? undefined,
        chunk_size: imagesPerJob,
        distribution_order: isShuffled ? 'random' : 'sequential',
        file_paths: paths,
      });
      if (result.duplicate_count > 0) {
        toast.error(`${plural(result.duplicate_count, 'image')} could not be read and are not in the task.`);
      }
      toast.success(`Task created with ${plural(result.jobs.length, 'job')}`);
      invalidateWork(queryClient, projectId);
      onClose();
      void navigate({
        to: '/dashboard/projects/$projectId/tasks/$taskId',
        params: { projectId, taskId: String(result.task.id) },
      });
    } catch (err) {
      setError(getApiErrorMessage(err, 'The task could not be created.'));
    } finally {
      setProgress(null);
      setIsCreating(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="New task"
      description={`In ${project.name}`}
      maxWidth="3xl"
      blocking={isCreating}
      footer={
        <>
          <p className="mr-auto text-sm text-gray-700" aria-live="polite">
            {progress
              ? `Uploading ${progress.done.toLocaleString()} of ${plural(progress.total, 'image')}`
              : isCounting
                ? 'Counting the images'
                : imageCount > 0 && isChunkValid
                  ? `${plural(imageCount, 'image')} in ${plural(jobCount, 'job')}`
                  : 'No images yet'}
          </p>
          <Button variant="ghost" onClick={onClose} disabled={isCreating}>
            Cancel
          </Button>
          <Button type="submit" form="new-task" isLoading={isCreating} disabled={isCounting}>
            Create task
          </Button>
        </>
      }
    >
      <form id="new-task" onSubmit={handleSubmit} noValidate>
        <fieldset disabled={isCreating} className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-[1fr_14rem]">
            <div>
              <label htmlFor="task-name" className="mb-1.5 block text-sm font-medium text-gray-800">
                Name
              </label>
              <input
                id="task-name"
                className="field"
                maxLength={255}
                value={name}
                onChange={(event) => setName(event.target.value)}
                onFocus={(event) => event.target.select()}
                autoFocus
              />
            </div>
            <div>
              <span className="mb-1.5 block text-sm font-medium text-gray-800">Assign to</span>
              <AssigneeDropdown
                projectId={projectId}
                addMember="new-tab"
                value={assigneeId}
                onChange={setAssigneeId}
                placeholder="Nobody yet"
                noneLabel="Nobody yet"
                label="Assign to"
              />
            </div>
          </div>

          <div>
            <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2">
              <span className="text-sm font-medium text-gray-800">Images</span>
              <div className="flex rounded-lg bg-tint/5 p-0.5 dark:bg-canvas" role="group" aria-label="Where the images are">
                {SOURCES.map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={source === id}
                    onClick={() => {
                      setSource(id);
                      setError(null);
                      setRefused([]);
                    }}
                    className={cn(
                      'flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
                      source === id ? 'bg-white dark:bg-gray-200 text-brand-700 shadow-sm' : 'text-gray-600 hover:text-gray-900'
                    )}
                  >
                    <Icon className="h-4 w-4" />
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {source === 'upload' ? (
              <>
                <DropZone onFilesAdded={addFiles} isCompact={files.length > 0} />
                {files.length > 0 && (
                  <ChosenFiles
                    files={files}
                    onRemove={(file) => setFiles((current) => current.filter((other) => other !== file))}
                    onClear={() => setFiles([])}
                  />
                )}
              </>
            ) : (
              <>
                <FileExplorer className="h-80" />
                {resolved.error && (
                  <p role="alert" className="mt-2 text-sm text-red-700">
                    The images in your selection could not be counted. {describeError(resolved.error)}{' '}
                    <button type="button" className="font-medium underline" onClick={() => void resolved.refetch()}>
                      Try again
                    </button>
                  </p>
                )}
              </>
            )}
          </div>

          <details className="group rounded-lg border border-gray-200">
            <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-medium text-gray-800 hover:bg-gray-50 [&::-webkit-details-marker]:hidden">
              <ChevronRight className="h-4 w-4 text-gray-500 transition-transform group-open:rotate-90 motion-reduce:transition-none" />
              More options
              <span className="font-normal text-gray-600 group-open:hidden">
                {isChunkValid && `${imagesPerJob} images per job, `}
                {isShuffled ? 'shuffled, ' : ''}
                {split ? `split: ${split}` : 'no split'}
              </span>
            </summary>
            <div className="grid gap-4 border-t border-gray-200 p-4 sm:grid-cols-3">
              <div>
                <label htmlFor="task-chunk" className="mb-1.5 block text-sm font-medium text-gray-800">
                  Images per job
                </label>
                <input
                  id="task-chunk"
                  type="number"
                  min={1}
                  max={500}
                  className="field"
                  value={chunkSize}
                  onChange={(event) => setChunkSize(event.target.value)}
                  aria-invalid={!isChunkValid || undefined}
                />
              </div>
              <div>
                <span className="mb-1.5 block text-sm font-medium text-gray-800">Dataset split</span>
                <SplitSelect value={split} onChange={setSplit} label="Dataset split" />
              </div>
              <label className="flex items-center gap-2 self-end pb-2.5 text-sm text-gray-800">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-brand-600"
                  checked={isShuffled}
                  onChange={(event) => setIsShuffled(event.target.checked)}
                />
                Shuffle images over the jobs
              </label>
              <div className="sm:col-span-3">
                <label htmlFor="task-description" className="mb-1.5 block text-sm font-medium text-gray-800">
                  Description
                </label>
                <textarea
                  id="task-description"
                  className="field resize-none"
                  rows={2}
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                />
              </div>
            </div>
          </details>
          {error && (
            <div role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              <p>{error}</p>
              {refused.length > 0 && (
                <ul className="mt-1 max-h-32 overflow-y-auto">
                  {refused.map(({ name, reason }, index) => (
                    <li key={index}>
                      {name}: {reason}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </fieldset>
      </form>
    </Modal>
  );
}
