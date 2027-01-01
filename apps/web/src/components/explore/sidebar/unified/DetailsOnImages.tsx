/** What is written on the images of the gallery: one row for each detail, with its colour and an eye. */

import { VisibilityToggleButton } from '@/components/ui/VisibilityToggleButton';
import type { MetadataFieldKey, UseExploreVisibilityReturn } from '@/hooks/useExploreVisibility';
import { cn } from '@/lib/utils';
import { ColorDot } from '../ColorDot';

const DETAILS: [field: MetadataFieldKey, name: string][] = [
  ['filename', 'File name'],
  ['width', 'Width'],
  ['height', 'Height'],
  ['fileSize', 'File size'],
  ['filepath', 'File path'],
  ['imageId', 'Image ID'],
];

export function DetailsOnImages({ visibility }: { visibility: UseExploreVisibilityReturn }) {
  return (
    <div role="group" aria-label="On the images">
      <div className="flex h-6 items-center justify-between">
        <span className="font-medium text-gray-900">On the images</span>
        <VisibilityToggleButton isVisible={visibility.isMetadataSectionVisible()} onToggle={visibility.toggleMetadataSection} size="md" visibleTitle="Hide all details" hiddenTitle="Show all details" className="-mr-1" />
      </div>
      <ul className="mt-1">
        {DETAILS.map(([field, name]) => {
          const isVisible = visibility.isMetadataVisible(field);
          return (
            <li key={field} className="flex h-7 items-center gap-2.5">
              <ColorDot name={name} color={visibility.getMetadataColor(field)} onChange={(color) => visibility.setMetadataColor(field, color)} isFaded={!isVisible} />
              <span className={cn('min-w-0 flex-1 truncate text-sm', isVisible ? 'text-gray-900' : 'text-gray-600')}>{name}</span>
              <VisibilityToggleButton isVisible={isVisible} onToggle={() => visibility.toggleMetadata(field)} size="md" visibleTitle={`Hide the ${name.toLowerCase()}`} hiddenTitle={`Show the ${name.toLowerCase()}`} className="-mr-1" />
            </li>
          );
        })}
      </ul>
    </div>
  );
}
