import { useId } from 'react'
import { Choices, Slider, Switch } from '@/components/annotation/PanelParts'
import { SHAPE_KINDS } from '@/components/annotation/panel-state'
import { PercentSlider } from '@/components/auto-label/PercentSlider'
import { AUTO_LABEL_TOLERANCE, maskStartText, settable, shapeOf, startText, type ModelSettings } from '@/lib/model-settings'
import type { AvailableModel } from '@/types/byom'

/** So much at least, because below it a model only guesses. */
const LOWEST_PERCENT = 5
/** As fine as it is useful to start with. */
const START_TOLERANCE = 1.5

const heading = 'mb-2 text-sm font-medium text-gray-700'

interface ModelSettingsFieldsProps {
  model: AvailableModel
  settings: ModelSettings
  /** Where the slider stands as long as nothing was set. */
  start: number
  /** Several tools go by these settings, so it says where each of them starts. */
  isShared?: boolean
  disabled?: boolean
  onChange: (change: ModelSettings) => void
}

/** How sure a model must be and what it draws: for a whole project in its configuration, and for images without a project next to the tool. */
export function ModelSettingsFields({ model, settings, start, isShared, disabled, onChange }: ModelSettingsFieldsProps) {
  const id = useId()
  const can = settable(model)
  const shape = shapeOf(model, settings)
  const percent = settings.percent ?? start
  const maskPercent = settings.mask_percent ?? start
  const tolerance = settings.tolerance ?? 0
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-5">
      {can.percent && (
        <div>
          <h3 id={id} className={heading}>How sure must it be?</h3>
          <PercentSlider labelledBy={id} from={LOWEST_PERCENT} value={percent} onChange={(percent) => onChange({ percent })} />
          <p className="mt-2 text-xs text-gray-600">
            {isShared && settings.percent == null ? `Not set yet. Each tool has its own start: ${startText(model)}.` : 'Lower finds more, and more of it is wrong.'}
          </p>
        </div>
      )}
      {can.shape && <Choices name="What should it draw?" options={SHAPE_KINDS} value={shape} onChange={(shape) => onChange({ shape })} />}
      {can.outline && shape === 'polygon' && (
        <>
          <div>
            <h3 id={`${id}-mask`} className={heading}>How tight are outlines?</h3>
            <PercentSlider labelledBy={`${id}-mask`} from={0} value={maskPercent} onChange={(mask_percent) => onChange({ mask_percent })} />
            <p className="mt-2 text-xs text-gray-600">{isShared && settings.mask_percent == null ? `Not set yet. Each tool has its own start: ${maskStartText(model)}.` : 'Higher keeps only pixels that surely belong to the object.'}</p>
          </div>
          <div className="space-y-3">
            <Switch name="Fewer points in outlines" value={tolerance > 0} onChange={(isOn) => onChange({ tolerance: isOn ? START_TOLERANCE : 0 })} />
            {isShared && settings.tolerance == null && model.capabilities.supports_text_prompt && <p className="text-xs text-gray-600">Not set yet. Off on the annotation page, and auto-label moves lines by up to {AUTO_LABEL_TOLERANCE} pixels.</p>}
            {tolerance > 0 && <Slider name={`A line may move by ${tolerance.toFixed(1)} pixels`} min={0.1} max={10} step={0.1} value={tolerance} onChange={(tolerance) => onChange({ tolerance })} />}
          </div>
        </>
      )}
    </fieldset>
  )
}
