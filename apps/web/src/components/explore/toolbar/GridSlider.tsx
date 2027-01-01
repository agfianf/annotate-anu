import { Grid3X3, Square } from '@/components/ui/icons';
import { GRID_SIZES, GRID_SIZE_CONFIGS, type GridSize } from './gridSize';

/** How large the images are, in five steps. */
export function GridSlider({ value, onChange }: { value: GridSize; onChange: (size: GridSize) => void }) {
  const { label } = GRID_SIZE_CONFIGS[value];
  return (
    <label className="flex h-9 items-center gap-2 text-gray-600" title={`Size of the images: ${label.toLowerCase()} ( [ and ] )`}>
      <Grid3X3 className="size-4" />
      <input
        type="range"
        min={0}
        max={GRID_SIZES.length - 1}
        value={GRID_SIZES.indexOf(value)}
        aria-label="Size of the images"
        aria-valuetext={label}
        onChange={(event) => onChange(GRID_SIZES[Number(event.target.value)])}
        className="w-20 cursor-pointer accent-brand-600"
      />
      <Square className="size-4" />
    </label>
  );
}
