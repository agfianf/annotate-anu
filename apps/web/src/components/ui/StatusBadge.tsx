import { statusLabel, statusTone } from '@/lib/status';
import { cn } from '@/lib/utils';

/** Only for the annotation page and Explore. Everywhere else a status is a StatusDot. */
export function StatusBadge({ status, className }: { status: string; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium',
        statusTone(status),
        className
      )}
    >
      {statusLabel(status)}
    </span>
  );
}
