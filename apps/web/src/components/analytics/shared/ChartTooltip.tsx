import type { TooltipContentProps } from 'recharts';
import { plural } from '@/lib/plural';

/** The range of the bar under the pointer and how many images are in it. */
export function CustomTooltip({ active, payload, label }: Partial<TooltipContentProps>) {
  if (!active || !payload?.length) return null;
  const { count } = payload[0].payload as { count: number };

  return (
    <div className="whitespace-nowrap rounded-xs bg-primary px-2 py-1.5 text-xs text-primary-foreground">
      {label}: {plural(count, 'image')}
    </div>
  );
}
