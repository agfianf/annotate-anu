import type { TooltipContentProps } from 'recharts';
import { plural } from '@/lib/plural';
import { CHART_TOOLTIP_CLASSNAME } from './chartConfig';

/** The range of the bar under the pointer and how many images are in it. */
export function CustomTooltip({ active, payload, label }: Partial<TooltipContentProps>) {
  if (!active || !payload?.length) return null;
  const { count } = payload[0].payload as { count: number };

  return (
    <div className={CHART_TOOLTIP_CLASSNAME}>
      <p className="font-semibold text-gray-900">{label}</p>
      <p className="tabular-nums text-gray-600">{plural(count, 'image')}</p>
    </div>
  );
}
