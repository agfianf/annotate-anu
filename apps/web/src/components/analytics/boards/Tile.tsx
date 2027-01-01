import type { ReactNode } from 'react';
import { InfoTip } from '../InfoTip';
import { cn } from '@/lib/utils';

interface TileProps {
  title: string;
  info?: string;
  /** What the chart says, in a few words. */
  finding: string;
  /** On the right of the name: the median, or a switch. */
  end?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** One chart of a board, with what it says above it. */
export function Tile({ title, info, finding, end, className, children }: TileProps) {
  return (
    <section aria-label={title} className={cn('flex min-w-0 flex-col bg-white px-4 pb-4 pt-3.5 outline outline-rule @min-[560px]:px-5', className)}>
      <div className="flex min-h-7 items-center gap-1.5">
        <h3 className="type-column truncate text-gray-600">{title}</h3>
        {info && <InfoTip label={`About ${title.toLowerCase()}`}>{info}</InfoTip>}
        {end && <div className="type-figure ml-auto shrink-0 pl-2 text-gray-600">{end}</div>}
      </div>
      <p className="type-finding mb-3.5 text-gray-900">{finding}</p>
      <div className="flex flex-1 flex-col justify-end">{children}</div>
    </section>
  );
}

/** The tiles lie on one sheet and share their lines. Their width follows the room of the charts and not the window. */
export const Board = ({ children }: { children: ReactNode }) => (
  <div className="grid grid-cols-1 gap-px overflow-hidden border-b border-rule @min-[560px]:grid-cols-6 @min-[1080px]:grid-cols-12">{children}</div>
);

/** Words below a chart, each at its place from 0 to 1. The first and the last stay inside. */
export function AxisWords({ words }: { words: readonly (readonly [place: number, word: string])[] }) {
  return (
    <div aria-hidden="true" className="type-figure relative mt-1.5 h-4 text-gray-600">
      {words.map(([place, word], at) => (
        <span key={word} className="absolute whitespace-nowrap" style={{ left: `${100 * place}%`, transform: at === 0 ? undefined : `translateX(${at === words.length - 1 ? -100 : -50}%)` }}>
          {word}
        </span>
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
          className={cn('h-6 whitespace-nowrap px-2.5 text-xs font-medium focus-visible:-outline-offset-2', choice === value ? 'bg-primary text-primary-foreground' : 'text-gray-700 hover:bg-band')}
        >
          {choices[choice]}
        </button>
      ))}
    </div>
  );
}
