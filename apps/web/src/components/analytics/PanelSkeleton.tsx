/** A panel while its code or its numbers load: a few rows of figures and a chart, like what follows. */

const ROW_WIDTHS = ['w-2/3', 'w-1/2', 'w-3/5'];
const BAR_HEIGHTS = ['h-10', 'h-24', 'h-16', 'h-28', 'h-20', 'h-8'];

export function PanelSkeleton() {
  return (
    <div role="status" aria-label="Loading the numbers" className="space-y-6 p-4">
      <div className="space-y-3">
        {ROW_WIDTHS.map((width) => (
          <div key={width} className={`skeleton h-4 ${width}`} />
        ))}
      </div>
      <div className="flex h-32 items-end gap-2">
        {BAR_HEIGHTS.map((height) => (
          <div key={height} className={`skeleton flex-1 !rounded-none ${height}`} />
        ))}
      </div>
    </div>
  );
}
