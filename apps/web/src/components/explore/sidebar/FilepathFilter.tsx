/** Filters the gallery by the folders the images are in. */

import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { FolderOpen } from '@/components/ui/icons';
import { projectImagesApi } from '@/lib/data-management-client';
import { plural } from '@/lib/format';
import { FilterDropdown } from './FilterDropdown';
import type { TileDisplayProps } from './TileDisplay';

interface FilepathFilterProps extends TileDisplayProps {
  projectId: string;
  selectedPaths: string[];
  onSelectionChange: (paths: string[]) => void;
}

export function FilepathFilter({ projectId, selectedPaths, onSelectionChange, ...display }: FilepathFilterProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');

  const { data: folders = [], isPending, error, refetch, isFetching } = useQuery({
    queryKey: ['project-image-folders', projectId],
    queryFn: ({ signal }) => projectImagesApi.listFolders(projectId, signal),
    enabled: isOpen,
  });
  const shown = useMemo(() => folders.filter((path) => path.toLowerCase().includes(search.toLowerCase())), [folders, search]);

  return (
    <FilterDropdown
      {...display}
      title="Folders"
      placeholder="Any folder"
      chosenLabel={selectedPaths.length > 0 ? plural(selectedPaths.length, 'folder') : undefined}
      isOpen={isOpen}
      onToggleOpen={() => setIsOpen((open) => !open)}
      search={search}
      onSearchChange={setSearch}
      searchLabel="Search folders"
      items={shown}
      itemKey={(path) => path || '/root'}
      isSelected={(path) => selectedPaths.includes(path)}
      onToggleItem={(path) =>
        onSelectionChange(selectedPaths.includes(path) ? selectedPaths.filter((other) => other !== path) : [...selectedPaths, path])
      }
      renderItem={(path) => (
        <span className="flex min-w-0 flex-1 items-center gap-1.5" style={{ paddingLeft: Math.min((path.match(/\//g) ?? []).length, 4) * 10 }} title={path}>
          <FolderOpen className="size-3.5 shrink-0 text-gray-600" />
          <span className="truncate">{path || 'Not in a folder'}</span>
        </span>
      )}
      rowHeight={32}
      isLoading={isPending}
      loadingLabel="Loading folders"
      error={error}
      errorTitle="Could not load the folders"
      onRetry={() => refetch()}
      isRetrying={isFetching}
      emptyLabel={folders.length === 0 ? 'This project has no images' : 'No folder matches the search'}
      onSelectAll={() => onSelectionChange(shown)}
      onClear={selectedPaths.length > 0 ? () => onSelectionChange([]) : undefined}
    />
  );
}
