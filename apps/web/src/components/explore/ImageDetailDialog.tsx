/** One image over the whole window: what is drawn on it, its labels, tags and jobs, and the verdict of a review. The arrow keys go to the images next to it. */

import { useQuery } from '@tanstack/react-query';
import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import TagSelectorDropdown from '@/components/TagSelectorDropdown';
import { Button } from '@/components/ui/button';
import { ChevronLeft, ChevronRight, Eye, EyeOff, Loader2, X } from '@/components/ui/icons';
import { PanelStrip } from '@/components/ui/Panel';
import { StatusDot } from '@/components/ui/StatusDot';
import { formatFileSize, formatImageType } from '@/features/file-explorer/utils/format';
import { useAuthenticatedImage } from '@/hooks/useAuthenticatedImage';
import type { AnnotationVisibilityPredicate } from '@/hooks/useDrawnAnnotations';
import type { AnnotationDisplayState, DimLevel } from '@/hooks/useExploreVisibility';
import { DEFAULT_TAG_COLOR, softColors } from '@/lib/colors';
import { sharedImagesApi, type ReviewVerdict, type SharedImage, type Tag, type TagCategory } from '@/lib/data-management-client';
import { labelsOf, shapesOf, type DrawnShape } from '@/lib/drawn-shapes';
import { formatRelativeTime } from '@/lib/format';
import { REVIEW_WORDS } from '@/lib/review';
import { isTyping } from '@/lib/shortcuts';
import { thumbnailUrlFor } from '@/lib/thumbnail-tier';
import { cn } from '@/lib/utils';
import { GoodIcon, NeedsFixIcon } from './explore-icons';
import { HighlightButton } from './HighlightButton';
import { Filmstrip } from './large/Filmstrip';
import { Stage } from './large/Stage';
import { useViewerDialog } from './large/useViewerDialog';
import { VerdictMark } from './VerdictMark';

/** Loads an image before it is asked for. */
function Ahead({ image }: { image: SharedImage }) {
  useAuthenticatedImage(thumbnailUrlFor(image, '4x'));
  return null;
}

const Section = ({ title, end, children }: { title: string; end?: ReactNode; children: ReactNode }) => (
  <section aria-label={title}>
    <PanelStrip>
      <h3 className="type-column text-gray-600">{title}</h3>
      {end && <div className="ml-auto flex items-center">{end}</div>}
    </PanelStrip>
    <div className="border-b border-rule px-4 py-3 text-sm sm:px-6">{children}</div>
  </section>
);

const Nothing = ({ children }: { children: ReactNode }) => <p className="text-gray-600">{children}</p>;

interface LabelsProps {
  image: SharedImage;
  labels: ReturnType<typeof labelsOf>;
  areDrawn: boolean;
  pinned: string | null;
  onPin: (label: string | null) => void;
  onPoint: (label: string | null) => void;
}

/** A label to point at shows where it is. A click keeps it so. */
function Labels({ image, labels, areDrawn, pinned, onPin, onPoint }: LabelsProps) {
  const { detection_count = 0, segmentation_count = 0, match_count: matches = null } = image.annotation_summary ?? {};
  const count = detection_count + segmentation_count;
  const met = matches !== null && count > 0 && <p className="mb-2 text-xs text-gray-600"><span className="type-figure text-gray-900">{matches.toLocaleString()} of {count.toLocaleString()}</span> met the filters{areDrawn ? ' and stand out' : ''}</p>;
  if (labels.length === 0) {
    if (count > 0) return <>{met}<Nothing>{areDrawn ? `${count.toLocaleString()} annotations, hidden by what you chose to draw` : `${count.toLocaleString()} annotations, not drawn`}</Nothing></>;
    return <Nothing>Nothing is annotated</Nothing>;
  }
  const drawn = labels.reduce((sum, { count }) => sum + count, 0);
  return (
    <>
    {met}
    <ul className="-mx-2" onPointerLeave={() => onPoint(null)}>
      {labels.map(({ key, name, color, count, suggested }) => (
        <li key={key}>
          <button
            type="button"
            aria-pressed={pinned === key}
            title={pinned === key ? 'Show all labels again' : `Show only ${name}`}
            onPointerEnter={() => onPoint(key)}
            onFocus={() => onPoint(key)}
            onBlur={() => onPoint(null)}
            onClick={() => onPin(pinned === key ? null : key)}
            className={cn('flex w-full items-center gap-2.5 rounded-xs px-2 py-1.5 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-600', pinned === key ? 'bg-brand-50' : 'hover:bg-band')}
          >
            <span aria-hidden="true" className="size-2.5 shrink-0 rounded-[2px]" style={{ backgroundColor: color }} />
            <span className="min-w-0 flex-1 truncate text-gray-900">{name}</span>
            {suggested > 0 && <span className="text-xs text-gray-600">{suggested.toLocaleString()} suggested</span>}
            {count > 0 && <span className="type-figure text-gray-900">{count.toLocaleString()}</span>}
          </button>
        </li>
      ))}
    </ul>
    {drawn < count && <p className="mt-2 text-xs text-gray-600">Counts the {drawn.toLocaleString()} that are drawn, of {count.toLocaleString()}</p>}
    </>
  );
}

