import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Palette } from '@/components/ui/icons'
import { usePopover } from '@/hooks/usePopover'
import { PRESETS, ownLookOf, presetOf, withLook, type AppearanceSettings, type Look } from '@/lib/appearance'

interface PresetsProps {
  settings: AppearanceSettings
  onChange: (settings: AppearanceSettings) => void
}

/** Two shapes drawn with the look, as thick and as filled as they get on the canvas. */
const Preview = ({ look }: { look: Look }) => {
  const shape = (color: string) => ({ stroke: color, strokeWidth: look.strokeWidth, fill: color, fillOpacity: look.fillOpacity / 100, strokeLinejoin: 'round' as const })
  return (
    <svg viewBox="0 0 48 32" aria-hidden="true" className="block h-8 w-full bg-[#34343c]">
      <rect x="7" y="11" width="16" height="14" {...shape('#6d8eff')} />
      <path d="M28 23 L31 11 L39 9 L42 17 L38 25 Z" {...shape('#ffb454')} />
      {look.showLabels && (
        <>
          <rect x="7" y="6" width="11" height="2" fill="#ffffff" />
          <rect x="30" y="4" width="11" height="2" fill="#ffffff" />
        </>
      )}
    </svg>
  )
}

/** Ready-made looks for the shapes, each shown as it looks. What was set by hand is the last one, so that trying the others costs nothing. */
export function AppearancePresets({ settings, onChange }: PresetsProps) {
  const own = ownLookOf(settings)
  const chosen = presetOf(settings)
  const tiles = [...PRESETS, ...(own ? [{ name: 'Yours', description: 'What you set by hand', look: own }] : [])]
  return (
    <div role="group" aria-label="Appearance presets" className="grid auto-cols-fr grid-flow-col gap-1.5">
      {tiles.map(({ name, description, look }) => {
        const isChosen = name === (chosen?.name ?? 'Yours')
        return (
          <button
            key={name} type="button" aria-pressed={isChosen} data-start={isChosen || undefined} title={description} onClick={() => { if (!isChosen) onChange(withLook(settings, look)) }}
            className={`group min-w-0 rounded-xs text-xs transition-colors ${isChosen ? 'font-medium text-gray-900' : 'text-gray-600 hover:text-gray-900'}`}
          >
            <span className={`block overflow-hidden rounded-xs border ${isChosen ? 'border-brand-500 ring-1 ring-brand-500' : 'border-rule group-hover:border-gray-500'}`}><Preview look={look} /></span>
            <span className="mt-1 block truncate">{name}</span>
          </button>
        )
      })}
    </div>
  )
}

/** The presets behind one button, for the collapsed list. */
export function PresetsButton(props: PresetsProps) {
  const button = useRef<HTMLButtonElement>(null)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  return (
    <>
      <button
        ref={button} type="button" aria-label="Appearance presets" title="How the shapes look" aria-haspopup="dialog" aria-expanded={anchor !== null} onClick={() => setAnchor(anchor ? null : button.current)}
        className={`grid size-9 place-items-center rounded-xs transition-colors ${anchor ? 'bg-brand-50 text-gray-900' : 'text-gray-600 hover:bg-band hover:text-gray-900'}`}
      >
        <Palette className="size-5" />
      </button>
      {anchor && <PresetsPopover {...props} anchor={anchor} onClose={() => setAnchor(null)} />}
    </>
  )
}

function PresetsPopover({ anchor, onClose, ...props }: PresetsProps & { anchor: HTMLElement; onClose: () => void }) {
  const element = usePopover(onClose, anchor)
  const [position] = useState(() => {
    const { top, left } = anchor.getBoundingClientRect()
    return { top, right: innerWidth - left + 8 }
  })
  return createPortal(
    <div ref={element} role="dialog" aria-label="Appearance" style={position} className="fixed z-[9999] w-80 max-w-[calc(100vw-4rem)] rounded-xs border border-rule bg-white p-3 shadow-xl">
      <AppearancePresets {...props} />
    </div>,
    document.body,
  )
}
