import type { TooltipContentProps } from 'recharts';
import { AlertTriangle } from '@/components/ui/icons';
import { CHART_TOOLTIP_CLASSNAME } from '../../shared/chartConfig';

/**
 * Custom tooltip for charts
 */
/** What the charts of these tabs hand the tooltip about the bar under the pointer. */
interface BarDatum {
  count?: number;
  isOutlier?: boolean;
  percentOfMean?: number;
}

export function CustomTooltip({ active, payload, label }: Partial<TooltipContentProps>) {
  if (!active || !payload || !payload.length) return null;
  const dataPoint = (payload.find((p) => p.payload)?.payload || payload[0].payload) as BarDatum;
  const isOutlier = dataPoint.isOutlier;
  const percentOfMean = dataPoint.percentOfMean;
  const count = dataPoint.count;

  return (
    <div className={CHART_TOOLTIP_CLASSNAME}>
      <p className="text-sm font-semibold text-gray-900 mb-1">{label}</p>
      <p className="text-sm text-emerald-600 font-medium">
        {(count ?? Number(payload[0].value)).toLocaleString()} images
      </p>
      {percentOfMean !== undefined && (
        <p className="text-xs text-gray-500 mt-1">
          {percentOfMean.toFixed(0)}% of average
        </p>
      )}
      {isOutlier && (
        <div className="flex items-center gap-1 mt-1">
          <AlertTriangle className="w-3 h-3 text-orange-500" />
          <span className="text-xs text-orange-600 font-medium">Statistical outlier</span>
        </div>
      )}
    </div>
  );
}
