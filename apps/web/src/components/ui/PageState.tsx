/**
 * What a page shows instead of its content: a failure with a way to try again, or an empty list
 * with the next step.
 */

import type { ComponentType, ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from '@/components/ui/icons';
import { cn } from '@/lib/utils';
import { describeError } from '@/lib/api-error';
import { Button } from './button';

interface EmptyStateProps {
  icon?: ComponentType<{ className?: string }>;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ icon: Icon, title, children, action, className }: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center px-6 py-12 text-center', className)}>
      {Icon && (
        <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
          <Icon className="h-6 w-6" />
        </span>
      )}
      <h3 className="text-base font-semibold text-gray-900">{title}</h3>
      {children && <p className="mt-1 max-w-md text-sm text-gray-600">{children}</p>}
      {action && <div className="mt-5 flex flex-wrap justify-center gap-3">{action}</div>}
    </div>
  );
}

interface ErrorStateProps {
  /** What could not be done, e.g. "Could not load the projects". */
  title: string;
  error?: unknown;
  onRetry?: () => void;
  isRetrying?: boolean;
  action?: ReactNode;
  className?: string;
}

export function ErrorState({ title, error, onRetry, isRetrying, action, className }: ErrorStateProps) {
  return (
    <div role="alert" className={cn('flex flex-col items-center px-6 py-12 text-center', className)}>
      <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-red-50 text-red-600">
        <AlertTriangle className="h-6 w-6" />
      </span>
      <h3 className="text-base font-semibold text-gray-900">{title}</h3>
      {error !== undefined && error !== null && (
        <p className="mt-1 max-w-md text-sm text-gray-600">{describeError(error)}</p>
      )}
      <div className="mt-5 flex flex-wrap justify-center gap-3">
        {onRetry && (
          <Button variant="outline" onClick={onRetry} disabled={isRetrying}>
            <RefreshCw className={isRetrying ? 'animate-spin' : ''} />
            Try again
          </Button>
        )}
        {action}
      </div>
    </div>
  );
}
