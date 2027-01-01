/** The dot in the colour of a tag or a detail. With `onChange` it is a button that opens the colour picker. */

import { useState } from 'react';
import { ColorPickerPopup } from '@/components/ui/ColorPickerPopup';

interface ColorDotProps {
  /** What the colour is for: the name of the tag, the group or the detail. */
  name: string;
  color: string;
  onChange?: (color: string) => void;
  /** Hidden on the images. */
  isFaded?: boolean;
}

export function ColorDot({ name, color, onChange, isFaded = false }: ColorDotProps) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const isOpen = anchor !== null;
  const dot = <span className={`block h-2.5 w-2.5 shrink-0 rounded-full transition-opacity ${isFaded ? 'opacity-40' : ''}`} style={{ backgroundColor: color }} />;
  if (!onChange) return dot;

  const close = () => {
    anchor?.focus();
    setAnchor(null);
  };

  return (
    // The row below reacts to clicks as well, and clicks in the picker reach it through React
    <span
      className="flex shrink-0"
      onClick={(event) => event.stopPropagation()}
      // Escape closes the picker, and not the whole panel with it
      onKeyDown={(event) => isOpen && event.key === 'Escape' && event.preventDefault()}
    >
      {/* 24 px to press, in the room of the dot */}
      <button
        type="button"
        onClick={(event) => setAnchor(isOpen ? null : event.currentTarget)}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-label={`Change the colour of ${name}`}
        title={`Change the colour of ${name}`}
        className={`-m-[7px] rounded-full p-[7px] transition-shadow hover:ring-1 hover:ring-inset hover:ring-gray-400 focus-visible:outline-offset-0 ${isOpen ? 'ring-1 ring-inset ring-gray-400' : ''}`}
      >
        {dot}
      </button>
      <ColorPickerPopup selectedColor={color} onColorChange={onChange} isOpen={isOpen} onClose={close} anchorEl={anchor} title={name} />
    </span>
  );
}
