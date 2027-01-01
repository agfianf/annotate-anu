import { cn } from '@/lib/utils';

interface ViewSwitchProps<Value extends string> {
  label: string;
  value: Value;
  choices: readonly { value: Value; name: string; hint: string }[];
  onChange: (value: Value) => void;
}

/** Two ways to look at the same, side by side. */
export function ViewSwitch<Value extends string>({ label, value, choices, onChange }: ViewSwitchProps<Value>) {
  return (
    <div role="group" aria-label={label} className="flex shrink-0">
      {choices.map((choice) => (
        <button
          key={choice.value}
          type="button"
          aria-pressed={choice.value === value}
          title={choice.hint}
          onClick={() => choice.value !== value && onChange(choice.value)}
          className={cn(
            'relative -ml-px h-7 border px-2.5 text-xs font-medium transition-colors first:ml-0 first:rounded-l-xs last:rounded-r-xs focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-brand-600',
            choice.value === value ? 'z-[1] border-brand-600 bg-brand-50 text-brand-800' : 'border-(--control-line) bg-white text-gray-700 hover:bg-brand-50'
          )}
        >
          {choice.name}
        </button>
      ))}
    </div>
  );
}
