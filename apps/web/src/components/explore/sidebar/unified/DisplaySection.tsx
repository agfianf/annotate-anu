/** How annotations are drawn on the images of the gallery. */

import Toggle from '@/components/Toggle';
import { VisibilityToggleButton } from '@/components/ui/VisibilityToggleButton';
import type { UseDrawnAnnotationsReturn } from '@/hooks/useDrawnAnnotations';
import type { UseExploreVisibilityReturn } from '@/hooks/useExploreVisibility';

const STROKE_WIDTHS = ['thin', 'normal', 'medium', 'thick', 'extra-thick'] as const;
const OPACITIES = ['none', 'light', 'medium', 'strong', 'solid'] as const;
const DIM_LEVELS = ['subtle', 'medium', 'strong'] as const;

function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <div className="flex items-center justify-between text-xs font-medium text-gray-800">
      <span aria-hidden="true">{label}</span>
      <Toggle size="sm" aria-label={label} checked={checked} onChange={onChange} />
    </div>
  );
}

function Level<T extends string>({ label, levels, value, onChange }: { label: string; levels: readonly T[]; value: T; onChange: (level: T) => void }) {
  return (
    <label className="block text-xs font-medium text-gray-800">
      <span className="flex justify-between">
        {label}
        <span className="font-normal capitalize text-gray-600">{value.replace('-', ' ')}</span>
      </span>
      <input
        type="range"
        min={0}
        max={levels.length - 1}
        value={levels.indexOf(value)}
        aria-label={label}
        aria-valuetext={value}
        onChange={(event) => onChange(levels[Number(event.target.value)])}
        className="mt-1 w-full cursor-pointer accent-emerald-600"
      />
    </label>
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
    <div className="space-y-4 px-2 py-2">
      <div role="group" aria-label="Tags and details" className="flex items-center gap-3 text-xs font-medium text-gray-800">
        <span className="flex-1">Tags and details</span>
        <button type="button" onClick={onShowAll} className="text-emerald-700 hover:underline">Show all</button>
        <button type="button" onClick={onHideAll} className="text-emerald-700 hover:underline">Hide all</button>
      </div>
      <Switch label="Boxes" checked={display.showBboxes} onChange={visibility.toggleShowBboxes} />
      <Switch label="Polygons" checked={display.showPolygons} onChange={visibility.toggleShowPolygons} />
      <label className="block text-xs font-medium text-gray-800">
        <span className="flex justify-between">
          Lowest confidence drawn
          <span className="font-normal tabular-nums text-gray-600">{drawn.minConfidence}%</span>
        </span>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={drawn.minConfidence}
          aria-valuetext={`${drawn.minConfidence}%`}
          onChange={(event) => drawn.setMinConfidence(Number(event.target.value))}
          className="mt-1 w-full cursor-pointer accent-emerald-600"
        />
      </label>
      {labels.length > 0 && (
        <div role="group" aria-label="Labels drawn" className="text-xs font-medium text-gray-800">
          Labels drawn
          <ul className="mt-1">
            {labels.map(({ id, name, color }) => {
              const isDrawn = !drawn.hiddenLabels.includes(id);
              return (
                <li key={id} className="flex items-center gap-2 py-0.5 font-normal">
                  <VisibilityToggleButton
                    isVisible={isDrawn}
                    onToggle={() => drawn.toggleLabel(id)}
                    size="sm"
                    visibleTitle={`Hide ${name}`}
                    hiddenTitle={`Draw ${name}`}
                  />
                  <span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-sm ${isDrawn ? '' : 'opacity-40'}`} style={{ backgroundColor: color }} />
                  <span className={`truncate text-sm ${isDrawn ? 'text-slate-700' : 'text-slate-500'}`}>{name}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <Level label="Line width" levels={STROKE_WIDTHS} value={display.strokeWidth} onChange={visibility.setStrokeWidth} />
      <Level label="Line opacity" levels={OPACITIES} value={display.strokeOpacity} onChange={visibility.setStrokeOpacity} />
      <Level label="Fill" levels={OPACITIES} value={display.fillOpacity} onChange={visibility.setFillOpacity} />
      <Switch label="Label names" checked={display.showLabels} onChange={visibility.toggleShowLabels} />
      {display.showLabels && <Switch label="Confidence" checked={display.showConfidence} onChange={visibility.toggleShowConfidence} />}
      <Switch label="Darken all but the annotations" checked={display.highlightMode} onChange={visibility.toggleHighlightMode} />
      {display.highlightMode && <Level label="How dark" levels={DIM_LEVELS} value={display.dimLevel} onChange={visibility.setDimLevel} />}
    </div>
  );
}
