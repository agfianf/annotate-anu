/**
 * Asks a vision language model what is in each selected image and shows the answers as tags.
 * Nothing is saved until the person has looked at them.
 */

import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/Modal';
import { readTags, toTags } from '@/lib/ai-tags';
import { describeError, getApiErrorMessage, takesNoMoreRequests } from '@/lib/api-error';
import { byomClient } from '@/lib/byom-client';
import { getAbsoluteThumbnailUrl, projectImagesApi, sharedImagesApi, tagsApi } from '@/lib/data-management-client';
import { plural } from '@/lib/format';
import { fetchImageAsBlob } from '@/lib/image-fetch';
import { MoondreamClient } from '@/lib/moondream-client';
import { answersQuestions } from '@/lib/vision-models';
import type { AvailableModel } from '@/types/byom';
import { ModelSelect, NoModel, RunError, RunProgress } from './AiDialogParts';

const LIST_ALL = 'List all visible objects, features, and characteristics of this image. Return the result as a JSON array of strings.';
/** Between two questions, to stay under the limits of hosted models. */
const PAUSE = 500;

interface AiTagDialogProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: number;
  selectedImageIds: string[];
  availableModels: AvailableModel[];
}

interface Run {
  state: 'asking' | 'review' | 'saving';
  done: number;
  failed: number;
  /** Why the last question failed. */
  reason?: string;
  /** Tag name, and the images it was seen in. */
  found: Map<string, string[]>;
}

/** Moondream is asked from here, every other model by the server, which keeps its key. */
async function askForTags(model: AvailableModel, image: File, question: string): Promise<string[]> {
  if (model.provider !== 'moondream') return toTags((await byomClient.query(model.id, image, question)).answers);
  const client = new MoondreamClient({ baseUrl: model.endpoint_url, apiKey: model.auth_token });
  return readTags((await client.query({ image, question: question || LIST_ALL })).answer);
}

export function AiTagDialog({ isOpen, onClose, ...props }: AiTagDialogProps) {
  // Mounted anew each time it opens, so nothing of the last run is left.
  return isOpen ? <OpenDialog onClose={onClose} {...props} /> : null;
}

