import { useState } from 'react';
import { cn } from '@/lib/utils';
import { ColorPickerPopup } from './ColorPickerPopup';
import { ChevronDown } from './icons';

interface ColorFieldProps {
  value: string;
  onChange: (color: string) => void;
  /** What the colour is for, such as "Colour of car". */
  label: string;
  /** Words next to the swatch, such as the name of the colour. The field then fills its column. */
  text?: string;
}

/** A swatch that opens the colour picker. */
export function ColorField({ value, onChange, label, text }: ColorFieldProps) {
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <button
        ref={setButton}
        type="button"
        onClick={() => setIsOpen((open) => !open)}
        aria-label={label}
        aria-expanded={isOpen}
        title={label}
        className={cn(
          'flex shrink-0 items-center rounded-(--kept-lg,2px) border border-gray-300 bg-white transition-colors hover:border-brand-500',
          text ? 'h-[38px] w-full gap-2 bg-[var(--field)] px-[11px] text-sm font-normal text-gray-900' : 'h-10 w-10 justify-center'
        )}
      >
        <span className={cn('shrink-0 rounded-(--kept-sm,2px) border border-black/10', text ? 'size-4' : 'h-6 w-6')} style={{ backgroundColor: value }} />
        {text && (
          <>
            <span className="min-w-0 flex-1 truncate text-left">{text}</span>
            <ChevronDown className="size-3.5 shrink-0 text-gray-600" />
          </>
        )}
      </button>
      <ColorPickerPopup
        selectedColor={value}
        onColorChange={onChange}
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        anchorEl={button}
      />
    </>
  );
}
