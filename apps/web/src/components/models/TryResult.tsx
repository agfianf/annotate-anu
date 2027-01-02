import type { ModelTryResult } from '@/types/byom'

/** What a model made of one photo, drawn on it. Positions are in pixels of the upright photo, which is how a browser shows it. */
export function TryResult({ photo, size, result }: { photo: string; size: { width: number; height: number }; result: ModelTryResult }) {
  const { found, classified } = result
  const line = Math.max(size.width, size.height) / 250
  return (
    <div className="space-y-3">
      <div className="relative w-fit max-w-full border border-rule">
        <img src={photo} alt="The photo it was tried on" className="block max-h-80 max-w-full" />
        {found && (
          <svg viewBox={`0 0 ${size.width} ${size.height}`} aria-hidden="true" className="absolute inset-0 size-full">
            {found.boxes.map(([x1, y1, x2, y2], i) => {
              const outlines = found.masks[i]?.polygons ?? []
              return [['#fff', line * 2], ['#2563eb', line]].map(([stroke, strokeWidth]) => (
                <g key={`${i}-${stroke}`} fill="none" stroke={String(stroke)} strokeWidth={strokeWidth}>
                  {outlines.length > 0
                    ? outlines.map((points, n) => <polygon key={n} points={points.map((point) => point.join(',')).join(' ')} />)
                    : <rect x={x1} y={y1} width={x2 - x1} height={y2 - y1} />}
                </g>
              ))
            })}
          </svg>
        )}
      </div>
      {found && (
        <p className="text-sm text-gray-900">
          {found.num_objects === 0 ? 'It answered, and found nothing on this photo. Try one with something on it that it knows.' : `Found ${countsOf(found.labels ?? [], found.num_objects)}.`}
        </p>
      )}
      {classified && (
        <ol className="text-sm text-gray-900">
          {classified.top_k_predictions.map(({ class_name, probability }) => (
            <li key={class_name} className="flex justify-between gap-4 border-b border-rule py-1"><span className="truncate">{class_name}</span><span className="type-figure">{(probability * 100).toFixed(1)}%</span></li>
          ))}
        </ol>
      )}
      <p className="text-xs text-gray-600">Answered in {Math.round(result.took_ms).toLocaleString()} ms. Nothing of this is kept.</p>
    </div>
  )
}

/** “3 car, 1 bus” */
function countsOf(labels: string[], total: number): string {
  if (labels.length === 0) return total.toLocaleString()
  const counts = new Map<string, number>()
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1]).map(([label, count]) => `${count.toLocaleString()} ${label}`).join(', ')
}
