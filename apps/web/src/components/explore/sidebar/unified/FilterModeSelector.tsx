/** Whether an image has to carry one of the chosen tags or all of them. Shown once tags are chosen. */

type MatchMode = 'AND' | 'OR';

interface FilterModeSelectorProps {
  includeMode: MatchMode;
  excludeMode: MatchMode;
  onIncludeModeChange: (mode: MatchMode) => void;
  onExcludeModeChange: (mode: MatchMode) => void;
  hasIncludedTags: boolean;
  hasExcludedTags: boolean;
}

function ModeRow({ label, mode, onChange }: { label: string; mode: MatchMode; onChange: (mode: MatchMode) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex items-center justify-between gap-2 text-xs text-gray-700">
      <span>{label}</span>
      <div className="flex shrink-0 divide-x divide-rule rounded-xs border border-rule">
        {(['OR', 'AND'] as const).map((option) => (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={mode === option}
            onClick={() => onChange(option)}
            className={`h-6 px-2.5 font-medium transition-colors ${mode === option ? 'bg-brand-50 text-brand-700' : 'text-gray-600 hover:bg-band hover:text-gray-900'}`}
          >
            {option === 'OR' ? 'Any' : 'All'}
          </button>
        ))}
      </div>
    </div>
  );
}

export function FilterModeSelector({ includeMode, excludeMode, onIncludeModeChange, onExcludeModeChange, hasIncludedTags, hasExcludedTags }: FilterModeSelectorProps) {
  if (!hasIncludedTags && !hasExcludedTags) return null;
  return (
    <div className="space-y-2 px-3 py-2.5">
      {hasIncludedTags && <ModeRow label="Tags an image must have" mode={includeMode} onChange={onIncludeModeChange} />}
      {hasExcludedTags && <ModeRow label="Tags that hide an image" mode={excludeMode} onChange={onExcludeModeChange} />}
    </div>
  );
}
