import { useState } from 'react';
import { ColorPickerPopup } from './ColorPickerPopup';

interface ColorFieldProps {
  value: string;
  onChange: (color: string) => void;
  /** What the colour is for, such as "Colour of car". */
  label: string;
}

/** A swatch that opens the colour picker. */
export function ColorField({ value, onChange, label }: ColorFieldProps) {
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
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-gray-300 bg-white transition-colors hover:border-emerald-500"
      >
        <span className="h-6 w-6 rounded border border-black/10" style={{ backgroundColor: value }} />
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
