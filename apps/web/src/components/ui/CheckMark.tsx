import { Check, Minus } from '@/components/ui/icons';
import { cn } from '@/lib/utils';

/** `out` leaves images out, `some` stands for a group whose tags differ. */
export type CheckState = 'off' | 'on' | 'out' | 'some';

const LOOKS: Record<CheckState, string> = {
  off: 'border-gray-400 bg-white',
  on: 'border-brand-600 bg-brand-600 text-white',
  out: 'border-red-600 bg-red-600 text-white',
  some: 'border-brand-600 bg-white',
};

/** The box of a filter. The button around it says what it does. */
export function CheckMark({ state, className }: { state: CheckState; className?: string }) {
  return (
    <span aria-hidden="true" className={cn('grid size-4 shrink-0 place-items-center rounded-xs border transition-colors', LOOKS[state], className)}>
      {state === 'on' && <Check className="size-3" strokeWidth={2.5} />}
      {state === 'out' && <Minus className="size-3" strokeWidth={2.5} />}
      {state === 'some' && <span className="size-1.5 bg-brand-600" />}
    </span>
  );
}