function Tags({ image, categories, onRemove, isRemoving }: { image: SharedImage; categories: TagCategory[]; onRemove: (tagId: string) => void; isRemoving: boolean }) {
  if (image.tags.length === 0) return <Nothing>No tags</Nothing>;
  const groups = new Map<string, Tag[]>();
  for (const tag of image.tags) {
    const group = categories.find(({ id }) => id === tag.category_id)?.name ?? '';
    groups.set(group, [...(groups.get(group) ?? []), tag]);
  }
  return (
    <dl className="space-y-2.5">
      {[...groups].sort(([a], [b]) => Number(!a) - Number(!b)).map(([group, tags]) => (
        <div key={group}>
          <dt className={cn('mb-1 text-xs text-gray-600', groups.size === 1 && !group && 'sr-only')}>{group || 'Without a group'}</dt>
          <dd className="flex flex-wrap gap-1.5">
            {tags.map(({ id, name, color: given }) => {
              const color = given || DEFAULT_TAG_COLOR;
              const { ground, text } = softColors(color);
              return (
                <span key={id} className="inline-flex h-6 max-w-full items-center gap-1.5 rounded-xs pl-2 text-xs font-medium" style={{ background: ground, color: text }}>
                  <span aria-hidden="true" className="size-2 shrink-0 rounded-[2px]" style={{ background: color }} />
                  <span className="truncate">{name}</span>
                  <button type="button" onClick={() => onRemove(id)} disabled={isRemoving} title={`Remove tag ${name}`} aria-label={`Remove tag ${name}`} className="grid size-6 shrink-0 place-items-center rounded-xs opacity-70 hover:opacity-100 focus-visible:opacity-100 disabled:opacity-40">
                    <X className="size-3" />
                  </button>
                </span>
              );
            })}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Jobs({ imageId, onAnnotate }: { imageId: string; onAnnotate: (jobId: number) => void }) {
  // By image, so that a slow answer for the image before cannot end up at this one
  const { data: jobs, isPending, isError } = useQuery({ queryKey: ['shared-image-jobs', imageId], queryFn: () => sharedImagesApi.getImageJobs(imageId), staleTime: 30_000 });
  if (isPending) return <span className="skeleton block h-9" />;
  if (isError) return <p role="alert" className="text-red-700">The jobs could not be loaded</p>;
  if (jobs.length === 0) return <Nothing>In no job</Nothing>;
  return (
    <ul className="space-y-3">
      {jobs.map(({ job_id, task_name, job_status, job_is_archived, assignee_email }) => (
        <li key={job_id} className="flex items-center gap-3">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-gray-900" title={task_name}>{task_name}</span>
            <span className="mt-0.5 flex items-center gap-2 text-xs text-gray-600" title={assignee_email ?? undefined}>
              <span className="type-figure text-xs">#{job_id}</span>
              {job_is_archived ? 'Archived' : <StatusDot status={job_status} className="text-xs" />}
            </span>
          </span>
          {!job_is_archived && <Button variant="open" size="sm" aria-label={`Annotate in ${task_name}, job ${job_id}`} onClick={() => onAnnotate(job_id)}>Annotate</Button>}
        </li>
      ))}
    </ul>
  );
}

const Fact = ({ name, isFigure, children }: { name: string; isFigure?: boolean; children: ReactNode }) => (
  <div className="flex items-baseline gap-4 py-1">
    <dt className="w-20 shrink-0 text-gray-600">{name}</dt>
    <dd className={cn('min-w-0 flex-1 text-gray-900 [overflow-wrap:anywhere]', isFigure && 'type-figure')}>{children}</dd>
  </div>
);

interface VerdictButtonProps {
  verdict: ReviewVerdict;
  current: ReviewVerdict | null;
  onGive: (verdict: ReviewVerdict | null) => void;
}

function VerdictButton({ verdict, current, onGive }: VerdictButtonProps) {
  const isGiven = current === verdict;
  const [Icon, key, look] = verdict === 'good' ? [GoodIcon, '1', 'border-success-700 bg-success-50 text-success-800'] : [NeedsFixIcon, '2', 'border-red-600 bg-red-50 text-red-700'];
  return (
    <Button variant="outline" size="sm" aria-pressed={isGiven} title={isGiven ? 'Take the verdict back' : `${REVIEW_WORDS[verdict]}, then the next image (${key})`} onClick={() => onGive(isGiven ? null : verdict)} className={cn(isGiven && look)}>
      <Icon />
      <span className="max-md:sr-only">{REVIEW_WORDS[verdict]}</span>
      <kbd className="font-mono text-[11px] font-normal text-gray-600 max-md:hidden">{key}</kbd>
    </Button>
  );
}

export interface ImageDetailDialogProps {
  /** Always the one from the loaded pages, so that a change elsewhere shows here. */
  image: SharedImage;
  /** What the filters found and the browser has, for the strip and the steps. */
  images: readonly SharedImage[];
  /** The place of the image in them, or -1 when it does not match any more. */
  index: number;
  /** What the filters found, loaded or not. */
  matchingTotal: number;
  onClose: () => void;
  onShow: (image: SharedImage) => void;
  onPrevious: () => void;
  onNext: () => void;
  hasPrevious: boolean;
  hasNext: boolean;
  /** The page with the next image is on its way. */
  isAdvancing?: boolean;
  allTags: Tag[];
  tagCategories: TagCategory[];
  onAddTags: (imageId: string, tagIds: string[]) => void;
  onRemoveTag: (imageId: string, tagId: string) => void;
  isAddTagPending?: boolean;
  isRemoveTagPending?: boolean;
  display: AnnotationDisplayState;
  onToggleOverlays: () => void;
  onToggleHighlight: () => void;
  onDimLevel: (level: DimLevel) => void;
  shouldShowAnnotation?: AnnotationVisibilityPredicate;
  onAnnotate: (imageId: string, jobId: number) => void;
  /** Only for those who may review. */
  onVerdict?: (image: SharedImage, verdict: ReviewVerdict | null) => void;
  onUndoVerdict?: () => void;
  /** Opened for one object of the image: it is marked, and `index`, `matchingTotal` and the steps are about the objects. */
  object?: DrawnShape;
  /** What opened it. The focus goes back there. */
  restoreFocusTo?: HTMLElement | null;
  /** Where the focus goes when that has left the list. */
  placeSelector?: string;
}

export function ImageDetailDialog({
  image, images, index, matchingTotal, onClose, onShow, onPrevious, onNext, hasPrevious, hasNext, isAdvancing = false, allTags, tagCategories, onAddTags, onRemoveTag,
  isAddTagPending = false, isRemoveTagPending = false, display, onToggleOverlays, onToggleHighlight, onDimLevel, shouldShowAnnotation, onAnnotate, onVerdict, onUndoVerdict, object, restoreFocusTo, placeSelector,
}: ImageDetailDialogProps) {
  const element = useRef<HTMLDivElement>(null);
  const handleDialogKey = useViewerDialog(element, { imageId: image.id, restoreFocusTo, placeSelector, onClose });

  const { showBboxes, showPolygons } = display;
  const areDrawn = showBboxes || showPolygons;
  const summary = image.annotation_summary;
  const shapes = useMemo(() => shapesOf(summary, { boxes: showBboxes, outlines: showPolygons, isShown: shouldShowAnnotation }), [summary, showBboxes, showPolygons, shouldShowAnnotation]);
  const labels = useMemo(() => labelsOf(shapes), [shapes]);
  // A kept label stays kept from image to image: to check all the cars of a project, one looks at nothing but cars
  const [pinnedLabel, setPinnedLabel] = useState<string | null>(null);
  const [pointedLabel, setPointedLabel] = useState<string | null>(null);
  const onlyLabel = [pointedLabel, pinnedLabel].find((label) => labels.some(({ key }) => key === label)) ?? null;

  const verdict = image.review_state ?? null;
  const give = (given: ReviewVerdict | null) => {
    onVerdict?.(image, given);
    // The next object is mostly on the same image, which has its verdict now
    if (given && hasNext && !object) onNext();
  };

  const step = object ? 'object' : 'image';
  const previous = () => hasPrevious && onPrevious();
  const next = () => hasNext && !isAdvancing && onNext();
  const keys: Record<string, (() => unknown) | undefined> = {
    ArrowLeft: previous,
    ArrowRight: next,
    a: onToggleOverlays,
    h: onToggleHighlight,
    1: onVerdict && (() => give('good')),
    2: onVerdict && (() => give('needs_fix')),
    z: onUndoVerdict,
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (handleDialogKey(event) || event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
    // The panel of the tags stands outside, and its keys are its own
    if (!element.current?.contains(event.target as Node)) return;
    const act = keys[event.key.length === 1 ? event.key.toLowerCase() : event.key];
    if (!act || (event.repeat && !event.key.startsWith('Arrow'))) return;
    event.preventDefault();
    act();
  };

  const ahead = index < 0 || object ? [] : [images[index + 1], images[index - 1], images[index + 2]].filter(Boolean);
  return createPortal(
    <div ref={element} role="dialog" aria-modal="true" aria-labelledby="image-detail-title" tabIndex={-1} onKeyDown={onKeyDown} className="fixed inset-0 z-50 flex flex-col bg-white outline-none">
      <header className="flex min-h-[69px] shrink-0 items-center gap-1 border-b border-rule py-2 pl-4 pr-2 sm:pl-6 lg:pr-4">
        <div id="image-detail-title" aria-live="polite" className="mr-auto min-w-0 pr-2">
          <p className="type-figure text-gray-600">{index >= 0 ? `${object ? 'Object ' : ''}${(index + 1).toLocaleString()} of ${matchingTotal.toLocaleString()}` : 'Does not match the filters any more'}</p>
          <h2 title={image.filename} className="type-finding truncate text-gray-900">{image.filename}</h2>
        </div>
        {onVerdict && (
          <div role="group" aria-label="Verdict" className="mr-2 flex items-center gap-2">
            <VerdictButton verdict="good" current={verdict} onGive={give} />
            <VerdictButton verdict="needs_fix" current={verdict} onGive={give} />
          </div>
        )}
        <HighlightButton display={display} onToggle={onToggleHighlight} onDimLevel={onDimLevel} className="mr-2" />
        {/* Not disabled at the ends: a disabled button would lose the focus, and the keys with it. */}
        <Button variant="ghost" size="icon" aria-label={`Previous ${step}`} title="Previous (left arrow)" aria-disabled={!hasPrevious} onClick={previous} className="aria-disabled:opacity-40"><ChevronLeft /></Button>
        <Button variant="ghost" size="icon" aria-label={`Next ${step}`} title="Next (right arrow)" aria-disabled={!hasNext || isAdvancing} onClick={next} className="aria-disabled:opacity-40">{isAdvancing ? <Loader2 className="animate-spin" /> : <ChevronRight />}</Button>
        <Button variant="ghost" size="icon" aria-label="Close" title="Close (Esc)" onClick={onClose}><X /></Button>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="min-h-0 min-w-0 flex-1 bg-chip">
          <Stage key={image.id} image={image} shapes={shapes} display={display} onlyLabel={onlyLabel} marked={object} />
        </div>
        <aside aria-label="About this image" className="max-h-[40%] shrink-0 overflow-y-auto border-rule max-lg:border-t lg:max-h-none lg:w-[340px] lg:border-l">
          <Section
            title="Labels"
            end={
              <Button variant="ghost" size="sm" aria-pressed={areDrawn} onClick={onToggleOverlays} title={areDrawn ? 'Hide the annotations (A)' : 'Show the annotations (A)'} className="-mr-3">
                {areDrawn ? <Eye /> : <EyeOff />}
                {areDrawn ? 'Shown' : 'Hidden'}
              </Button>
            }
          >
            <Labels image={image} labels={labels} areDrawn={areDrawn} pinned={pinnedLabel} onPin={setPinnedLabel} onPoint={setPointedLabel} />
          </Section>
          <Section
            title="Tags"
            end={
              <TagSelectorDropdown
                tags={allTags.filter(({ category_id }) => category_id === null)}
                categories={tagCategories}
                excludeTagIds={image.tags.map(({ id }) => id)}
                onAddTags={(tagIds) => onAddTags(image.id, tagIds)}
                buttonText="Add tags"
                disabled={isAddTagPending}
                showUsageCount
              />
            }
          >
            <Tags image={image} categories={tagCategories} onRemove={(tagId) => onRemoveTag(image.id, tagId)} isRemoving={isRemoveTagPending} />
          </Section>
          <Section title="Jobs">
            <Jobs key={image.id} imageId={image.id} onAnnotate={(jobId) => onAnnotate(image.id, jobId)} />
          </Section>
          <Section title="Details">
            <dl>
              {verdict && (
                <Fact name="Review">
                  <span className="inline-flex items-center gap-2"><VerdictMark verdict={verdict} />{REVIEW_WORDS[verdict]}</span>
                  {image.reviewed_at && image.reviewed_by_name && <span className="block text-xs text-gray-600">{image.reviewed_by_name}, {formatRelativeTime(image.reviewed_at)}</span>}
                </Fact>
              )}
              {image.width && image.height && <Fact name="Dimensions" isFigure>{image.width} × {image.height} px</Fact>}
              {image.file_size_bytes && <Fact name="Size" isFigure>{formatFileSize(image.file_size_bytes)}</Fact>}
              {image.mime_type && <Fact name="Type">{formatImageType(image.mime_type)}</Fact>}
              <Fact name="File">{image.file_path}</Fact>
            </dl>
          </Section>
        </aside>
      </div>
      {index >= 0 && images.length > 1 && <Filmstrip images={images} index={index} onShow={onShow} />}
      {ahead.map((other) => <Ahead key={other.id} image={other} />)}
    </div>,
    document.body
  );
}
