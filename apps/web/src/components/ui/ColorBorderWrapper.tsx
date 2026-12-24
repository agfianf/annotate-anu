import { useState, type ReactNode } from 'react'
import { ColorPickerPopup } from './ColorPickerPopup'

interface ColorBorderWrapperProps {
  /** Current color for the border */
  color: string
  /** Callback when color changes */
  onColorChange: (color: string) => void
  /** Title to display in the color picker popup */
  title: string
  /** Children to wrap */
  children: ReactNode
  /** Additional className for the container */
  className?: string
}

export function ColorBorderWrapper({
  color,
  onColorChange,
  title,
  children,
  className = '',
}: ColorBorderWrapperProps) {
  const [isHovered, setIsHovered] = useState(false)
  const [pickerAnchor, setPickerAnchor] = useState<HTMLElement | null>(null)
  const isPickerOpen = pickerAnchor !== null

  const handleBorderClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation()
    setPickerAnchor(e.currentTarget)
  }

  const handleColorChange = (newColor: string) => {
    onColorChange(newColor)
  }

  const handleClose = () => {
    setPickerAnchor(null)
  }

  return (
    <div className={`relative ${className}`}>
      {/* Clickable color border */}
      <div
        className="absolute left-0 top-0 bottom-0 cursor-pointer transition-all duration-150 rounded-l-sm"
        style={{
          width: isHovered || isPickerOpen ? '8px' : '3px',
          backgroundColor: color,
        }}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        onClick={handleBorderClick}
        title={`Click to change ${title.toLowerCase()} color`}
      />

      {/* Content with padding for border */}
      <div
        className="transition-all duration-150"
        style={{
          paddingLeft: isHovered || isPickerOpen ? '12px' : '7px',
        }}
      >
        {children}
      </div>

      {/* Color Picker Popup */}
      <ColorPickerPopup
        selectedColor={color}
        onColorChange={handleColorChange}
        isOpen={isPickerOpen}
        onClose={handleClose}
        anchorEl={pickerAnchor}
        title={title}
      />
    </div>
  )
}
