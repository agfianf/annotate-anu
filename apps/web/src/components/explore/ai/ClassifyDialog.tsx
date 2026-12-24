/** Lets a classification model sort the selected images, and turns its answers into tags. */

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/Modal';
import { getApiErrorMessage } from '@/lib/api-error';
import { getBatchClassificationProgress, startBatchClassification } from '@/lib/classification-client';
import { tagCategoriesApi } from '@/lib/data-management-client';
import { plural } from '@/lib/format';
import type { AvailableModel } from '@/types/byom';
import { ModelSelect, NoModel, RunError, RunProgress } from './AiDialogParts';
import { LabelMapping } from './LabelMapping';
import { useLabelMapping } from './useLabelMapping';

const POLL_EVERY = 2000;

interface ClassifyDialogProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: number;
  selectedImageIds: string[];
  availableModels: AvailableModel[];
}

interface Job {
  id: string;
  total: number;
}

/** The job runs on the server, so it is followed here, where closing the dialog does not end it. */
export function ClassifyDialog({ isOpen, ...props }: ClassifyDialogProps) {
  const queryClient = useQueryClient();
  const [job, setJob] = useState<Job | null>(null);
  const { data: progress } = useQuery({
    queryKey: ['batch-classification', job?.id],
    queryFn: () => getBatchClassificationProgress(job!.id),
    enabled: !!job,
    staleTime: 0,
    refetchInterval: (query) => (['completed', 'failed'].includes(query.state.data?.status ?? '') ? false : POLL_EVERY),
  });
  const { processed = 0, failed = 0 } = progress ?? {};
  // The API calls a job completed even when every image in it failed.
  const status = !job ? undefined : progress?.status === 'completed' && processed === 0 && failed > 0 ? 'failed' : (progress?.status ?? 'running');

  useEffect(() => {
    if (status === 'completed') {
      toast.success(`${plural(processed, 'image')} classified${failed ? `, ${failed.toLocaleString()} failed` : ''}`);
      for (const queryKey of [['tags'], ['tag-categories'], ['project-explore-infinite']]) {
        queryClient.invalidateQueries({ queryKey });
      }
    } else if (status === 'failed') {
      toast.error('The classification failed');
    }
    // Once for each outcome of a job, not for each count that comes in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, job?.id]);

  const isRunning = !!job && status !== 'completed' && status !== 'failed';
  const close = () => {
    if (!isRunning) setJob(null);
    props.onClose();
  };

  if (!isOpen) return null;
  if (!job) return <Settings {...props} onStarted={setJob} />;
  return (
    <Modal
      isOpen
      onClose={close}
      title="Classify images"
      description={isRunning ? 'You can close this window. The work goes on and a message tells when it is done.' : undefined}
      maxWidth="xl"
      footer={
        <>
          {status === 'failed' && (
            <Button variant="outline" onClick={() => setJob(null)}>
              Back to the settings
            </Button>
          )}
          <Button onClick={close}>{isRunning ? 'Close' : 'Done'}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <RunProgress label={isRunning ? 'Classifying' : status === 'completed' ? 'Classified' : 'Stopped'} done={processed} total={progress?.total || job.total} failed={failed} />
        {status === 'failed' && <RunError>{progress?.error || 'No image could be classified. The log of the worker says why.'}</RunError>}
      </div>
    </Modal>
  );
}

function Settings({ onClose, projectId, selectedImageIds, availableModels, onStarted }: Omit<ClassifyDialogProps, 'isOpen'> & { onStarted: (job: Job) => void }) {
  const models = availableModels.filter((model) => model.capabilities?.supports_classification);
  const [modelId, setModelId] = useState(models[0]?.id ?? '');
  const model = models.find(({ id }) => id === modelId) ?? models[0];

  if (!model) {
    return (
      <Modal isOpen onClose={onClose} title="Classify images" maxWidth="xl">
        <NoModel title="No model can classify images">Register a classification model first, or a classifier with made-up results to try this out.</NoModel>
      </Modal>
    );
  }
  return (
    <ModelSettings key={model.id} model={model} models={models} onModelChange={setModelId} onClose={onClose} projectId={projectId} selectedImageIds={selectedImageIds} onStarted={onStarted} />
  );
}

interface ModelSettingsProps extends Omit<ClassifyDialogProps, 'isOpen' | 'availableModels'> {
  model: AvailableModel;
  models: AvailableModel[];
  onModelChange: (id: string) => void;
  onStarted: (job: Job) => void;
}

/** Keyed by model: the classes belong to it, and so does what they are mapped to. */
function ModelSettings({ model, models, onModelChange, onClose, projectId, selectedImageIds, onStarted }: ModelSettingsProps) {
  const classes = model.capabilities?.classes ?? [];
  const mapping = useLabelMapping(classes);
  const [createTags, setCreateTags] = useState(true);
  const [isStarting, setIsStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { data: categories = [] } = useQuery({
    queryKey: ['tag-categories', String(projectId)],
    queryFn: () => tagCategoriesApi.list(projectId, { include_tags: true }),
  });

  const start = async () => {
    setIsStarting(true);
    setError(null);
    try {
      const { job_id, total } = await startBatchClassification({
        projectId,
        modelId: model.id,
        imageIds: selectedImageIds,
        createTags,
        labelMappingConfig: createTags ? mapping.config() : undefined,
      });
      onStarted({ id: job_id, total });
    } catch (failure) {
      setError(getApiErrorMessage(failure, 'The classification could not be started.'));
      setIsStarting(false);
    }
  };

  const problem = createTags ? mapping.problem : undefined;
  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Classify images"
      description={`A model gives each of ${plural(selectedImageIds.length, 'image')} one class.`}
      maxWidth="xl"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={start} disabled={!!problem} title={problem} isLoading={isStarting}>
            Classify {plural(selectedImageIds.length, 'image')}
          </Button>
        </>
      }
    >
      <div className="even-borders space-y-5">
        <div>
          <ModelSelect models={models} value={model.id} onChange={onModelChange} disabled={isStarting} />
          {classes.length > 0 && (
            <p className="mt-1.5 text-sm text-gray-600">
              Classes: {classes.slice(0, 5).join(', ')}
              {classes.length > 5 && ` and ${classes.length - 5} more`}
            </p>
          )}
        </div>
        <label className="flex items-center gap-2.5 text-sm text-gray-800">
          <input type="checkbox" checked={createTags} onChange={(event) => setCreateTags(event.target.checked)} className="h-4 w-4 accent-brand-600" />
          Add the class to each image as a tag
        </label>
        {createTags && classes.length > 0 && (
          <details className="rounded-lg border border-gray-300">
            <summary className="cursor-pointer rounded-lg px-4 py-3 text-sm font-medium text-gray-900 hover:bg-gray-50">
              Tag names
              <span className="ml-2 font-normal text-gray-600">{mapping.problem ?? 'Same as the classes, unless you change them'}</span>
            </summary>
            <div className="border-t border-gray-200 p-4">
              <LabelMapping mapping={mapping} categories={categories} />
            </div>
          </details>
        )}
        {error && <RunError>{error}</RunError>}
      </div>
    </Modal>
  );
}
