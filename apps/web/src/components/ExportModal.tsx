import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import toast from 'react-hot-toast'
import { Download, Loader2 } from '@/components/ui/icons'
import { downloadCOCO, exportToCOCO } from '@/lib/coco-export'
import { imageBlob } from '@/lib/image-file'
import { retried } from '@/lib/retry'
import { buildYOLODatasetZip, DEFAULT_SPLIT_RATIOS, downloadBlob, splitImages, type SplitRatios } from '@/lib/yolo-dataset-export'
import { downloadYOLOFiles, exportToYOLO, getYOLOPreview, hasPolygonAnnotations, withUniqueNames, type YOLOTask } from '@/lib/yolo-export'
import type { Annotation, ImageData, Label } from '@/types/annotations'
import { Button } from './ui/button'
import { Modal } from './ui/Modal'

interface ExportModalProps {
  isOpen: boolean
  onClose: () => void
  images: ImageData[]
  annotations: Annotation[]
  labels: Label[]
}

type ExportFormat = 'coco' | 'yolo' | 'dataset'

const FORMATS = [
  { value: 'coco', name: 'COCO JSON', description: 'Common Objects in Context format (single JSON file)' },
  { value: 'yolo', name: 'YOLO', description: 'One .txt file per image + classes.txt' },
  { value: 'dataset', name: 'Training-ready dataset (YOLO11)', description: 'Images + labels split into train/val/test with data.yaml' },
] as const

const TASKS = [
  { value: 'segment', name: 'Segmentation', description: 'Normalized polygon points. Rectangles export as their four corners; points are omitted.' },
  { value: 'detect', name: 'Detection', description: 'Bounding boxes only. Polygons are reduced to their bounding box.' },
] as const

const fieldClass = 'w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 text-sm placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-brand-600'

