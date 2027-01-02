import { Floating } from '@/components/ui/Floating'
import { X } from '@/components/ui/icons'
import { PRESET_COLORS } from '@/lib/colors'

interface ColorPickerPopupProps {
  selectedColor: string
  onColorChange: (color: string) => void
  isOpen: boolean
  onClose: () => void
  anchorEl: HTMLElement | null
  /** Optional title to display in the popup header */
  title?: string
}

export function ColorPickerPopup({
  selectedColor,
  onColorChange,
  isOpen,
  onClose,
  anchorEl,
  title = 'Pick a colour'
}: ColorPickerPopupProps) {
  if (!isOpen || !anchorEl) return null

  return (
    <Floating id="color-picker-portal" anchor={anchorEl} onClose={onClose} role="dialog" aria-label={title} className="w-55 overflow-y-auto p-3">
      {/* Header */}
      <div className="flex items-center justify-between mb-2">
        <h4 className="text-xs font-medium text-gray-700">{title}</h4>
        <button type="button" onClick={onClose} className="rounded-xs p-1 text-gray-600 hover:text-gray-900" aria-label="Close">
          <X className="w-3 h-3" />
        </button>
      </div>

      {/* Preset Colors Grid */}
      <div className="grid grid-cols-5 gap-1.5 mb-2">
        {PRESET_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            onClick={() => {
              onColorChange(color)
              onClose()
            }}
            className={`w-8 h-8 rounded-xs transition-transform duration-150 ${
              selectedColor === color
                ? 'ring-2 ring-brand-500 ring-offset-1 scale-110'
                : 'hover:scale-105'
            }`}
            style={{ backgroundColor: color }}
            data-start={selectedColor === color || undefined}
            title={color}
            aria-label={color}
            aria-pressed={selectedColor === color}
          />
        ))}
      </div>

      {/* Custom Color Section */}
      <div className="pt-2 border-t border-rule">
        <div className="flex items-center gap-2">
          <div className="relative w-7 h-7 flex-shrink-0 aspect-square rounded-xs border border-gray-300 overflow-hidden">
            <input
              type="color"
              aria-label="Custom colour"
              value={selectedColor}
              onChange={(e) => onColorChange(e.target.value)}
              className="absolute inset-0 w-[200%] h-[200%] -top-2 -left-2 cursor-pointer border-none"
            />
          </div>
          <input
            type="text"
            aria-label="Colour code"
            value={selectedColor}
            onChange={(e) => {
              const value = e.target.value
              if (value.match(/^#[0-9A-Fa-f]{0,6}$/)) {
                onColorChange(value)
              }
            }}
            placeholder="#268BEB"
            className="min-w-0 flex-1 h-7 px-2 text-xs font-mono border border-(--control-line) rounded-xs focus:border-brand-500 focus:outline-none"
          />
        </div>
      </div>

      {/* Current Color Display */}
      <div className="mt-2 pt-2 border-t border-rule flex items-center justify-between">
        <span className="text-xs text-gray-600">Current:</span>
        <div className="flex items-center gap-2">
          <div
            className="w-4 h-4 rounded-xs border border-gray-300"
            style={{ backgroundColor: selectedColor }}
          />
          <span className="text-xs font-mono text-gray-900">{selectedColor}</span>
        </div>
      </div>
    </Floating>
  )
}
