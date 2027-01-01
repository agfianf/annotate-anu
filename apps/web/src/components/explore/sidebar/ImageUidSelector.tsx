/** Filters the gallery down to chosen images, found by file name or by pasting an image ID. */

import { useQuery } from '@tanstack/react-query';
import { useDeferredValue, useMemo, useState } from 'react';
import { useAuthenticatedImage } from '@/hooks/useAuthenticatedImage';
import { getAbsoluteThumbnailUrl, projectImagesApi } from '@/lib/data-management-client';
import { plural } from '@/lib/format';
import { FilterDropdown } from './FilterDropdown';
import type { TileDisplayProps } from './TileDisplay';

/** Fewer characters are more likely part of a file name than the start of an ID. */
const ID_LENGTH = 8;

interface ImageUidSelectorProps extends TileDisplayProps {
  projectId: string;
  selectedImageIds: string[];
  onSelectionChange: (imageIds: string[]) => void;
}

export function ImageUidSelector({ projectId, selectedImageIds, onSelectionChange, ...display }: ImageUidSelectorProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const query = useDeferredValue(search).trim().toLowerCase();

  const { data: images = [], isPending, error, refetch, isFetching } = useQuery({
    queryKey: ['project-image-names', projectId],
    queryFn: ({ signal }) => projectImagesApi.listNames(projectId, signal),
    enabled: isOpen,
  });
  const shown = useMemo(
    () => (query ? images.filter(({ id, filename }) => filename.toLowerCase().includes(query) || (query.length >= ID_LENGTH && id.startsWith(query))) : images),
    [images, query]
  );

  return (
    <FilterDropdown
      {...display}
      title="Image ID"
      placeholder="Any image"
      chosenLabel={selectedImageIds.length > 0 ? plural(selectedImageIds.length, 'image') : undefined}
      isOpen={isOpen}
      onToggleOpen={() => setIsOpen((open) => !open)}
      search={search}
      onSearchChange={setSearch}
      searchLabel="File name or image ID"
      items={shown}
      itemKey={(image) => image.id}
      isSelected={(image) => selectedImageIds.includes(image.id)}
      onToggleItem={({ id }) =>
        onSelectionChange(selectedImageIds.includes(id) ? selectedImageIds.filter((other) => other !== id) : [...selectedImageIds, id])
      }
      renderItem={(image) => (
        <>
          <span className="size-9 shrink-0 overflow-hidden rounded-xs bg-band">
            <Thumbnail url={getAbsoluteThumbnailUrl(image.thumbnail_url)} />
          </span>
          <span className="min-w-0 flex-1" title={image.id}>
            <span className="block truncate font-medium">{image.filename}</span>
            <span className="type-figure block truncate text-gray-600">{image.id}</span>
          </span>
        </>
      )}
      rowHeight={48}
      isLoading={isPending}
      loadingLabel="Loading images"
      error={error}
      errorTitle="Could not load the images"
      onRetry={() => refetch()}
      isRetrying={isFetching}
      emptyLabel={images.length === 0 ? 'This project has no images' : 'No image matches the search'}
      onClear={selectedImageIds.length > 0 ? () => onSelectionChange([]) : undefined}
    />
  );
}

function Thumbnail({ url }: { url: string | null }) {
  const { blobUrl } = useAuthenticatedImage(url);
  return blobUrl ? <img src={blobUrl} alt="" className="h-full w-full object-cover" /> : null;
}
