/** What can be done with the chosen bars of a chart. It stands in the title row of the chart, where room is kept for it. */

import { Button } from '@/components/ui/button';

interface SelectionActionBarProps {
  selectionCount: number;
  onApply: () => void;
  onClear: () => void;
}

export function SelectionActionBar({ selectionCount, onApply, onClear }: SelectionActionBarProps) {
  if (selectionCount === 0) return null;

  return (
    <div role="toolbar" aria-label="Chosen bars" className="flex items-center gap-1">
      <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={onClear}>
        Clear
      </Button>
      <Button size="sm" className="h-7 px-2.5 text-xs" onClick={onApply}>
        Filter images
      </Button>
    </div>
  );
}
