import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2 } from '@/components/ui/icons';
import { Modal } from '@/components/ui/Modal';
import { DEFAULT_DEDUP_OPTIONS, findDuplicateAnnotations } from '@/lib/annotation-dedup';
import type { Annotation } from '@/types/annotations';

interface DuplicatesModalProps {
  onClose: () => void;
  /** Annotations of the image on screen. */
  annotations: Annotation[];
  loadAllAnnotations: () => Promise<Annotation[]>;
  onRemove: (duplicates: Annotation[]) => void;
  onSelect: (ids: string[]) => void;
}

const scopeClass = (active: boolean) =>
  `flex-1 px-3 py-1.5 text-sm rounded transition-colors border ${
    active ? 'bg-brand-600 text-white border-brand-600' : 'bg-white text-gray-900 border-gray-300 hover:bg-gray-100'
  }`;

export function DuplicatesModal({ onClose, annotations, loadAllAnnotations, onRemove, onSelect }: DuplicatesModalProps) {
  const [iouThreshold, setIouThreshold] = useState(DEFAULT_DEDUP_OPTIONS.iouThreshold);
  const [sameLabelOnly, setSameLabelOnly] = useState(DEFAULT_DEDUP_OPTIONS.sameLabelOnly);
  const [scope, setScope] = useState<'image' | 'dataset'>('image');
  const [everything, setEverything] = useState<Annotation[] | null>(null);
  const [failed, setFailed] = useState(false);

  const chooseAllImages = async () => {
    setScope('dataset');
    setFailed(false);
    try {
      setEverything(await loadAllAnnotations());
    } catch {
      setFailed(true);
    }
  };

  const source = scope === 'image' ? annotations : everything;
  const { groups, duplicates } = useMemo(() => {
    const { groups } = findDuplicateAnnotations(source ?? [], {
      iouThreshold,
      containmentThreshold: DEFAULT_DEDUP_OPTIONS.containmentThreshold,
      sameLabelOnly,
    });
    return { groups, duplicates: groups.flatMap((group) => group.remove) };
  }, [source, iouThreshold, sameLabelOnly]);

  return createPortal(
    <Modal isOpen onClose={onClose} title="Clean Duplicate Annotations" maxWidth="md">
      <div className="even-borders space-y-4">
        <p className="text-gray-800 text-sm">
          Finds annotations that overlap heavily and keeps the best one from each cluster. Manual annotations win over auto-generated, then higher confidence, then polygons over boxes.
        </p>

        <div className="space-y-2" role="group" aria-labelledby="duplicates-scope">
          <span id="duplicates-scope" className="text-sm font-medium text-gray-800">Scope</span>
          <div className="flex gap-2">
            <button aria-pressed={scope === 'image'} onClick={() => setScope('image')} className={scopeClass(scope === 'image')}>
              This image ({annotations.length})
            </button>
            <button aria-pressed={scope === 'dataset'} onClick={() => void chooseAllImages()} className={scopeClass(scope === 'dataset')}>
              All images{everything ? ` (${everything.length})` : ''}
            </button>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor="duplicates-iou" className="text-sm font-medium text-gray-800">Overlap threshold (IoU)</label>
            <span className="text-sm text-brand-600 font-mono">{iouThreshold.toFixed(2)}</span>
          </div>
          <input
            id="duplicates-iou"
            type="range"
            min="0.5"
            max="1"
            step="0.05"
            value={iouThreshold}
            onChange={(e) => setIouThreshold(parseFloat(e.target.value))}
            className="w-full accent-brand-600"
          />
          <p className="text-xs text-gray-600">
            Lower removes more aggressively. An annotation almost entirely inside another is always treated as a duplicate.
          </p>
        </div>

        <label className="flex items-center gap-2 text-sm text-gray-800 cursor-pointer">
          <input
            type="checkbox"
            checked={sameLabelOnly}
            onChange={(e) => setSameLabelOnly(e.target.checked)}
            className="w-4 h-4 accent-brand-600"
          />
          Only compare annotations with the same label
        </label>

        <div className="glass rounded p-3 border border-gray-200/50 text-sm text-gray-800" role="status">
          {failed && scope === 'dataset' ? (
            <span className="text-red-600">
              Some annotations could not be loaded, so nothing was compared.{' '}
              <button onClick={() => void chooseAllImages()} className="underline font-medium">Try again</button>
            </span>
          ) : source === null ? (
            <span className="flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading the annotations of all images...</span>
          ) : (
            <>
              <span className="font-bold text-brand-600">{duplicates.length}</span>
              {' '}duplicate{duplicates.length === 1 ? '' : 's'} across <span className="font-bold">{groups.length}</span> cluster{groups.length === 1 ? '' : 's'}.
            </>
          )}
        </div>

        <div className="flex justify-end gap-3">
          <button onClick={onClose} className="px-4 py-2 glass hover:glass-strong text-gray-900 rounded transition-colors border border-gray-300">
            Cancel
          </button>
          <button
            onClick={() => { onSelect(duplicates.map((a) => a.id)); onClose(); }}
            disabled={duplicates.length === 0 || scope === 'dataset'}
            className="px-4 py-2 bg-white hover:bg-gray-200 disabled:opacity-50 disabled:cursor-not-allowed text-gray-900 rounded transition-colors border border-gray-300"
            title={scope === 'dataset' ? 'Preview only works on the current image' : 'Select them on the canvas instead of deleting'}
          >
            Select Only
          </button>
          <button
            onClick={() => { onRemove(duplicates); onClose(); }}
            disabled={duplicates.length === 0}
            className="px-4 py-2 bg-red-500 hover:bg-red-600 disabled:bg-gray-400 disabled:cursor-not-allowed text-white rounded transition-colors"
          >
            Remove {duplicates.length}
          </button>
        </div>
      </div>
    </Modal>,
    document.body
  );
}
