/** Puts tags on images and takes them off again. */

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { getApiErrorMessage } from '@/lib/api-error';
import {
    projectImagesApi,
    type BulkTagPreviewResponse,
    type ImageSelectionScope,
    type SharedImage,
    type TagCategory,
    type Tag as TagType
} from '@/lib/data-management-client';
import { EXPLORE_QUERY_KEY, MOST_IMAGES_TO_REFRESH } from '@/lib/explore-cache';
import { plural } from '@/lib/format';
import { dropNews, holdNews, withAddedTags } from '@/lib/live-images';
import type { ImageSelection } from './useImageSelection';
import type { LiveImages } from './useLiveImages';

/** What a request is about: these images, or everything that matches the filters. */
interface TagTarget {
  imageIds?: string[];
  scope?: ImageSelectionScope;
  tagIds: string[];
}

type TagsById = ReadonlyMap<string, TagType[]>;

interface TagActionsOptions {
  projectId: string;
  images: SharedImage[];
  allTags: TagType[];
  tagCategories: TagCategory[];
  live: LiveImages;
  selection: ImageSelection;
  /** The change went through or waits for a confirmation: the dialog that started it can close. */
  onTagged: () => void;
}

export function useTagActions({ projectId, images, allTags, tagCategories, live, selection, onTagged }: TagActionsOptions) {
  const queryClient = useQueryClient();
  const { selectionMode, selectedImages, excludedImageIds, hasSelection, selectionScope, clearSelection } = selection;

  // Bulk tag confirmation state (1 tag per label rule)
  const [pendingBulkTag, setPendingBulkTag] = useState<(TagTarget & { preview: BulkTagPreviewResponse }) | null>(null);

  /** Counts the changes of each image's tags, so that a slow answer never replaces a newer one. */
  const changes = useRef(new Map<string, number>());

  /** Shows tags on images before the server has them. Gives back the tags from before, and the number of each change. */
  const showTags = useCallback(
    (imageIds: string[] | undefined, tagsOf: (tags: TagType[]) => TagType[]) => {
      live.begin('tag_ids');
      const before: TagsById = new Map([...live.find(imageIds ?? [])].map(([id, { tags }]) => [id, tags]));
      const after = new Map([...before].map(([id, tags]) => [id, { tags: tagsOf(tags) }]));
      for (const id of imageIds ?? []) changes.current.set(id, (changes.current.get(id) ?? 0) + 1);
      holdNews(projectId, 'tags', after);
      live.write(after);
      return { before, asked: new Map(imageIds?.map((id) => [id, changes.current.get(id)])) };
    },
    [live, projectId]
  );
  type Shown = ReturnType<typeof showTags>;

  /** Writes what the server says, except for images that were changed again since. */
  const writeTags = ({ asked }: Shown, tagsById: TagsById) => {
    const current = [...tagsById].filter(([id]) => changes.current.get(id) === asked.get(id));
    dropNews(projectId, 'tags', current.map(([id]) => id));
    live.write(new Map(current.map(([id, tags]) => [id, { tags }])));
  };

  /** Gets the server's tags of the changed images. Reading every loaded page again instead takes seconds for somebody far down the gallery. */
  const refreshTags = async (imageIds: string[] | undefined, shown: Shown) => {
    const readAll = () => {
      dropNews(projectId, 'tags', [...shown.asked.keys()].filter((id) => changes.current.get(id) === shown.asked.get(id)));
      void queryClient.invalidateQueries({ queryKey: [EXPLORE_QUERY_KEY, projectId] });
    };
    if (!imageIds || imageIds.length > MOST_IMAGES_TO_REFRESH) return readAll();
    try {
      const { images: fresh } = await projectImagesApi.explore(projectId, {
        image_uids: imageIds,
        page_size: MOST_IMAGES_TO_REFRESH,
        include_bboxes: false,
        include_polygons: false,
      });
      writeTags(shown, new Map(fresh.map(({ id, tags }) => [id, tags])));
    } catch {
      readAll();
    }
  };

  /** The tags could not be changed: they are as before, and the server is asked in case only its answer was lost. */
  const takeBack = (error: unknown, message: string, imageIds: string[] | undefined, shown: Shown | undefined) => {
    toast.error(getApiErrorMessage(error, message));
    if (!shown || !imageIds) return;
    writeTags(shown, shown.before);
    void refreshTags(imageIds, shown);
  };

  const ungrouped = useMemo(() => new Set([null, ...tagCategories.filter(({ name }) => name === 'uncategorized').map(({ id }) => id)]), [tagCategories]);

  const bulkTagMutation = useMutation({
    mutationFn: ({ imageIds, scope, tagIds }: TagTarget) =>
      scope
        ? projectImagesApi.bulkTagScope(Number(projectId), scope, tagIds)
        : projectImagesApi.bulkTag(Number(projectId), imageIds ?? [], tagIds),
    onMutate: ({ imageIds, tagIds }) => {
      const added = tagIds.flatMap((id) => allTags.find((tag) => tag.id === id) ?? []);
      return showTags(imageIds, (tags) => withAddedTags(tags, added, ungrouped));
    },
    onSuccess: (result, { imageIds }, shown) => {
      void refreshTags(imageIds, shown);
      clearSelection();
      onTagged();

      // Show toast with replacement info if applicable
      if (result.tags_replaced > 0) {
        toast.success(`${plural(result.tags_added, 'tag')} added, ${result.tags_replaced.toLocaleString()} replaced`);
      } else {
        toast.success(result.tags_added > 0 ? `${plural(result.tags_added, 'tag')} added` : 'The images already had these tags');
      }
    },
    onError: (error: unknown, { imageIds }, shown) => takeBack(error, 'The tags could not be added', imageIds, shown),
    onSettled: live.end,
  });

  // Remove tag from specific image
  const removeTagMutation = useMutation({
    mutationFn: ({ imageId, tagId }: { imageId: string; tagId: string }) =>
      projectImagesApi.removeTag(Number(projectId), imageId, tagId),
    onMutate: ({ imageId, tagId }) => showTags([imageId], (tags) => tags.filter(({ id }) => id !== tagId)),
    onSuccess: (_, { imageId }, shown) => {
      // The answer has the tags of the image, but the answers of two quick changes do not know of each other
      void refreshTags([imageId], shown);
      toast.success('Tag removed');
    },
    onError: (error: unknown, { imageId }, shown) => takeBack(error, 'The tag could not be removed', [imageId], shown),
    onSettled: live.end,
  });

  // Bulk remove tags mutation
  const bulkUntagMutation = useMutation({
    mutationFn: ({ imageIds, scope, tagIds }: TagTarget) =>
      scope
        ? projectImagesApi.bulkUntagScope(Number(projectId), scope, tagIds)
        : projectImagesApi.bulkUntag(Number(projectId), imageIds ?? [], tagIds),
    onMutate: ({ imageIds, tagIds }) => showTags(imageIds, (tags) => tags.filter(({ id }) => !tagIds.includes(id))),
    onSuccess: (_, { imageIds }, shown) => {
      void refreshTags(imageIds, shown);
      clearSelection();
      onTagged();
      toast.success('Tags removed');
    },
    onError: (error: unknown, { imageIds }, shown) => takeBack(error, 'The tags could not be removed', imageIds, shown),
    onSettled: live.end,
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

  const { mutate: addTags } = bulkTagMutation;
  const handleAddTagsToImage = useCallback(
    (imageId: string, tagIds: string[]) => {
      if (tagIds.length > 0) addTags({ imageIds: [imageId], tagIds });
    },
    [addTags]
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
