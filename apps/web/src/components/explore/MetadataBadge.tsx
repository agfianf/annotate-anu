import { memo } from 'react';
import { DEFAULT_CHIP_COLOR, getTextColorForBackground } from '@/lib/colors';
import { TAIL_LENGTH, badgeFontSize, badgePadding } from './badge-size';

export type MetadataField = 'filename' | 'width' | 'height' | 'fileSize' | 'imageId' | 'filepath';

interface MetadataBadgeProps {
  field: MetadataField;
  value: string;
  scaleFactor: number;
  color?: string;
}

/** One fact about the image on its tile. Long names are shortened in the middle, never at the end. */
export const MetadataBadge = memo(function MetadataBadge({ field, value, scaleFactor, color = DEFAULT_CHIP_COLOR }: MetadataBadgeProps) {
  const isPath = field === 'filename' || field === 'filepath';
  const split = isPath ? Math.max(0, value.length - TAIL_LENGTH) : value.length;
  return (
    <div
      className="flex max-w-full overflow-hidden whitespace-nowrap rounded font-medium tabular-nums shadow-sm"
      style={{
        backgroundColor: color,
        color: getTextColorForBackground(color),
        fontSize: badgeFontSize(scaleFactor),
        lineHeight: 1.3,
        padding: `${Math.round(2 * scaleFactor)}px ${badgePadding(scaleFactor)}px`,
      }}
      title={value}
    >
      <span className="truncate">{value.slice(0, split)}</span>
      {split < value.length && <span className="shrink-0">{value.slice(split)}</span>}
    </div>
  );
});
