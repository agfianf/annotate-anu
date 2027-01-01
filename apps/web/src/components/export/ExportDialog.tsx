/** Exports images and annotations: the choices and what they add up to on one screen, then the download. */

import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { Radio } from '@/components/auto-label/Radio';
import { Button } from '@/components/ui/button';
import { Choice } from '@/components/ui/Choice';
import { CheckCircle, Download, Loader2 } from '@/components/ui/icons';
import { Modal } from '@/components/ui/Modal';
import { ErrorState } from '@/components/ui/PageState';
import { TextField } from '@/components/ui/TextField';
import { Remark } from '@/components/versions/Remark';
import { describeError } from '@/lib/api-error';
import { downloadExportArtifact, exportsApi, formatFileSize } from '@/lib/export-client';
import { plural } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { ExportCreate, ExportMode, ExportOutputFormat, FilterSnapshot, ModeOptions } from '@/types/export';
import { ClassificationMappingUI } from './ClassificationMappingUI';
import { ToggleChip } from './ToggleChip';

export interface ExportScope {
  id: string;
  label: string;
  filters: FilterSnapshot;
}

interface ExportDialogProps {
  projectId: number | string;
  /** The sets of images on offer. The first one is chosen. */
  scopes: ExportScope[];
  onClose: () => void;
}

const MODES: {
  id: ExportMode;
  title: string;
  detail: string;
  formats: { id: ExportOutputFormat; label: string }[];
}[] = [
  {
    id: 'detection',
    title: 'Boxes',
    detail: 'For object detection',
    formats: [
      { id: 'coco_json', label: 'COCO JSON' },
      { id: 'yolo_detect', label: 'YOLO11 detection' },
    ],
  },
  {
    id: 'segmentation',
    title: 'Outlines',
    detail: 'For segmentation',
    formats: [
      { id: 'coco_json', label: 'COCO JSON' },
      { id: 'yolo_seg', label: 'YOLO11 segmentation' },
      { id: 'yolo_detect', label: 'YOLO11 detection (boxes)' },
    ],
  },
  {
    id: 'classification',
    title: 'Tags as classes',
    detail: 'For classification',
    formats: [
      { id: 'manifest_csv', label: 'CSV list' },
      { id: 'image_folder', label: 'One folder per class' },
    ],
  },
];

/** AI models draw outlines, whose boxes are exact: leaving them out would quietly drop most of the work. */
const DEFAULT_OPTIONS: Partial<Record<ExportCreate['export_mode'], ModeOptions>> = {
  detection: { include_bbox_from_segmentation: true },
};

const EMPTY: ExportCreate = {
  export_mode: 'detection',
  output_format: 'coco_json',
  include_images: false,
  filter_snapshot: {},
  mode_options: DEFAULT_OPTIONS.detection,
  version_mode: 'latest',
};

/** The dialog is parts with a line between them. */
const part = 'px-6 py-4';

function isComplete({ export_mode, classification_config: mapping }: ExportCreate) {
  if (export_mode !== 'classification') return true;
  if (mapping?.mode === 'categorized') return !!mapping.category_id;
  return Object.keys(mapping?.class_mapping ?? {}).length > 0;
}

