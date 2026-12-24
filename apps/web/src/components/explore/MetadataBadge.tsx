import { memo } from 'react';
import { DEFAULT_CHIP_COLOR, getTextColorForBackground } from '@/lib/colors';

export type MetadataField = 'filename' | 'width' | 'height' | 'fileSize' | 'imageId' | 'filepath';

/** Characters at the end of a file name that stay in view: numbered files differ only there. */
const TAIL_LENGTH = 9;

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
        fontSize: Math.max(10, Math.round(9.5 * scaleFactor)),
        lineHeight: 1.3,
        padding: `${Math.round(2 * scaleFactor)}px ${Math.round(5 * scaleFactor)}px`,
      }}
      title={value}
    >
      <span className="truncate">{value.slice(0, split)}</span>
      {split < value.length && <span className="shrink-0">{value.slice(split)}</span>}
    </div>
  );
});
