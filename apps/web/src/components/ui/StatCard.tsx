import type { ComponentType, ReactNode } from 'react';

interface StatCardProps {
  label: string;
  value: ReactNode;
  icon?: ComponentType<{ className?: string }>;
  isLoading?: boolean;
  hint?: ReactNode;
}

export function StatCard({ label, value, icon: Icon, isLoading, hint }: StatCardProps) {
  return (
    <div className="surface flex items-center gap-4 p-4 sm:p-5">
      {Icon && (
        <span className="hidden h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 sm:flex">
          <Icon className="h-5 w-5" />
        </span>
      )}
      <div className="min-w-0">
        {isLoading ? (
          <div className="skeleton h-8 w-12" />
        ) : (
          <p className="text-2xl font-bold leading-8 tabular-nums text-gray-900">{value}</p>
        )}
        <p className="text-sm text-gray-600">{label}</p>
        {hint && <p className="text-xs text-gray-500">{hint}</p>}
      </div>
    </div>
  );
}
