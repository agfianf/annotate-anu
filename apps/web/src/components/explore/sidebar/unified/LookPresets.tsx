import type { AnnotationDisplayState } from '@/hooks/useExploreVisibility';
import { LOOKS, lookOf, type ExploreLook } from '@/lib/explore-looks';
import { cn } from '@/lib/utils';

const LINES: Record<ExploreLook['strokeWidth'], number> = { thin: 0.75, normal: 1.5, medium: 2.25, thick: 3.5, 'extra-thick': 4.5 };
const FILLS: Record<ExploreLook['fillOpacity'], number> = { none: 0, light: 0.18, medium: 0.3, strong: 0.5, solid: 0.7 };

/** Two shapes on a picture, drawn with the look. */
function Preview({ look }: { look: ExploreLook }) {
  const shape = (color: string) => ({ stroke: color, strokeWidth: LINES[look.strokeWidth], fill: color, fillOpacity: FILLS[look.fillOpacity], strokeLinejoin: 'round' as const });
  return (
    <svg viewBox="0 0 48 32" aria-hidden="true" className="block h-8 w-full bg-[#34343c]">
      <rect x="7" y="11" width="16" height="14" {...shape('#6d8eff')} />
      <path d="M28 23 L31 11 L39 9 L42 17 L38 25 Z" {...shape('#ffb454')} />
      {look.showLabels && <path fill="#ffffff" d="M7 6h11v2H7zM30 4h11v2H30z" />}
    </svg>
  );
}

/** Ready-made looks for the annotations, each shown as it looks. */
export function LookPresets({ display, onChange }: { display: AnnotationDisplayState; onChange: (look: ExploreLook) => void }) {
  const chosen = lookOf(display);
  return (
    <div role="group" aria-label="Looks of the annotations" className="grid auto-cols-fr grid-flow-col gap-1.5">
      {LOOKS.map(({ name, description, look }) => {
        const isChosen = name === chosen?.name;
        return (
          <button
            key={name}
            type="button"
            aria-pressed={isChosen}
            title={description}
            onClick={() => onChange(look)}
            className={cn('group min-w-0 rounded-xs text-xs transition-colors', isChosen ? 'font-medium text-gray-900' : 'text-gray-600 hover:text-gray-900')}
          >
            <span className={cn('block overflow-hidden rounded-xs border', isChosen ? 'border-brand-500 ring-1 ring-brand-500' : 'border-rule group-hover:border-gray-500')}>
              <Preview look={look} />
            </span>
            <span className="mt-1 block truncate">{name}</span>
          </button>
        );
      })}
    </div>
  );
}
