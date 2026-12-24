import { BarChart3 } from '@/components/ui/icons';
import { cn } from '@/lib/utils';
import { SECTION_CARD_CLASS } from './layout';

/**
 * Reusable Section Card Component - White liquid glass
 */
export function SectionCard({
  title,
  icon: Icon,
  iconColor = 'text-emerald-600',
  badge,
  children,
}: {
  title: string;
  icon?: typeof BarChart3;
  iconColor?: string;
  badge?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className={SECTION_CARD_CLASS}>
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-1.5">
          {Icon && <Icon className={cn('w-3.5 h-3.5', iconColor)} />}
          <h4 className="text-xs font-semibold text-gray-700 uppercase tracking-wide">{title}</h4>
        </div>
        {badge}
      </div>
      {children}
    </div>
  );
}
