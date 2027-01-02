/** The large view of one image: which one is open, stepping through the gallery, and coming back from annotating. */

import { useNavigate } from '@tanstack/react-router';
import { useCallback, useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import type { SharedImage } from '@/lib/data-management-client';

interface ImageViewerOptions {
  projectId: string;
  images: SharedImage[];
  hasNextPage: boolean;
  /** Any reading of the gallery, the loaded pages included. */
  isFetching: boolean;
  /** The next page could not be loaded. It is only asked for again when the user does. */
  nextPageError: Error | null;
  fetchNextPage: () => void;
  /** The open image as it was last, for when it leaves the list. */
  snapshot: SharedImage | null;
  setSnapshot: Dispatch<SetStateAction<SharedImage | null>>;
}

const NO_IMAGES: SharedImage[] = [];

export function useImageViewer({ projectId, images, hasNextPage, isFetching, nextPageError, fetchNextPage, snapshot: viewerImageSnapshot, setSnapshot: setViewerImageSnapshot }: ImageViewerOptions) {
  const navigate = useNavigate();

  /**
   * The viewer is keyed by image id, not by a copied image object (G07). The live object is
   * looked up from the query data on every render, so a bulk tag or a tag removal shows on the
   * open image as soon as the refreshed page lands, instead of freezing whatever the tile held
   * when it was clicked.
   */
  const [viewerImageId, setViewerImageId] = useState<string | null>(null);
  /** Next was pressed at the last loaded image, and the page after it is on its way. */
  const [isAdvancing, setIsAdvancing] = useState(false);

  // The viewer reads the live image out of the query data by id. The fallback covers the instant
  // between an invalidation and the refreshed page, so the dialog does not blink out.
  const viewerImage = useMemo(() => {
    if (!viewerImageId) return null;
    const live = images.find((img) => img.id === viewerImageId);
    if (live) return live;
    return viewerImageSnapshot?.id === viewerImageId ? viewerImageSnapshot : null;
  }, [viewerImageId, images, viewerImageSnapshot]);

  const currentImageIndex = useMemo(
    () => (viewerImageId ? images.findIndex((img) => img.id === viewerImageId) : -1),
    [viewerImageId, images]
  );

  // An image that gets a verdict or a tag can leave a filtered list while it is open. What was before it still says where to go on.
  const [lastPlace, setLastPlace] = useState({ images: NO_IMAGES, index: 0 });
  if (currentImageIndex >= 0 && (lastPlace.index !== currentImageIndex || lastPlace.images !== images)) setLastPlace({ images, index: currentImageIndex });
  const gap = useMemo(() => {
    if (currentImageIndex >= 0 || !viewerImageId) return currentImageIndex;
    const before = new Set(lastPlace.images.slice(0, lastPlace.index).map(({ id }) => id));
    return images.filter(({ id }) => before.has(id)).length;
  }, [currentImageIndex, viewerImageId, lastPlace, images]);
  const nextIndex = currentImageIndex >= 0 ? currentImageIndex + 1 : gap;
  /** The open image, or the one that took its place in the list. */
  const placeImageId = !viewerImageId || currentImageIndex >= 0 ? viewerImageId : ((images[gap] ?? images.at(-1))?.id ?? null);

  /**
   * The control the viewer was opened from, so focus can return to it on close (G06). It is captured
   * at the click rather than read inside the dialog's mount effect: by the time that effect runs a
   * re-render may already have moved focus, and the tile's own open button is only a fallback for
   * the case where virtualization unmounted the real opener.
   */
  const [viewerOpener, setViewerOpener] = useState<HTMLElement | null>(null);

  const openImageViewer = useCallback((image: SharedImage) => {
    const { activeElement } = document;
    setViewerOpener(activeElement instanceof HTMLElement && activeElement !== document.body ? activeElement : null);
    setViewerImageSnapshot(image);
    setViewerImageId(image.id);
  }, [setViewerImageSnapshot]);

  /** Goes to another image while the view is open. */
  const showImage = useCallback((image: SharedImage) => {
    setViewerImageSnapshot(image);
    setViewerImageId(image.id);
    setIsAdvancing(false);
  }, [setViewerImageSnapshot]);

  const closeImageViewer = useCallback(() => {
    setViewerImageId(null);
    setIsAdvancing(false);
  }, []);

  const handlePreviousImage = useCallback(() => {
    if (gap > 0) showImage(images[gap - 1]);
  }, [gap, images, showImage]);

  /**
   * Review continues across page boundaries (G07). At the last loaded image with more pages
   * available, Next fetches the next page and steps into it once it lands, instead of being
   * disabled while the result set clearly has more images in it.
   */
  const handleNextImage = useCallback(() => {
    if (!viewerImageId) return;
    if (nextIndex < images.length) {
      showImage(images[nextIndex]);
      return;
    }
    if (hasNextPage) {
      setIsAdvancing(true);
      // While the loaded pages are read again, the effect below asks as soon as that is done
      if (!isFetching) fetchNextPage();
    }
  }, [viewerImageId, nextIndex, images, hasNextPage, isFetching, fetchNextPage, showImage]);

  // Once the next page has landed, step into it. Adjusted during render: the new image is shown in
  // the same pass as the page that brought it.
  if (isAdvancing) {
    if (viewerImageId && images[nextIndex]) {
      setIsAdvancing(false);
      setViewerImageSnapshot(images[nextIndex]);
      setViewerImageId(images[nextIndex].id);
    } else if (!viewerImageId || (!isFetching && (!hasNextPage || nextPageError))) {
      setIsAdvancing(false);
    }
  }

  // Fetch the next page as the review approaches the end of the loaded images, so stepping
  // through the viewer does not stall at every page boundary.
  useEffect(() => {
    if (!viewerImageId || !hasNextPage || isFetching || nextPageError) return;
    if (nextIndex >= images.length - 4) fetchNextPage();
  }, [viewerImageId, nextIndex, images.length, hasNextPage, isFetching, nextPageError, fetchNextPage]);

  const handleAnnotate = useCallback(
    (imageId: string, jobId: number) => {
      // Remember where the review stopped so returning from annotation can resume it (G12).
      try {
        sessionStorage.setItem(
          `explore-resume-${projectId}`,
          JSON.stringify({ imageId, at: Date.now() })
        );
      } catch {
        // Session storage can be unavailable (private mode, blocked storage); resuming is a
        // convenience, never a requirement.
      }
      navigate({ to: '/annotation', search: { jobId: String(jobId), imageId } });
      closeImageViewer();
    },
    [navigate, closeImageViewer, projectId]
  );

  /** An image the user was reviewing before leaving for the annotation editor, offered as an explicit resume action rather than a surprise reopen. */
  const [resumeImageId, setResumeImageId] = useState<string | null>(() => {
    try {
      const raw = sessionStorage.getItem(`explore-resume-${projectId}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { imageId?: string };
      return parsed?.imageId ?? null;
    } catch {
      return null;
    }
  });

  const resumeImage = useMemo(
    () => (resumeImageId ? images.find((img) => img.id === resumeImageId) ?? null : null),
    [resumeImageId, images]
  );

  const dismissResume = useCallback(() => {
    setResumeImageId(null);
    try {
      sessionStorage.removeItem(`explore-resume-${projectId}`);
    } catch {
      // ignored — see above
    }
  }, [projectId]);

  return {
    viewerImageId,
    viewerImage,
    currentImageIndex,
    placeImageId,
    hasPrevious: gap > 0,
    hasNext: nextIndex < images.length || hasNextPage,
    isAdvancingViewer: isAdvancing,
    viewerOpener,
    openImageViewer,
    showImage,
    closeImageViewer,
    handlePreviousImage,
    handleNextImage,
    handleAnnotate,
    resumeImage,
    dismissResume,
  };
}
