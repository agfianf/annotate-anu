import { Check, Plus, X, Trash2 } from '@/components/ui/icons';
import { useState, type KeyboardEvent } from 'react';
import { ColorPickerPopup } from '@/components/ui/ColorPickerPopup';

interface TagInput {
  id: string;
  name: string;
  color: string;
}

interface BatchTagCreationProps {
  /** Default color to use for new tags */
  categoryColor: string;
  /** Callback when tags are submitted */
  onSubmit: (tags: Array<{ name: string; color: string }>) => Promise<Array<{ name: string; color: string }>>;
  /** Callback when cancelled */
  onCancel: () => void;
}

// Generate unique ID for tag inputs
let nextId = 0;
function generateId() {
  return `tag-${Date.now()}-${nextId++}`;
}

export function BatchTagCreation({
  categoryColor,
  onSubmit,
  onCancel,
}: BatchTagCreationProps) {
  const [tagInputs, setTagInputs] = useState<TagInput[]>([
    { id: generateId(), name: '', color: categoryColor },
    { id: generateId(), name: '', color: categoryColor },
    { id: generateId(), name: '', color: categoryColor },
  ]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  /** The row whose colour picker is open, and the button it opened from. */
  const [picker, setPicker] = useState<{ id: string; anchor: HTMLElement } | null>(null);

  const handleNameChange = (id: string, name: string) => {
    setTagInputs((prev) =>
      prev.map((input) => (input.id === id ? { ...input, name } : input))
    );
  };

  const handleColorChange = (id: string, color: string) => {
    setTagInputs((prev) =>
      prev.map((input) => (input.id === id ? { ...input, color } : input))
    );
  };

  const handleAddRow = () => {
    setTagInputs((prev) => [
      ...prev,
      { id: generateId(), name: '', color: categoryColor },
    ]);
  };

  const handleRemoveRow = (id: string) => {
    if (tagInputs.length > 1) {
      setTagInputs((prev) => prev.filter((input) => input.id !== id));
    }
  };

  const [error, setError] = useState('');
  const handleSubmit = async () => {
    if (isSubmitting) return;
    // Filter out empty names
    const validTags = tagInputs
      .filter((input) => input.name.trim())
      .map((input) => ({
        name: input.name.trim(),
        color: input.color,
      }));

    if (validTags.length === 0) {
      return;
    }

    setIsSubmitting(true);
    try {
      const failed = await onSubmit(validTags);
      if (failed.length) {
        setTagInputs(failed.map(tag => ({ ...tag, id: generateId() })));
        setError(`${failed.length} tags could not be created. Only failed rows remain; correct them and retry.`);
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to create tags.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSubmit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onCancel();
    }
  };

  const validTagCount = tagInputs.filter((input) => input.name.trim()).length;

  return (
    <div className="space-y-3">
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
      {/* Tag Input Rows */}
      <div className="space-y-2">
        {tagInputs.map((input, index) => (
          <div key={input.id} className="flex items-center gap-2">
            {/* Tag Name Input */}
            <input
              type="text"
              value={input.name}
              onChange={(e) => handleNameChange(input.id, e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={`Tag ${index + 1} name...`}
              className="min-w-0 flex-1 bg-white px-2 py-1.5 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-brand-500"
              autoFocus={index === 0}
              disabled={isSubmitting}
            />

            {/* Color Picker Button */}
            <button
              type="button"
              onClick={(e) => setPicker(picker?.id === input.id ? null : { id: input.id, anchor: e.currentTarget })}
              className="w-6 h-6 shrink-0 rounded ring-1 ring-inset ring-black/10 hover:ring-gray-500 transition-shadow"
              style={{ backgroundColor: input.color }}
              title="Choose color"
              disabled={isSubmitting}
            />
            <ColorPickerPopup
              selectedColor={input.color}
              onColorChange={(color) => handleColorChange(input.id, color)}
              isOpen={picker?.id === input.id}
              onClose={() => setPicker(null)}
              anchorEl={picker?.id === input.id ? picker.anchor : null}
            />

            {/* Remove Row Button */}
            <button
              type="button"
              onClick={() => handleRemoveRow(input.id)}
              disabled={tagInputs.length <= 1 || isSubmitting}
              className={`p-1 rounded transition-colors ${
                tagInputs.length <= 1
                  ? 'text-gray-300 cursor-not-allowed'
                  : 'text-gray-500 hover:bg-red-50 hover:text-red-700'
              }`}
              title="Remove row"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>

      {/* Add Row Button */}
      <button
        type="button"
        onClick={handleAddRow}
        disabled={isSubmitting}
        className="w-full px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-100 border border-gray-300 border-dashed rounded transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
      >
        <Plus className="w-3.5 h-3.5" />
        Add another tag
      </button>

      {/* Actions */}
      <div className="flex items-center justify-between pt-2">
        <span className="text-xs text-slate-500">
          {validTagCount} valid tag{validTagCount !== 1 ? 's' : ''}
        </span>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={isSubmitting}
            className="px-3 py-1 text-xs font-medium text-gray-700 hover:bg-gray-200 rounded transition-colors flex items-center gap-1 disabled:opacity-50"
          >
            <X className="w-3 h-3" />
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={validTagCount === 0 || isSubmitting}
            className="px-3 py-1 text-xs font-medium text-primary-foreground bg-primary hover:bg-primary-hover disabled:opacity-50 disabled:cursor-not-allowed rounded transition-colors flex items-center gap-1"
          >
            <Check className="w-3 h-3" />
            {isSubmitting ? 'Creating...' : `Create ${validTagCount} Tag${validTagCount !== 1 ? 's' : ''}`}
          </button>
        </div>
      </div>
    </div>
  );
}
