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
    <div role="radiogroup" aria-label={label} className="flex items-center justify-between gap-2 text-xs text-gray-800">
      <span>{label}</span>
      <div className="flex rounded-md border border-gray-300 p-0.5">
        {(['OR', 'AND'] as const).map((option) => (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={mode === option}
            onClick={() => onChange(option)}
            className={`rounded px-2 py-0.5 font-medium transition-colors ${mode === option ? 'bg-emerald-100 text-emerald-900' : 'text-gray-700 hover:bg-gray-100'}`}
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
