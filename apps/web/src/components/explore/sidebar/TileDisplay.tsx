import { Eye, EyeOff } from '@/components/ui/icons';
import { DEFAULT_CHIP_COLOR } from '@/lib/colors';
import { ColorDot } from './ColorDot';
import { ON_HOVER } from './on-hover';

/** How the value of a filter is drawn on the tiles. */
export interface TileDisplayProps {
  isVisible?: boolean;
  onToggleVisibility?: () => void;
  displayColor?: string;
  onColorChange?: (color: string) => void;
}

/** The colour and the eye of a detail. The eye of a detail that is off shows under the pointer only. */
export function TileDisplay({ name, isVisible = true, onToggleVisibility, displayColor = DEFAULT_CHIP_COLOR, onColorChange }: TileDisplayProps & { name: string }) {
  if (!onToggleVisibility) return null;
  const Icon = isVisible ? Eye : EyeOff;
  const what = `${name.toLowerCase()} on the images`;
  return (
    <span className="flex h-6 shrink-0 items-center gap-2">
      {isVisible && <ColorDot name={name} color={displayColor} onChange={onColorChange} />}
      <span className={isVisible ? undefined : ON_HOVER}>
        <button
          type="button"
          onClick={onToggleVisibility}
          aria-pressed={isVisible}
          aria-label={`Show ${what}`}
          title={`${isVisible ? 'Hide' : 'Show'} ${what}`}
          className="grid size-6 place-items-center rounded-xs text-gray-600 transition-colors hover:bg-tint/5 hover:text-gray-900"
        >
          <Icon className="size-3.5" />
        </button>
      </span>
    </span>
  );
}
