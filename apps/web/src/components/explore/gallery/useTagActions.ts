/** Puts tags on images and takes them off again. */

import { useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { getApiErrorMessage } from '@/lib/api-error';
import { refreshBoards } from '@/lib/board-queries';
import { canTakeTags, EXPLORE_QUERY_KEY, isLoadingMore, MOST_IMAGES_TO_REFRESH, needsPagesAgain, outdateObjects, withTags } from '@/lib/explore-cache';
import { plural } from '@/lib/format';
import {
    projectImagesApi,
    type BulkTagPreviewResponse,
    type ExploreResponse,
    type ImageSelectionScope,
    type SharedImage,
    type Tag as TagType
} from '@/lib/data-management-client';
import type { ImageSelection } from './useImageSelection';

interface TagActionsOptions {
  projectId: string;
  images: SharedImage[];
  allTags: TagType[];
  selection: ImageSelection;
  /** The change went through or waits for a confirmation: the dialog that started it can close. */
  onTagged: () => void;
}

export function useTagActions({ projectId, images, allTags, selection, onTagged }: TagActionsOptions) {
  const queryClient = useQueryClient();
  const { selectionMode, selectedImages, excludedImageIds, hasSelection, selectionScope, clearSelection } = selection;

  // Bulk tag confirmation state (1 tag per label rule)
  const [pendingBulkTag, setPendingBulkTag] = useState<{
    imageIds?: string[];
    scope?: ImageSelectionScope;
    tagIds: string[];
    preview: BulkTagPreviewResponse;
  } | null>(null);

  /** Counts the changes of each image's tags, so that a slow answer never replaces a newer one. */
  const changes = useRef(new Map<string, number>());

  const noteChange = useCallback((imageIds: string[]) => {
    for (const id of imageIds) changes.current.set(id, (changes.current.get(id) ?? 0) + 1);
  }, []);

  /** Writes tags into the loaded pages, which the grid and the open viewer both read. */
  const writeTags = useCallback(
    (tagsById: ReadonlyMap<string, TagType[]>) => {
      queryClient.setQueriesData<InfiniteData<ExploreResponse>>({ queryKey: [EXPLORE_QUERY_KEY], predicate: canTakeTags }, (data) =>
        withTags(data, tagsById)
      );
    },
    [queryClient]
  );

  /** Gets the server's tags of the changed images. Reading every loaded page again instead takes seconds for somebody far down the gallery. */
  const refreshTags = async (imageIds: string[] | undefined) => {
    outdateObjects(queryClient, projectId, 'tag_ids');
    if (!imageIds || imageIds.length > MOST_IMAGES_TO_REFRESH) {
      void queryClient.invalidateQueries({ queryKey: [EXPLORE_QUERY_KEY] });
      return;
    }
    noteChange(imageIds);
    const asked = new Map(imageIds.map((id) => [id, changes.current.get(id)]));
    void queryClient.invalidateQueries({ queryKey: [EXPLORE_QUERY_KEY], predicate: needsPagesAgain });
    try {
      const { images: fresh } = await projectImagesApi.explore(projectId, {
        image_uids: imageIds,
        page_size: MOST_IMAGES_TO_REFRESH,
        include_bboxes: false,
        include_polygons: false,
      });
      const current = fresh.filter((image) => changes.current.get(image.id) === asked.get(image.id));
      writeTags(new Map(current.map((image) => [image.id, image.tags])));
      void queryClient.invalidateQueries({ queryKey: [EXPLORE_QUERY_KEY], predicate: isLoadingMore });
    } catch {
      void queryClient.invalidateQueries({ queryKey: [EXPLORE_QUERY_KEY] });
    }
  };

  // Bulk tag mutation. `scope` and `imageIds` are the two shapes the endpoint accepts: an explicit
  // id list, or a filter scope the server resolves when the request lands.
  const bulkTagMutation = useMutation({
    mutationFn: ({
      imageIds,
      scope,
      tagIds,
    }: {
      imageIds?: string[];
      scope?: ImageSelectionScope;
      tagIds: string[];
    }) =>
      scope
        ? projectImagesApi.bulkTagScope(Number(projectId), scope, tagIds)
        : projectImagesApi.bulkTag(Number(projectId), imageIds ?? [], tagIds),
    onSuccess: (result, { imageIds }) => {
      void refreshTags(imageIds);
      queryClient.invalidateQueries({ queryKey: ['tags', projectId] }); // Update tag counts
      refreshBoards(queryClient, projectId);
      clearSelection();
      onTagged();

      // Show toast with replacement info if applicable
      if (result.tags_replaced > 0) {
        toast.success(`${plural(result.tags_added, 'tag')} added, ${result.tags_replaced.toLocaleString()} replaced`);
      } else {
        toast.success(result.tags_added > 0 ? `${plural(result.tags_added, 'tag')} added` : 'The images already had these tags');
      }
    },
    onError: (error: unknown, { imageIds }) => {
      // The tags may be on the image already, before the server's answer
      void refreshTags(imageIds);
      const errorMessage = getApiErrorMessage(error, 'The tags could not be added');
      toast.error(errorMessage);
    },
  });

  // Remove tag from specific image
  const removeTagMutation = useMutation({
    mutationFn: ({ imageId, tagId }: { imageId: string; tagId: string }) =>
      projectImagesApi.removeTag(Number(projectId), imageId, tagId),
    onSuccess: (updatedTags, variables) => {
      // The response is the image's new tag list. Read once more after it, because the answers of two quick changes do not know of each other.
      writeTags(new Map([[variables.imageId, updatedTags]]));
      void refreshTags([variables.imageId]);
      queryClient.invalidateQueries({ queryKey: ['tags', projectId] }); // Update tag counts
      refreshBoards(queryClient, projectId);
      toast.success('Tag removed');
    },
    onError: (error: unknown) => {
      const errorMessage = getApiErrorMessage(error, 'The tag could not be removed');
      toast.error(errorMessage);
    },
  });

  // Bulk remove tags mutation
  const bulkUntagMutation = useMutation({
    mutationFn: ({
      imageIds,
      scope,
      tagIds,
    }: {
      imageIds?: string[];
      scope?: ImageSelectionScope;
      tagIds: string[];
    }) =>
      scope
        ? projectImagesApi.bulkUntagScope(Number(projectId), scope, tagIds)
        : projectImagesApi.bulkUntag(Number(projectId), imageIds ?? [], tagIds),
    onSuccess: (_, { imageIds }) => {
      void refreshTags(imageIds);
      queryClient.invalidateQueries({ queryKey: ['tags', projectId] }); // Update tag counts
      refreshBoards(queryClient, projectId);
      clearSelection();
      onTagged();
      toast.success('Tags removed');
    },
    onError: (error: unknown) => {
      const errorMessage = getApiErrorMessage(error, 'The tags could not be removed');
      toast.error(errorMessage);
    },
  });

  const [isPreviewing, setIsPreviewing] = useState(false);

  const handleBulkAddTags = async (tagIds: string[]) => {
    if (!hasSelection || tagIds.length === 0) return;
    setIsPreviewing(true);

    const imageIds = selectionScope ? undefined : Array.from(selectedImages);

    // Preview first, so the 1-tag-per-label replacement confirmation still happens. In scope mode
    // the preview resolves the filter separately from the operation, so it is an estimate rather
    // than a reservation — the confirmation copy says so.
    try {
      const preview = selectionScope
        ? await projectImagesApi.bulkTagPreviewScope(Number(projectId), selectionScope, tagIds)
        : await projectImagesApi.bulkTagPreview(Number(projectId), imageIds ?? [], tagIds);

      // If there are tags to replace, show confirmation dialog
      if (preview.tags_to_replace > 0) {
        setPendingBulkTag({
          imageIds,
          scope: selectionScope ?? undefined,
          tagIds,
          preview,
        });
        onTagged();
        return;
      }

      // No conflicts, proceed directly
      bulkTagMutation.mutate({ imageIds, scope: selectionScope ?? undefined, tagIds });
    } catch (error: unknown) {
      const errorMessage = getApiErrorMessage(error, 'The tags could not be added');
      toast.error(errorMessage);
    } finally {
      setIsPreviewing(false);
    }
  };

  // Confirm the pending bulk tag operation (after user sees preview)
  const handleConfirmBulkTag = () => {
    if (!pendingBulkTag) return;
    bulkTagMutation.mutate({
      imageIds: pendingBulkTag.imageIds,
      scope: pendingBulkTag.scope,
      tagIds: pendingBulkTag.tagIds,
    });
    setPendingBulkTag(null);
  };

  // Cancel the pending bulk tag operation
  const handleCancelBulkTag = () => {
    setPendingBulkTag(null);
  };

  const handleBulkRemoveTags = (tagIds: string[]) => {
    if (!hasSelection || tagIds.length === 0) return;
    bulkUntagMutation.mutate({
      imageIds: selectionScope ? undefined : Array.from(selectedImages),
      scope: selectionScope ?? undefined,
      tagIds,
    });
  };

  /**
   * Tags present on the selection, for the "remove tags" picker. In "all matching" scope only the
   * loaded images can be inspected, so the list is the tags seen so far rather than every tag in
   * the matching set; the picker says as much.
   */
  const getTagsFromSelectedImages = useCallback((): TagType[] => {
    const tagMap = new Map<string, TagType>();
    const source =
      selectionMode === 'matching'
        ? images.filter((img) => !excludedImageIds.has(img.id))
        : images.filter((img) => selectedImages.has(img.id));

    source.forEach((image) => {
      image.tags.forEach((tag) => {
        if (!tagMap.has(tag.id)) {
          tagMap.set(tag.id, tag);
        }
      });
    });

    return Array.from(tagMap.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [selectedImages, images, selectionMode, excludedImageIds]);

  // `mutate` keeps its identity between renders, the mutation object does not: tiles take this
  // handler as a prop and would all draw again with every render of the tab.
  const { mutate: removeTag } = removeTagMutation;
  const handleRemoveTag = useCallback((imageId: string, tagId: string) => {
    removeTag({ imageId, tagId });
  }, [removeTag]);

  const handleAddTagsToImage = useCallback(
    (imageId: string, tagIds: string[]) => {
      if (tagIds.length === 0) return;

      // The tags show at once. The server's own answer replaces them.
      const tagsToAdd = allTags.filter((tag) => tagIds.includes(tag.id));
      const existing = images.find((img) => img.id === imageId);
      if (existing) {
        noteChange([imageId]);
        writeTags(new Map([[imageId, [...existing.tags, ...tagsToAdd]]]));
      }

      bulkTagMutation.mutate({ imageIds: [imageId], tagIds });
    },
    [bulkTagMutation, allTags, images, noteChange, writeTags]
  );

  return {
    isAdding: isPreviewing || bulkTagMutation.isPending,
    pendingBulkTag,
    bulkTagMutation,
    bulkUntagMutation,
    removeTagMutation,
    handleBulkAddTags,
    handleConfirmBulkTag,
    handleCancelBulkTag,
    handleBulkRemoveTags,
    getTagsFromSelectedImages,
    handleRemoveTag,
    handleAddTagsToImage,
  };
}
