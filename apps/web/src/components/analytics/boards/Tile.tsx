import { useRef, type ReactNode } from 'react';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { InfoTip } from '../InfoTip';
import { cn } from '@/lib/utils';
import { useSteady } from './useSteady';

interface TileProps {
  title: string;
  info?: string;
  /** What the chart says, in a few words. */
  finding: string;
  /** How many images or objects the chart leaves out. */
  missing?: string;
  /** On the right of the name: the median, or a switch. */
  end?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** One chart of a board. Its name is what the eye looks for, and what it says is the quiet line below. The squared paper of the panel shows through. */
export function Tile({ title, info, finding, missing, end, className, children }: TileProps) {
  return (
    <section aria-label={title} className={cn('flex min-w-0 flex-col px-4 pb-3 pt-3.5 outline outline-rule @min-[560px]:px-5', className)}>
      <div className="flex min-h-6 items-center gap-1.5">
        <h4 className="type-name truncate text-gray-900">{title}</h4>
        {info && <InfoTip label={`About ${title.toLowerCase()}`}>{info}</InfoTip>}
        {end && <div className="type-figure ml-auto shrink-0 pl-2 text-gray-600">{end}</div>}
      </div>
      <p className="text-xs text-gray-600">{finding}</p>
      {missing && <p className="text-xs text-gray-600">{missing}</p>}
      <div className="flex flex-1 flex-col justify-end pt-4">{children}</div>
    </section>
  );
}

/** In the place of charts that have nothing to show: why, and what to do about it. */
export const Missing = ({ children }: { children: ReactNode }) => <p className="col-span-full px-4 py-4 text-sm text-gray-600 @min-[560px]:px-5">{children}</p>;

export interface BoardGroup {
  name: string;
  content: ReactNode;
}

/**
 * The groups of a board below each other, and their names above them to go to one. The name of a group stays in sight while its charts scroll.
 *
 * The tiles of a group share their lines, and their width follows the room of the charts and not the window.
 */
export function Board({ groups, top, isUpdating }: { groups: BoardGroup[]; /** Between the names and the charts. */ top: ReactNode; isUpdating: boolean }) {
  const board = useRef<HTMLDivElement>(null);
  const isReduced = useReducedMotion();
  const steady = useSteady(board);
  const goTo = (name: string) => board.current?.querySelector(`[data-group="${name}"]`)?.scrollIntoView({ block: 'start', behavior: isReduced ? 'auto' : 'smooth' });
  return (
    <div ref={board} {...steady} className="grid-paper min-h-full">
      <nav aria-label="Groups of charts" className="sticky top-0 z-30 flex h-9 items-center gap-4 overflow-x-auto border-b border-rule bg-white px-4 [scrollbar-width:none] @min-[560px]:px-5">
        {groups.map(({ name }) => (
          <button key={name} type="button" onClick={() => goTo(name)} className="h-full shrink-0 whitespace-nowrap text-xs font-medium text-brand-700 hover:underline focus-visible:-outline-offset-2">
            {name}
          </button>
        ))}
        <span role="status" className="ml-auto shrink-0 text-xs text-gray-600">{isUpdating && 'Updating'}</span>
      </nav>
      {top}
      {groups.map(({ name, content }) => (
        <section key={name} aria-label={name} data-group={name} className="scroll-mt-9">
          <h3 className="type-name sticky top-9 z-20 border-b border-rule bg-band px-4 py-1.5 text-gray-900 @min-[560px]:px-5">{name}</h3>
          <div className="grid grid-cols-1 gap-px overflow-hidden border-b border-rule @min-[560px]:grid-cols-6 @min-[1080px]:grid-cols-12">{content}</div>
        </section>
      ))}
    </div>
  );
}

/** Two or three choices next to each other. */
export function Switch<Value extends string>({ label, value, choices, onChange }: { label: string; value: Value; choices: Record<Value, string>; onChange: (value: Value) => void }) {
  return (
    <div role="group" aria-label={label} className="flex rounded-xs border border-(--control-line) font-sans">
      {(Object.keys(choices) as Value[]).map((choice) => (
        <button
          key={choice}
          type="button"
          aria-pressed={choice === value}
          onClick={() => onChange(choice)}
          className={cn('h-6 whitespace-nowrap px-2.5 text-xs font-medium focus-visible:-outline-offset-2', choice === value ? 'bg-primary text-primary-foreground' : 'bg-white text-gray-700 hover:bg-band')}
        >
          {choices[choice]}
        </button>
      ))}
    </div>
  );
}
