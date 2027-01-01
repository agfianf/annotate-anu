import { DEFAULT_CHIP_COLOR, getTextColorForBackground } from '@/lib/colors';
import { TAIL_LENGTH } from './badge-size';

/** One fact about the image on its tile. Long names are shortened in the middle, never at the end. */
export function MetadataBadge({ value, isPath, color = DEFAULT_CHIP_COLOR }: { value: string; isPath: boolean; color?: string }) {
  const split = isPath ? Math.max(0, value.length - TAIL_LENGTH) : value.length;
  return (
    <span
      title={value}
      className="flex max-w-full overflow-hidden whitespace-nowrap rounded-xs px-1.5 font-mono text-[10px] leading-[18px]"
      style={{ backgroundColor: color, color: getTextColorForBackground(color) }}
    >
      <span className="truncate">{value.slice(0, split)}</span>
      {split < value.length && <span className="shrink-0">{value.slice(split)}</span>}
    </span>
  );
}
