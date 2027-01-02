import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { DimSwatches } from '@/components/ui/DimSwatches';
import { Floating } from '@/components/ui/Floating';
import { ChevronDown, Sun } from '@/components/ui/icons';
import type { AnnotationDisplayState, DimLevel } from '@/hooks/useExploreVisibility';
import { cn } from '@/lib/utils';

const ON = 'border-brand-600 bg-brand-50 text-brand-800';

interface HighlightButtonProps {
  display: AnnotationDisplayState;
  onToggle: () => void;
  /** Turns the highlight on as well. */
  onDimLevel: (level: DimLevel) => void;
  className?: string;
}

/** Darkens everything but the annotations, as much as is chosen behind the arrow. Icons alone, because the bar they stand in is short of room. */
export function HighlightButton({ display, onToggle, onDimLevel, className }: HighlightButtonProps) {
  const isOn = display.highlightMode;
  const group = useRef<HTMLSpanElement>(null);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <span ref={group} className={cn('relative inline-flex', className)}>
      <Button
        variant="outline"
        size="sm"
        aria-pressed={isOn}
        aria-label="Highlight"
        title={`Highlight: ${isOn ? 'show everything again' : 'darken everything but the annotations'} (H)`}
        onClick={onToggle}
        className={cn('w-9 px-0', isOn && ON)}
      >
        <Sun />
      </Button>
      <Button
        variant="outline"
        size="sm"
        aria-expanded={anchor !== null}
        aria-label="How dark the rest is"
        title="How dark the rest is"
        onClick={() => setAnchor(anchor ? null : group.current)}
        className={cn('-ml-px w-5 px-0', isOn && ON)}
      >
        <ChevronDown className="size-3" />
      </Button>
      {anchor && <Levels anchor={anchor} value={isOn ? display.dimLevel : null} onChange={onDimLevel} onClose={() => setAnchor(null)} />}
    </span>
  );
}

interface LevelsProps {
  anchor: HTMLElement;
  value: DimLevel | null;
  onChange: (level: DimLevel) => void;
  onClose: () => void;
}

/** Stays open after a choice, to compare the levels on the images. */
function Levels({ anchor, value, onChange, onClose }: LevelsProps) {
  return (
    <Floating anchor={anchor} onClose={onClose} align="end" role="group" aria-label="How dark the rest is" className="p-3">
      <p className="mb-2 whitespace-nowrap text-xs text-gray-600">Darken the rest</p>
      <div className="flex gap-1.5">
        <DimSwatches value={value} onChange={onChange} />
      </div>
    </Floating>
  );
}
