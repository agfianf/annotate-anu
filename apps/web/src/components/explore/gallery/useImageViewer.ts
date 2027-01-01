/** The large view of one image: which one is open, stepping through the gallery, and coming back from annotating. */

import { useNavigate } from '@tanstack/react-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { getFullSizeThumbnailUrl, type SharedImage } from '@/lib/data-management-client';

interface ImageViewerOptions {
  projectId: string;
  images: SharedImage[];
  hasNextPage: boolean;
  /** Any reading of the gallery, the loaded pages included. */
  isFetching: boolean;
  /** The next page could not be loaded. It is only asked for again when the user does. */
  nextPageError: Error | null;
  fetchNextPage: () => void;
}

export function useImageViewer({ projectId, images, hasNextPage, isFetching, nextPageError, fetchNextPage }: ImageViewerOptions) {
  const navigate = useNavigate();

  /**
   * The viewer is keyed by image id, not by a copied image object (G07). The live object is
   * looked up from the query data on every render, so a bulk tag or a tag removal shows on the
   * open image as soon as the refreshed page lands, instead of freezing whatever the tile held
   * when it was clicked.
   */
  const [viewerImageId, setViewerImageId] = useState<string | null>(null);
  /** Last known object for the viewed image, so the dialog survives the moment between an invalidation and the refreshed page. */
  const [viewerImageSnapshot, setViewerImageSnapshot] = useState<SharedImage | null>(null);
  /** The place of the last loaded image while Next waits for the page after it. */
  const [advancingFrom, setAdvancingFrom] = useState<number | null>(null);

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

  /**
   * The control the viewer was opened from, so focus can return to it on close (G06). It is captured
   * at the click rather than read inside the dialog's mount effect: by the time that effect runs a
   * re-render may already have moved focus, and the tile's own open button is only a fallback for
   * the case where virtualization unmounted the real opener.
   */
  const [viewerOpener, setViewerOpener] = useState<HTMLElement | null>(null);

  const openImageViewer = useCallback((image: SharedImage) => {
    setViewerOpener(document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setViewerImageSnapshot(image);
    setViewerImageId(image.id);
  }, []);

  const closeImageViewer = useCallback(() => {
    setViewerImageId(null);
    setAdvancingFrom(null);
  }, []);

  const handlePreviousImage = useCallback(() => {
    if (currentImageIndex > 0) {
      setViewerImageId(images[currentImageIndex - 1].id);
    }
  }, [currentImageIndex, images]);

  /**
   * Review continues across page boundaries (G07). At the last loaded image with more pages
   * available, Next fetches the next page and steps into it once it lands, instead of being
   * disabled while the result set clearly has more images in it.
   */
  const handleNextImage = useCallback(() => {
    if (currentImageIndex < 0) return;
    if (currentImageIndex < images.length - 1) {
      setViewerImageId(images[currentImageIndex + 1].id);
      return;
    }
    if (hasNextPage) {
      setAdvancingFrom(currentImageIndex);
      // While the loaded pages are read again, the effect below asks as soon as that is done
      if (!isFetching) fetchNextPage();
    }
  }, [currentImageIndex, images, hasNextPage, isFetching, fetchNextPage]);

  // Once the next page has landed, step into it. Adjusted during render: the new image is shown in
  // the same pass as the page that brought it.
  if (advancingFrom !== null) {
    if (currentImageIndex >= 0 && currentImageIndex < images.length - 1) {
      setAdvancingFrom(null);
      setViewerImageId(images[currentImageIndex + 1].id);
    } else if (currentImageIndex < 0 && !isFetching) {
      // The image does not match the filter any more, so the next one has moved up to its place
      setAdvancingFrom(null);
      setViewerImageId(images[advancingFrom]?.id ?? null);
    } else if (!isFetching && (!hasNextPage || nextPageError)) {
      setAdvancingFrom(null);
    }
  }

  // Fetch the next page as the review approaches the end of the loaded images, so stepping
  // through the viewer does not stall at every page boundary.
  useEffect(() => {
    if (currentImageIndex < 0 || !hasNextPage || isFetching || nextPageError) return;
    if (currentImageIndex >= images.length - 5) fetchNextPage();
  }, [currentImageIndex, images.length, hasNextPage, isFetching, nextPageError, fetchNextPage]);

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

  /** Neighbouring images (previous 1 and next 2), prefetched through the shared authenticated-image cache so stepping is instant. */
  const viewerPrefetchUrls = useMemo(() => {
    if (currentImageIndex < 0) return [];
    return [images[currentImageIndex - 1], images[currentImageIndex + 1], images[currentImageIndex + 2]]
      .filter((img): img is SharedImage => !!img)
      .map((img) => getFullSizeThumbnailUrl(img.thumbnail_url));
  }, [currentImageIndex, images]);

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
    setViewerImageSnapshot,
    currentImageIndex,
    isAdvancingViewer: advancingFrom !== null,
    viewerPrefetchUrls,
    viewerOpener,
    openImageViewer,
    closeImageViewer,
    handlePreviousImage,
    handleNextImage,
    handleAnnotate,
    resumeImage,
    dismissResume,
  };
}