export function ExportDialog({ projectId, scopes, onClose }: ExportDialogProps) {
  const queryClient = useQueryClient();
  const [config, setConfig] = useState(EMPTY);
  const [scopeId, setScopeId] = useState(scopes[0].id);
  const [message, setMessage] = useState('');
  const [exportId, setExportId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  const scope = scopes.find(({ id }) => id === scopeId) ?? scopes[0];
  const request = { ...config, filter_snapshot: scope.filters };
  const mode = MODES.find(({ id }) => id === config.export_mode)!;
  const preview = useQuery({
    queryKey: ['export-preview', String(projectId), request],
    queryFn: () => exportsApi.preview(projectId, request),
    enabled: isComplete(request),
    placeholderData: keepPreviousData,
    staleTime: 10_000,
  });
  const imageCount = isComplete(request) ? preview.data?.image_count : undefined;

  const change = (values: Partial<ExportCreate>) => {
    setConfig((current) => ({ ...current, ...values }));
    setError(null);
  };

  const create = async () => {
    setIsCreating(true);
    setError(null);
    try {
      const created = await exportsApi.create(projectId, { ...request, message: message.trim() || undefined });
      void queryClient.invalidateQueries({ queryKey: ['exports', String(projectId)] });
      setExportId(created.id);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setIsCreating(false);
    }
  };

  if (exportId) {
    return <ExportProgress projectId={projectId} exportId={exportId} onClose={onClose} onRestart={() => setExportId(null)} />;
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Export"
      maxWidth="2xl"
      blocking={isCreating}
      footer={
        <>
          {error && (
            <Remark tone="bad" role="alert" className="mr-auto min-w-0 flex-1 basis-52">
              {error}
            </Remark>
          )}
          <Button variant="ghost" onClick={onClose} disabled={isCreating}>
            Cancel
          </Button>
          <Button onClick={() => void create()} disabled={!imageCount || preview.isPlaceholderData} isLoading={isCreating}>
            {imageCount ? `Export ${plural(imageCount, 'image')}` : 'Export'}
          </Button>
        </>
      }
    >
      <div className="-m-6 divide-y divide-rule">
        <div className={cn(part, 'space-y-4')}>
          {scopes.length > 1 && (
            <Choice isField label="Images" value={scope.id} onChange={setScopeId}>
              {scopes.map(({ id, label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </Choice>
          )}
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium text-gray-800">Annotations</legend>
            <div className="-mx-3 grid sm:grid-cols-3">
              {MODES.map(({ id, title, detail, formats }) => (
                <Radio
                  key={id}
                  name="export-mode"
                  checked={mode.id === id}
                  title={title}
                  detail={detail}
                  onChange={() =>
                    change({
                      export_mode: id,
                      output_format: formats[0].id,
                      mode_options: DEFAULT_OPTIONS[id] ?? {},
                      classification_config: id === 'classification' ? { mode: 'categorized' } : undefined,
                    })
                  }
                />
              ))}
            </div>
          </fieldset>
        </div>

        <div className={cn(part, 'grid items-end gap-4 sm:grid-cols-2')}>
          <Choice isField label="Format" value={config.output_format} onChange={(format) => change({ output_format: format as ExportOutputFormat })}>
            {mode.formats.map(({ id, label }) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </Choice>
          {config.output_format === 'image_folder' ? (
            <p className="text-sm text-gray-700">The image files are always in it. Images without a class are left out.</p>
          ) : (
            <Check
              checked={config.include_images}
              onChange={(include_images) => change({ include_images })}
              detail={
                config.output_format.startsWith('yolo') ? 'Needed to train on it directly' : 'Makes the file much larger'
              }
            >
              Put the image files in as well
            </Check>
          )}
        </div>

        <ExportOptions projectId={projectId} config={config} onChange={change} />

        <div className={part}>
          <TextField label="Note (optional)" maxLength={1000} placeholder="What this export is for" value={message} onChange={(event) => setMessage(event.target.value)} />
        </div>

        <div className={cn(part, 'min-h-28 text-sm')} aria-live="polite" aria-busy={preview.isFetching}>
          {!isComplete(request) ? (
            <p className="text-gray-600">Choose which tags become classes to see what the export contains.</p>
          ) : preview.isError ? (
            <ErrorState
              title="Could not count the images"
              error={preview.error}
              onRetry={() => void preview.refetch()}
              isRetrying={preview.isFetching}
              className="py-2"
            />
          ) : preview.data ? (
            <div className={cn('space-y-2 transition-opacity', preview.isPlaceholderData && 'opacity-50')}>
              <p className="type-finding text-gray-900">
                {plural(preview.data.image_count, 'image')} with{' '}
                {plural(
                  Object.values(preview.data.annotation_counts).reduce((sum, count) => sum + count, 0),
                  'annotation'
                )}
              </p>
              <Counts counts={preview.data.split_counts} />
              <Counts counts={preview.data.class_counts} />
              {preview.data.image_count === 0 && <Remark tone="warning">No image matches, so there is nothing to export.</Remark>}
              {preview.data.warnings.map((warning) => (
                <Remark key={warning} tone="warning">
                  {warning}
                </Remark>
              ))}
            </div>
          ) : (
            <div role="status" aria-label="Counting the images" className="space-y-2.5">
              <div className="skeleton h-6 w-56" />
              <div className="skeleton h-4 w-80 max-w-full" />
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

function Check({ checked, onChange, detail, children }: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  detail?: string;
  children: ReactNode;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 text-sm">
      <input
        type="checkbox"
        className="mt-0.5 size-4 shrink-0 accent-brand-600"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>
        <span className="block font-medium text-gray-900">{children}</span>
        {detail && <span className="block text-xs text-gray-600">{detail}</span>}
      </span>
    </label>
  );
}

const SHOWN_CLASSES = 12;

function Counts({ counts }: { counts: Record<string, number> }) {
  const entries = Object.entries(counts)
    .filter(([, count]) => count > 0)
    .sort(([, a], [, b]) => b - a);
  // Images without a split are only worth naming next to others that have one.
  if (entries.length === 0 || (entries.length === 1 && entries[0][0] === 'none')) return null;
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1 text-gray-900">
      {entries.slice(0, SHOWN_CLASSES).map(([name, count]) => (
        <li key={name} className="min-w-0 break-words">
          {name === 'none' ? 'no split' : name} <span className="type-figure text-gray-600">{count.toLocaleString()}</span>
        </li>
      ))}
      {entries.length > SHOWN_CLASSES && <li className="text-gray-600">and {entries.length - SHOWN_CLASSES} more</li>}
    </ul>
  );
}

interface ExportOptionsProps {
  projectId: number | string;
  config: ExportCreate;
  onChange: (values: Partial<ExportCreate>) => void;
}

/** What only applies to one kind of annotation. */
function ExportOptions({ projectId, config, onChange }: ExportOptionsProps) {
  const { data, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['export-options', String(projectId)],
    queryFn: () => exportsApi.getClassificationOptions(projectId),
    staleTime: 10_000,
  });
  const options = config.mode_options ?? {};
  const setOptions = (values: Partial<ModeOptions>) => onChange({ mode_options: { ...options, ...values } });

  if (config.export_mode === 'classification') {
    return (
      <div className={part}>
        {data ? (
          <ClassificationMappingUI
            categories={data.categories}
            config={config.classification_config}
            onChange={(classification_config) => onChange({ classification_config })}
          />
        ) : isError ? (
          <ErrorState title="Could not load the tags" error={error} onRetry={() => void refetch()} isRetrying={isFetching} className="py-2" />
        ) : (
          <div className="skeleton h-16" role="status" aria-label="Loading the tags" />
        )}
      </div>
    );
  }

  const chosenLabels = options.label_filter ?? [];
  return (
    <details>
      <summary className="cursor-pointer px-6 py-3 text-sm font-medium text-gray-900 transition-colors hover:bg-band focus-visible:-outline-offset-2">
        Labels and shapes
        <span className="font-normal text-gray-600">
          , {chosenLabels.length > 0 ? `${plural(chosenLabels.length, 'label')} chosen` : 'all labels'}
        </span>
      </summary>
      <div className="space-y-4 px-6 pb-4 pt-1">
        {config.export_mode === 'detection' ? (
          <Check
            checked={!!options.include_bbox_from_segmentation}
            onChange={(checked) => setOptions({ include_bbox_from_segmentation: checked })}
            detail="Draws a box around each outline"
          >
            Turn outlines into boxes
          </Check>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <Check
              checked={!!options.include_bbox_alongside_segmentation}
              onChange={(checked) => setOptions({ include_bbox_alongside_segmentation: checked })}
            >
              Add a box to each outline
            </Check>
            <Check
              checked={!!options.convert_bbox_to_segmentation}
              onChange={(checked) => setOptions({ convert_bbox_to_segmentation: checked })}
            >
              Turn boxes into outlines
            </Check>
          </div>
        )}
        {!!data?.labels.length && (
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium text-gray-800">Only these labels</legend>
            <div className="flex flex-wrap gap-1.5">
              {data.labels.map((label) => {
                const isChosen = chosenLabels.includes(label.id);
                return (
                  <ToggleChip
                    key={label.id}
                    name={label.name}
                    color={label.color}
                    isChosen={isChosen}
                    onToggle={() => {
                      const next = isChosen ? chosenLabels.filter((id) => id !== label.id) : [...chosenLabels, label.id];
                      setOptions({ label_filter: next.length > 0 ? next : undefined });
                    }}
                  />
                );
              })}
            </div>
          </fieldset>
        )}
      </div>
    </details>
  );
}

interface ExportProgressProps {
  projectId: number | string;
  exportId: string;
  onClose: () => void;
  onRestart: () => void;
}

/** Waits for the file. Closing is fine: the export goes on and is listed under History. */
function ExportProgress({ projectId, exportId, onClose, onRestart }: ExportProgressProps) {
  const navigate = useNavigate();
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);
  const { data, error, refetch, isFetching } = useQuery({
    queryKey: ['export', exportId],
    queryFn: () => exportsApi.get(projectId, exportId),
    refetchInterval: ({ state }) => (state.data && ['completed', 'failed'].includes(state.data.status) ? false : 1000),
    staleTime: 0,
  });

  const download = async () => {
    setIsDownloading(true);
    setDownloadError(null);
    try {
      await downloadExportArtifact(projectId, exportId, `export_${data?.export_mode}_${exportId.slice(0, 8)}.zip`);
    } catch (err) {
      setDownloadError(describeError(err));
    } finally {
      setIsDownloading(false);
    }
  };

  return (
    <Modal isOpen onClose={onClose} title="Export" maxWidth="md">
      <div className="flex flex-col items-center gap-3 py-6 text-center" aria-live="polite">
        {data?.status === 'completed' ? (
          <>
            <CheckCircle className="size-8 text-success-600" />
            <p className="type-title text-gray-900">Your export is ready</p>
            {data.summary && (
              <p className="type-figure text-gray-600">
                {plural(data.summary.image_count, 'image')}, {plural(data.summary.annotation_count, 'annotation')}
                {data.artifact_size_bytes ? `, ${formatFileSize(data.artifact_size_bytes)}` : ''}
              </p>
            )}
            <Button onClick={() => void download()} isLoading={isDownloading} autoFocus>
              <Download />
              Download
            </Button>
            {downloadError && (
              <Remark tone="bad" role="alert">
                {downloadError}
              </Remark>
            )}
          </>
        ) : data?.status === 'failed' ? (
          <ErrorState
            title="The export failed"
            error={new Error(data.error_message || 'The server did not say why.')}
            className="py-0"
            action={<Button onClick={onRestart}>Change and try again</Button>}
          />
        ) : error ? (
          <ErrorState
            title="Lost sight of the export"
            error={error}
            onRetry={() => void refetch()}
            isRetrying={isFetching}
            className="py-0"
          />
        ) : (
          <>
            <Loader2 className="size-8 animate-spin text-brand-600" />
            <p className="type-title text-gray-900">Building the file</p>
            <p className="text-sm text-gray-600">You can close this. The export goes on and appears in Versions, under Quick exports.</p>
          </>
        )}
        <button
          type="button"
          className="rounded-xs text-sm font-medium text-brand-700 hover:underline"
          onClick={() => {
            onClose();
            void navigate({ to: '/dashboard/projects/$projectId', params: { projectId: String(projectId) }, search: { tab: 'versions', list: 'exports' } });
          }}
        >
          See all exports
        </button>
      </div>
    </Modal>
  );
}
