import { cn } from '@/lib/utils';

interface ToggleProps {
    /** For a label somewhere else. */
    id?: string;
    checked: boolean;
    onChange: (checked: boolean) => void;
    label?: string;
    /** Names the switch when nothing next to it does. */
    'aria-label'?: string;
    size?: 'sm' | 'md' | 'lg';
    disabled?: boolean;
}

const SIZES = {
    sm: { track: 'h-5 w-9', knob: 'h-3.5 w-3.5 group-has-checked:translate-x-3.5', text: 'text-sm' },
    md: { track: 'h-6 w-11', knob: 'h-4 w-4 group-has-checked:translate-x-5', text: 'text-sm' },
    lg: { track: 'h-8 w-14', knob: 'h-6 w-6 group-has-checked:translate-x-6', text: 'text-base' },
};

export default function Toggle({ id, checked, onChange, label, 'aria-label': ariaLabel, size = 'md', disabled = false }: ToggleProps) {
    const sizes = SIZES[size];
    return (
        <label className={cn('group flex items-center gap-2.5', disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer')}>
            <span className="relative flex items-center">
                <input
                    id={id}
                    type="checkbox"
                    role="switch"
                    aria-label={ariaLabel}
                    className="peer sr-only"
                    checked={checked}
                    onChange={(event) => onChange(event.target.checked)}
                    disabled={disabled}
                />
                <span
                    className={cn(
                        'rounded-(--kept-full,2px) bg-gray-400 transition-colors duration-150 peer-checked:bg-brand-600',
                        'peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand-600',
                        sizes.track
                    )}
                />
                <span
                    className={cn(
                        'absolute left-1 rounded-(--kept-full,2px) bg-knob shadow-sm quiet:shadow-none transition-transform duration-150 ease-out motion-reduce:transition-none',
                        sizes.knob
                    )}
                />
            </span>
            {label && <span className={cn('select-none font-medium text-gray-700', sizes.text)}>{label}</span>}
        </label>
    );
}