function OpenDialog({ onClose, projectId, selectedImageIds, availableModels }: Omit<AiTagDialogProps, 'isOpen'>) {
  const queryClient = useQueryClient();
  const models = availableModels.filter(answersQuestions);
  const [modelId, setModelId] = useState(models[0]?.id ?? '');
  const [question, setQuestion] = useState('');
  const [skipTagged, setSkipTagged] = useState(false);
  const [run, setRun] = useState<Run | null>(null);
  const [dropped, setDropped] = useState<ReadonlySet<string>>(new Set());
  const [saveError, setSaveError] = useState<string | null>(null);
  const isStopped = useRef(false);

  const model = models.find(({ id }) => id === modelId) ?? models[0];
  const kept = run ? [...run.found.keys()].filter((name) => !dropped.has(name)) : [];
  const isBusy = run?.state === 'asking' || run?.state === 'saving';

  const ask = async () => {
    if (!model) return;
    isStopped.current = false;
    setSaveError(null);
    setDropped(new Set());
    const current: Run = { state: 'asking', done: 0, failed: 0, found: new Map() };
    setRun({ ...current });

    for (const [index, imageId] of selectedImageIds.entries()) {
      if (isStopped.current) break;
      try {
        const image = await sharedImagesApi.get(imageId);
        if (!skipTagged || image.tags.length === 0) {
          const url = getAbsoluteThumbnailUrl(image.thumbnail_url);
          if (!url) throw new Error('The image has no preview.');
          const blob = await fetchImageAsBlob(url);
          const tags = await askForTags(model, new File([blob], image.filename, { type: blob.type }), question.trim());
          for (const name of tags) current.found.set(name, [...(current.found.get(name) ?? []), imageId]);
          if (index < selectedImageIds.length - 1) await new Promise((resolve) => setTimeout(resolve, PAUSE));
        }
      } catch (error) {
        current.failed += 1;
        current.reason = describeError(error);
        // The server has waited already as long as it makes sense to
        if (takesNoMoreRequests(error)) isStopped.current = true;
      }
      current.done += 1;
      setRun({ ...current });
    }
    setRun({ ...current, state: 'review' });
  };

  const save = async () => {
    if (!run) return;
    setRun({ ...run, state: 'saving' });
    setSaveError(null);
    try {
      const existing = new Map((await tagsApi.list(projectId)).map((tag) => [tag.name.toLowerCase(), tag.id]));
      for (const name of kept) {
        const tagId = existing.get(name) ?? (await tagsApi.create(projectId, { name })).id;
        await projectImagesApi.bulkTag(projectId, run.found.get(name) ?? [], [tagId]);
      }
      toast.success(`${plural(kept.length, 'tag')} added`);
      onClose();
    } catch (error) {
      setSaveError(getApiErrorMessage(error, 'The tags could not be saved.'));
      setRun({ ...run, state: 'review' });
    } finally {
      queryClient.invalidateQueries({ queryKey: ['tags'] });
      queryClient.invalidateQueries({ queryKey: ['tag-categories'] });
      queryClient.invalidateQueries({ queryKey: ['project-explore-infinite'] });
    }
  };

  const close = () => {
    isStopped.current = true;
    onClose();
  };

  const footer = model && (
    <>
      <Button variant="outline" onClick={close} disabled={run?.state === 'saving'}>
        Cancel
      </Button>
      {run?.state === 'asking' ? (
        <Button variant="outline" onClick={() => { isStopped.current = true; }}>
          Stop and see the tags
        </Button>
      ) : run && run.found.size > 0 ? (
        <Button onClick={save} disabled={kept.length === 0} isLoading={run.state === 'saving'}>
          Add {plural(kept.length, 'tag')}
        </Button>
      ) : (
        <Button onClick={ask}>
          {run ? 'Ask again' : 'Find tags'}
        </Button>
      )}
    </>
  );

  return (
    <Modal
      isOpen
      onClose={close}
      title="Tag with AI"
      description={`A model says what it sees in ${plural(selectedImageIds.length, 'image')}. You choose which tags to keep.`}
      blocking={run?.state === 'saving'}
      maxWidth="xl"
      footer={footer}
    >
      {!model ? (
        <NoModel title="No model can answer questions about images">Register a vision LLM or a Moondream model first.</NoModel>
      ) : (
        <div className="space-y-5">
          <ModelSelect models={models} value={model.id} onChange={setModelId} disabled={isBusy} />
          <label className="block text-sm font-medium text-gray-800">
            Question
            <input
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              disabled={isBusy}
              maxLength={2000}
              placeholder="Which animals are in this image?"
              aria-describedby="question-note"
              className="field mt-1.5 font-normal"
            />
            <span id="question-note" className="mt-1.5 block font-normal text-gray-600">
              Optional. Without one, the model lists everything it sees.
            </span>
          </label>
          <label className="flex items-center gap-2.5 text-sm text-gray-800">
            <input type="checkbox" checked={skipTagged} onChange={(event) => setSkipTagged(event.target.checked)} disabled={isBusy} className="h-4 w-4 accent-emerald-600" />
            Skip images that have tags already
          </label>

          {run && (
            <RunProgress label={run.state === 'asking' ? 'Asking the model' : 'Images looked at'} done={run.done} total={selectedImageIds.length} failed={run.failed} />
          )}
          {run?.reason && run.state !== 'asking' && <RunError>{run.reason}</RunError>}
          {run?.state === 'review' && run.found.size === 0 && !run.reason && (
            <p className="text-sm text-gray-700">The model named nothing in these images. Try another question.</p>
          )}
          {run && run.found.size > 0 && (
            <fieldset disabled={run.state === 'saving'}>
              <legend className="text-sm font-medium text-gray-800">Tags found</legend>
              <ul className="mt-2 flex max-h-52 flex-wrap gap-1.5 overflow-y-auto">
                {[...run.found].map(([name, imageIds]) => (
                  <li key={name}>
                    <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-gray-300 px-2 py-1 text-sm text-gray-800 has-checked:border-emerald-600 has-checked:bg-emerald-50">
                      <input
                        type="checkbox"
                        checked={!dropped.has(name)}
                        onChange={() =>
                          setDropped((previous) => {
                            const next = new Set(previous);
                            if (!next.delete(name)) next.add(name);
                            return next;
                          })
                        }
                        className="h-3.5 w-3.5 accent-emerald-600"
                      />
                      {name}
                      <span className="tabular-nums text-gray-600">{imageIds.length}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
          )}
          {saveError && <RunError>{saveError}</RunError>}
        </div>
      )}
    </Modal>
  );
}
