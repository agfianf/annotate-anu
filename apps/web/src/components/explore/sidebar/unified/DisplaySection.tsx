/** How annotations are drawn on the images of the gallery. */

import type { InputHTMLAttributes } from 'react';
import Toggle from '@/components/Toggle';
import { VisibilityToggleButton } from '@/components/ui/VisibilityToggleButton';
import type { UseDrawnAnnotationsReturn } from '@/hooks/useDrawnAnnotations';
import type { UseExploreVisibilityReturn } from '@/hooks/useExploreVisibility';
import { cn } from '@/lib/utils';
import { LookPresets } from './LookPresets';

const STROKE_WIDTHS = ['thin', 'normal', 'medium', 'thick', 'extra-thick'] as const;
const OPACITIES = ['none', 'light', 'medium', 'strong', 'solid'] as const;
const DIM_LEVELS = ['subtle', 'medium', 'strong'] as const;

function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span aria-hidden="true">{label}</span>
      <Toggle size="sm" aria-label={label} checked={checked} onChange={onChange} />
    </div>
  );
}

function Slider({ label, shown, ...input }: { label: string; shown: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block">
      <span className="flex justify-between gap-3">
        {label}
        <span className="type-figure text-gray-600">{shown}</span>
      </span>
      <input type="range" aria-label={label} aria-valuetext={shown} className="mt-1 w-full cursor-pointer accent-brand-600" {...input} />
    </label>
  );
}

function Level<T extends string>({ label, levels, value, onChange }: { label: string; levels: readonly T[]; value: T; onChange: (level: T) => void }) {
  return (
    <Slider
      label={label}
      shown={value.replace('-', ' ')}
      min={0}
      max={levels.length - 1}
      value={levels.indexOf(value)}
      onChange={(event) => onChange(levels[Number(event.target.value)])}
    />
  );
}

interface DisplaySectionProps {
  visibility: UseExploreVisibilityReturn;
  drawn: UseDrawnAnnotationsReturn;
  labels: { id: string; name: string; color: string }[];
  /** Every tag and detail of an image. */
  onShowAll: () => void;
  onHideAll: () => void;
}

export function DisplaySection({ visibility, drawn, labels, onShowAll, onHideAll }: DisplaySectionProps) {
  const display = visibility.visibility.annotationDisplay;
  return (
    <div className="space-y-3 px-3 pt-1 text-xs text-gray-700">
      <LookPresets
        display={display}
        onChange={(look) => visibility.setVisibility((previous) => ({ ...previous, annotationDisplay: { ...previous.annotationDisplay, ...look } }))}
      />
      <Level label="Line width" levels={STROKE_WIDTHS} value={display.strokeWidth} onChange={visibility.setStrokeWidth} />
      <Level label="Line opacity" levels={OPACITIES} value={display.strokeOpacity} onChange={visibility.setStrokeOpacity} />
      <Level label="Fill" levels={OPACITIES} value={display.fillOpacity} onChange={visibility.setFillOpacity} />
      <Switch label="Label names" checked={display.showLabels} onChange={visibility.toggleShowLabels} />
      {display.showLabels && <Switch label="Confidence" checked={display.showConfidence} onChange={visibility.toggleShowConfidence} />}
      <Switch label="Darken all but the annotations" checked={display.highlightMode} onChange={visibility.toggleHighlightMode} />
      {display.highlightMode && <Level label="How dark" levels={DIM_LEVELS} value={display.dimLevel} onChange={visibility.setDimLevel} />}

      <div className="space-y-3 border-t border-rule pt-3">
        <Switch label="Boxes" checked={display.showBboxes} onChange={visibility.toggleShowBboxes} />
        <Switch label="Polygons" checked={display.showPolygons} onChange={visibility.toggleShowPolygons} />
        <Slider
          label="Lowest confidence drawn"
          shown={`${drawn.minConfidence}%`}
          min={0}
          max={100}
          step={5}
          value={drawn.minConfidence}
          onChange={(event) => drawn.setMinConfidence(Number(event.target.value))}
        />
        {labels.length > 0 && (
          <div role="group" aria-label="Labels drawn">
            Labels drawn
            <ul className="mt-1">
              {labels.map(({ id, name, color }) => {
                const isDrawn = !drawn.hiddenLabels.includes(id);
                return (
                  <li key={id} className="flex h-7 items-center gap-2.5">
                    <span aria-hidden="true" className={cn('size-2.5 shrink-0 rounded-xs', !isDrawn && 'opacity-40')} style={{ backgroundColor: color }} />
                    <span title={name} className={cn('min-w-0 flex-1 truncate text-sm', isDrawn ? 'text-gray-900' : 'text-gray-600')}>
                      {name}
                    </span>
                    <VisibilityToggleButton isVisible={isDrawn} onToggle={() => drawn.toggleLabel(id)} size="md" visibleTitle={`Hide ${name}`} hiddenTitle={`Draw ${name}`} className="-mr-1" />
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>

      <div role="group" aria-label="Tags and details" className="flex items-center gap-3 border-t border-rule pt-3">
        <span className="flex-1">Tags and details</span>
        <button type="button" onClick={onShowAll} className="rounded-xs font-medium text-brand-700 hover:underline">
          Show all
        </button>
        <button type="button" onClick={onHideAll} className="rounded-xs font-medium text-brand-700 hover:underline">
          Hide all
        </button>
      </div>
    </div>
  );
}
