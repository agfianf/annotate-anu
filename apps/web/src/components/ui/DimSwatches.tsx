import { DIM_LEVEL_MAP, type DimLevel } from '@/lib/appearance'
import { cn } from '@/lib/utils'

const LEVELS: [Exclude<DimLevel, 'none'>, string][] = [['light', 'Light'], ['subtle', 'Subtle'], ['medium', 'Medium'], ['strong', 'Strong'], ['very-strong', 'Very strong']]

/** How dark the surroundings of the annotations get, each level shown as it looks. */
export function DimSwatches({ value, onChange }: { value: DimLevel | null; onChange: (level: Exclude<DimLevel, 'none'>) => void }) {
  return LEVELS.map(([level, name]) => (
    <button
      key={level}
      type="button"
      aria-pressed={value === level}
      aria-label={name}
      title={`${name} (${Math.round(DIM_LEVEL_MAP[level] * 100)}%)`}
      onClick={() => onChange(level)}
      className={cn(
        'h-6 w-8 shrink-0 overflow-hidden rounded-xs border border-(--control-line) bg-[#ffffff] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600',
        value === level ? 'ring-2 ring-brand-600 ring-offset-1 ring-offset-white' : 'hover:border-gray-500'
      )}
    >
      <span className="block size-full bg-[#000000]" style={{ opacity: DIM_LEVEL_MAP[level] }} />
    </button>
  ))
}