function Choice<T extends string>({ legend, options, value, onChange }: { legend: string; options: readonly { value: T; name: string; description: string }[]; value: T; onChange: (value: T) => void }) {
  return (
    <fieldset>
      <legend className="text-sm font-medium text-gray-800 mb-3">{legend}</legend>
      <div className="space-y-2">
        {options.map(option => (
          <label key={option.value} className="flex items-center gap-3 cursor-pointer">
            <input type="radio" name={legend} checked={option.value === value} onChange={() => onChange(option.value)} className="w-4 h-4 shrink-0 accent-brand-700" />
            <span>
              <span className="block text-gray-900 font-medium">{option.name}</span>
              <span className="block text-sm text-gray-700">{option.description}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

const Figure = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="flex flex-col-reverse rounded-lg p-3 text-center bg-white/70 border border-gray-200">
    <dt className="text-sm text-gray-700">{name}</dt>
    <dd className="text-xl font-bold text-brand-700">{children}</dd>
  </div>
)

function cocoPreview(images: ImageData[], annotations: Annotation[], labels: Label[]) {
  const data = exportToCOCO(images, annotations, labels)
  return JSON.stringify({
    info: { description: 'SAM3 Annotation Export', images_count: data.images.length, annotations_count: data.annotations.length, categories_count: data.categories.length },
    sample_image: data.images[0] || null,
    sample_annotation: data.annotations[0] || null,
    categories: data.categories,
  }, null, 2)
}

const datasetPreview = (name: string, labels: Label[], split: { val: number; test: number }) => [
  `# ${name}/data.yaml`,
  'path: .',
  'train: images/train',
  `val: images/${split.val > 0 ? 'val' : 'train'}`,
  ...(split.test > 0 ? ['test: images/test'] : []),
  '',
  'names:',
  ...labels.map((label, i) => `  ${i}: ${label.name}`),
  '',
  '# structure',
  'images/{train,val,test}/*.jpg',
  'labels/{train,val,test}/*.txt',
  'data.yaml',
  'classes.txt',
].join('\n')

export function ExportModal({ isOpen, onClose, images, annotations, labels }: ExportModalProps) {
  const hasPolygons = useMemo(() => hasPolygonAnnotations(annotations), [annotations])
  const [format, setFormat] = useState<ExportFormat>('coco')
  // Polygon datasets default to segmentation so masks are not silently flattened to boxes
  const [chosenTask, setTask] = useState<YOLOTask | null>(null)
  const task = chosenTask ?? (hasPolygons ? 'segment' : 'detect')
  const [pathPrefix, setPathPrefix] = useState('')
  const [ratios, setRatios] = useState<SplitRatios>(DEFAULT_SPLIT_RATIOS)
  const [seed, setSeed] = useState(42)
  const [datasetName, setDatasetName] = useState('dataset')
  const [includeEmptyImages, setIncludeEmptyImages] = useState(false)
  const [progress, setProgress] = useState<string | null>(null)
  const running = useRef<AbortController | null>(null)
  useEffect(() => () => running.current?.abort(), [])

  const split = useMemo(() => {
    const annotated = new Set(annotations.map(a => a.imageId))
    const usable = includeEmptyImages ? images : images.filter(image => annotated.has(image.id))
    const { train, val, test } = splitImages(usable, ratios, seed)
    return { total: usable.length, train: train.length, val: val.length, test: test.length }
  }, [images, annotations, ratios, seed, includeEmptyImages])

  const prefixed = useMemo(() => pathPrefix ? images.map(image => ({ ...image, name: pathPrefix + image.name })) : images, [images, pathPrefix])
  const preview = useMemo(() => {
    if (format === 'dataset') return datasetPreview(datasetName || 'dataset', labels, split)
    return format === 'coco' ? cocoPreview(prefixed, annotations, labels) : getYOLOPreview(withUniqueNames(images), annotations, labels, 15, task)
  }, [format, datasetName, labels, split, prefixed, images, annotations, task])

  const exportDataset = async () => {
    const controller = new AbortController()
    running.current = controller
    const name = datasetName || 'dataset'
    try {
      const { blob, summary } = await buildYOLODatasetZip(
        images, annotations, labels, { task, ratios, seed, datasetName: name, includeEmptyImages },
        (image, signal) => retried(() => imageBlob(image, signal), signal),
        { signal: controller.signal, onProgress: (done, total) => setProgress(done < total ? `Reading images ${done}/${total}` : 'Building ZIP...') },
      )
      downloadBlob(blob, `${name}_yolo_${task}.zip`)
      toast.success(`Exported ${summary.totalImages} images (${summary.counts.train}/${summary.counts.val}/${summary.counts.test})`)
    } finally {
      controller.abort()
    }
  }

  const runExport = async () => {
    setProgress('Exporting...')
    try {
      if (format === 'dataset') await exportDataset()
      else if (format === 'coco') await downloadCOCO(exportToCOCO(prefixed, annotations, labels), 'annotations.json')
      else await downloadYOLOFiles(exportToYOLO(withUniqueNames(images), annotations, labels, task))
      onClose()
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
      console.error('Export failed:', error)
      toast.error(error instanceof Error ? `Export failed: ${error.message}` : 'Export failed')
    } finally {
      setProgress(null)
    }
  }

  const suffix = task === 'segment' ? 'Seg' : 'Detect'
  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Export Annotations" maxWidth="2xl">
      <div className="even-borders space-y-6">
        <dl className="grid grid-cols-3 gap-4">
          <Figure name="Images">{images.length}</Figure>
          <Figure name="Annotations">{annotations.length}</Figure>
          <Figure name="Labels">{labels.length}</Figure>
        </dl>

        <Choice legend="Export Format" options={FORMATS} value={format} onChange={setFormat} />

        {format === 'dataset' && (
          <div className="space-y-4 p-4 rounded-lg border border-gray-200">
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-sm font-medium text-gray-800">
                Dataset name
                <input value={datasetName} placeholder="dataset" onChange={event => setDatasetName(event.target.value.replace(/[^\w-]/g, '_'))} className={`mt-1 font-normal ${fieldClass}`} />
              </label>
              <label className="block text-sm font-medium text-gray-800">
                Shuffle seed
                <input type="number" value={seed} onChange={event => setSeed(parseInt(event.target.value, 10) || 0)} className={`mt-1 font-normal ${fieldClass}`} />
              </label>
            </div>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium text-gray-800">Split ratios</legend>
              <div className="grid grid-cols-3 gap-3">
                {(['train', 'val', 'test'] as const).map(name => (
                  <label key={name} className="block text-xs text-gray-700">
                    <span className="flex justify-between mb-1">
                      <span className="capitalize">{name}</span>
                      <span className="font-mono text-brand-800">{Math.round(ratios[name] * 100)}%</span>
                    </span>
                    <input type="range" min="0" max="1" step="0.05" value={ratios[name]} onChange={event => setRatios({ ...ratios, [name]: +event.target.value })} className="w-full accent-brand-700" />
                  </label>
                ))}
              </div>
              <p className="text-xs text-gray-600">Ratios are normalized, so they do not need to add up to 100%.</p>
            </fieldset>
            <label className="flex items-center gap-2 text-sm text-gray-800 cursor-pointer">
              <input type="checkbox" checked={includeEmptyImages} onChange={event => setIncludeEmptyImages(event.target.checked)} className="w-4 h-4 accent-brand-700" />
              Include images with no annotations as background samples
            </label>
            <dl className="grid grid-cols-4 gap-2">
              <Figure name="Total">{split.total}</Figure>
              <Figure name="Train">{split.train}</Figure>
              <Figure name="Val">{split.val}</Figure>
              <Figure name="Test">{split.test}</Figure>
            </dl>
            {split.val === 0 && <p className="text-xs text-amber-800">No validation images. data.yaml will point val at the train split so training still runs.</p>}
          </div>
        )}

        {format !== 'coco' && (
          <div>
            <Choice legend="YOLO Task" options={TASKS} value={task} onChange={setTask} />
            {hasPolygons && task === 'detect' && <p className="mt-2 text-xs text-amber-800">This dataset contains polygons. Detection export will discard their mask geometry.</p>}
          </div>
        )}

        {format === 'coco' && (
          <label className="block text-sm font-medium text-gray-800">
            Image Path Prefix (optional)
            <input value={pathPrefix} onChange={event => setPathPrefix(event.target.value)} placeholder="/dataset/images/" className={`mt-2 font-normal ${fieldClass}`} />
            <span className="block mt-1 text-xs font-normal text-gray-600">Prefix to add before image filenames in the export (e.g., "/dataset/images/")</span>
          </label>
        )}

        <div>
          <h3 className="text-sm font-medium text-gray-800 mb-2">Format Preview</h3>
          <pre tabIndex={0} aria-label="Format Preview" className="bg-gray-800 rounded-lg p-4 max-h-64 overflow-y-auto text-xs text-gray-100 font-mono whitespace-pre-wrap">{preview}</pre>
        </div>

        <div className="flex justify-end items-center gap-3 pt-4 border-t border-gray-200">
          {annotations.length === 0 && <p className="mr-auto text-sm text-gray-600">There are no annotations to export yet.</p>}
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => void runExport()} disabled={annotations.length === 0 || progress !== null} className="bg-primary hover:bg-primary-hover text-primary-foreground">
            {progress ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Download className="w-4 h-4 mr-2" />}
            <span role="status">{progress ?? (format === 'dataset' ? `Export Dataset (${suffix})` : format === 'yolo' ? `Export YOLO ${suffix}` : 'Export COCO')}</span>
          </Button>
        </div>
      </div>
    </Modal>
  )
}
