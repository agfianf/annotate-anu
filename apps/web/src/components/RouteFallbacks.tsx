/** What the router shows while a page loads, when an address leads nowhere, and when a page fails. */

import { Link, useRouter, type ErrorComponentProps } from '@tanstack/react-router';
import { Loader2, Search } from '@/components/ui/icons';
import { EmptyState, ErrorState } from '@/components/ui/PageState';

const linkClass =
  'inline-flex h-10 items-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover';

export function PageLoading() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center" role="status">
      <Loader2 className="h-8 w-8 animate-spin text-brand-600" />
      <span className="sr-only">Loading the page</span>
    </div>
  );
}

export function NotFoundPage() {
  return (
    <main className="flex min-h-[70vh] items-center justify-center p-6">
      <EmptyState
        icon={Search}
        title="There is no page at this address"
        action={
          <Link to="/dashboard" className={linkClass}>
            Go to the overview
          </Link>
        }
      >
        The link may be old, or the address has a typing mistake.
      </EmptyState>
    </main>
  );
}

/** A page's code or render failed. After an update, an open tab can ask for files that are gone; a reload fixes that. */
export function PageError({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  const isMissingFile = /dynamically imported module|importing a module|Failed to fetch/i.test(String(error));
  return (
    <main className="flex min-h-[70vh] items-center justify-center p-6">
      <ErrorState
        title={isMissingFile ? 'This page could not be loaded' : 'This page stopped working'}
        error={isMissingFile ? new Error('AnnotateANU may have been updated since you opened it.') : error}
        onRetry={() => {
          if (isMissingFile) window.location.reload();
          else {
            reset();
            void router.invalidate();
          }
        }}
        action={
          <Link to="/dashboard" className={linkClass}>
            Go to the overview
          </Link>
        }
      />
    </main>
  );
}
