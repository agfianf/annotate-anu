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

export function EmptyState({ icon, title, children, action, className }: EmptyStateProps) {
  return (
    <PageState icon={icon} iconClassName="bg-gray-100 text-gray-600" title={title} text={children} actions={action} className={className} />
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
    <PageState
      role="alert"
      icon={AlertTriangle}
      iconClassName="bg-red-50 text-red-600"
      title={title}
      text={error !== undefined && error !== null && describeError(error)}
      actions={
        <>
          {onRetry && (
            <Button variant="outline" onClick={onRetry} disabled={isRetrying}>
              <RefreshCw className={isRetrying ? 'animate-spin' : ''} />
              Try again
            </Button>
          )}
          {action}
        </>
      }
      className={className}
    />
  );
}

interface PageStateProps {
  role?: 'alert';
  icon?: ComponentType<{ className?: string }>;
  iconClassName: string;
  title: string;
  text?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

/** What both have in common: an icon, a title, a sentence and what can be done, in the middle. */
function PageState({ role, icon: Icon, iconClassName, title, text, actions, className }: PageStateProps) {
  return (
    <div role={role} className={cn('flex flex-col items-center px-6 py-12 text-center', className)}>
      {Icon && (
        <span className={cn('mb-3 flex size-10 items-center justify-center rounded-(--kept-lg,2px)', iconClassName, 'quiet:mb-2 quiet:bg-transparent')}>
          <Icon className="size-5" />
        </span>
      )}
      <h3 className="text-sm font-semibold text-gray-900 quiet:type-title">{title}</h3>
      {text && <p className="mt-1 max-w-md text-sm text-gray-600 quiet:mt-2">{text}</p>}
      {actions && <div className="mt-5 flex flex-wrap justify-center gap-3">{actions}</div>}
    </div>
  );
}
