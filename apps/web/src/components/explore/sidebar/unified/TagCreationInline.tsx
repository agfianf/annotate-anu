import { getApiErrorMessage } from '@/lib/api-error';
import { Check, X } from '@/components/ui/icons';
import { useState, type KeyboardEvent } from 'react';
import { ColorPickerPopup } from '@/components/ui/ColorPickerPopup';

interface TagCreationInlineProps {
  /** Callback when tag is created */
  onCreate: (name: string, color: string) => void | Promise<unknown>;
  /** Callback when cancelled */
  onCancel: () => void;
  /** Optional: default color to use */
  defaultColor?: string;
  /** Optional: category ID for nested tag creation */
  categoryId?: string | null;
}

export function TagCreationInline({
  onCreate,
  onCancel,
  defaultColor = '#F97316',
  categoryId,
}: TagCreationInlineProps) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [selectedColor, setSelectedColor] = useState(defaultColor);
  const [pickerAnchor, setPickerAnchor] = useState<HTMLElement | null>(null);
  const showColorPicker = pickerAnchor !== null;

  const handleSubmit = async () => {
    if (pending || !name.trim()) return;
    setPending(true);
    setError('');
    try {
      await onCreate(name.trim(), selectedColor);
      setName('');
    } catch (error) {
      setError(getApiErrorMessage(error, 'Unable to create. Your draft has been kept.'));
    } finally { setPending(false); }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSubmit();
    } else if (e.key === 'Escape' && !pending) {
      e.preventDefault();
      onCancel();
    }
  };

  return (
    <div className="rounded-lg bg-gray-50 p-3 space-y-2 animate-in slide-in-from-top-1 duration-200">
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
      {/* Name Input */}
      <input
        type="text"
        disabled={pending}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={categoryId ? 'Tag name...' : 'Uncategorized tag name...'}
        className="w-full bg-white px-2 py-1.5 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-brand-500"
        autoFocus
      />

      {/* Color Picker */}
      <div className="flex items-center gap-2">
        <span className="text-xs text-slate-600 font-medium">Color:</span>
        <button
          type="button"
          onClick={(e) => setPickerAnchor(showColorPicker ? null : e.currentTarget)}
          className="flex items-center gap-2 px-2 py-1 border border-gray-300 rounded bg-white hover:bg-gray-100 transition-colors"
        >
          <div
            className="w-5 h-5 rounded border border-gray-300"
            style={{ backgroundColor: selectedColor }}
          />
          <span className="text-xs text-gray-600">{selectedColor}</span>
        </button>
        <ColorPickerPopup
          selectedColor={selectedColor}
          onColorChange={setSelectedColor}
          isOpen={showColorPicker}
          onClose={() => setPickerAnchor(null)}
          anchorEl={pickerAnchor}
        />
      </div>

      {/* Actions */}
      <div className="flex items-center gap-2 justify-end">
        <button
          disabled={pending}
          onClick={onCancel}
          className="px-3 py-1 text-xs font-medium text-gray-700 hover:bg-gray-200 rounded transition-colors flex items-center gap-1"
        >
          <X className="w-3 h-3" />
          Cancel
        </button>
        <button
          onClick={handleSubmit}
          disabled={pending || !name.trim()}
          className="px-3 py-1 text-xs font-medium text-primary-foreground bg-primary hover:bg-primary-hover disabled:opacity-50 disabled:cursor-not-allowed rounded transition-colors flex items-center gap-1"
        >
          <Check className="w-3 h-3" />
          Create Tag
        </button>
      </div>
    </div>
  );
}
