import { Button } from '@/components/ui/button';
import { Sun } from '@/components/ui/icons';
import { cn } from '@/lib/utils';

/** Darkens everything but the annotations. An icon alone, because the bar it stands in is short of room. */
export function HighlightButton({ isOn, onToggle, className }: { isOn: boolean; onToggle: () => void; className?: string }) {
  return (
    <Button
      variant="outline"
      size="sm"
      aria-pressed={isOn}
      aria-label="Highlight"
      title={`Highlight: ${isOn ? 'show everything again' : 'darken everything but the annotations'} (H)`}
      onClick={onToggle}
      className={cn('w-9 px-0', isOn && 'border-brand-600 bg-brand-50 text-brand-800', className)}
    >
      <Sun />
    </Button>
  );
}
