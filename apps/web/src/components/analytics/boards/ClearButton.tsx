/** Takes the filter of one chart off, at the right end below it. */
export const ClearButton = ({ of, onClick }: { of: string; onClick: () => void }) => (
  <button type="button" onClick={onClick} aria-label={`Clear ${of}`} className="ml-auto shrink-0 rounded-xs py-1 text-xs font-medium text-brand-700 hover:underline">
    Clear
  </button>
);

/** The line below a chart without handles: how to choose in it, and the way back. */
export const ChooseLine = ({ of, hint, isChosen, onClear }: { of: string; hint: string; isChosen: boolean; onClear: () => void }) => (
  <p className="mt-1.5 flex h-6 items-center text-xs text-gray-600">
    {hint}
    {isChosen && <ClearButton of={of} onClick={onClear} />}
  </p>
);
