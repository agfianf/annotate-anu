/** The square in the colour of a tag or a detail. With `onChange` it is a button that opens the colour picker. */

import { ColorPickerPopup } from '@/components/ui/ColorPickerPopup';
import { useAnchor } from '@/hooks/useAnchor';

interface ColorDotProps {
  /** What the colour is for: the name of the tag, the group or the detail. */
  name: string;
  color: string;
  onChange?: (color: string) => void;
  /** Hidden on the images. */
  isFaded?: boolean;
}

export function ColorDot({ name, color, onChange, isFaded = false }: ColorDotProps) {
  const { button, anchor, isOpen, close, toggle } = useAnchor();
  const dot = <span className={`block size-2.5 shrink-0 rounded-xs ring-1 ring-inset ring-tint/25 transition-opacity ${isFaded ? 'opacity-40' : ''}`} style={{ backgroundColor: color }} />;
  if (!onChange) return dot;

  return (
    // The row below reacts to clicks as well
    <span className="flex shrink-0" onClick={(event) => event.stopPropagation()}>
      {/* 24 px to press, in the room of the square */}
      <button
        ref={button}
        type="button"
        onClick={toggle}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-label={`Change the colour of ${name}`}
        title={`Change the colour of ${name}`}
        className={`-m-[7px] rounded-xs p-[7px] transition-shadow hover:ring-1 hover:ring-inset hover:ring-(--control-line) focus-visible:outline-offset-0 ${isOpen ? 'ring-1 ring-inset ring-(--control-line)' : ''}`}
      >
        {dot}
      </button>
      <ColorPickerPopup selectedColor={color} onColorChange={onChange} isOpen={isOpen} onClose={close} anchorEl={anchor} title={name} />
    </span>
  );
}
