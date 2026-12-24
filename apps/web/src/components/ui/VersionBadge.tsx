import { REPOSITORY } from '@/components/landing/links';
import { cn } from '@/lib/utils';

/** The version of the app. It opens the changelog. */
export function VersionBadge({ className }: { className?: string }) {
  return (
    <a
      href={`${REPOSITORY}/blob/main/CHANGELOG.md`}
      target="_blank"
      rel="noopener noreferrer"
      title="See what changed"
      aria-label={`v${__APP_VERSION__}, see what changed`}
      className={cn(
        'inline-flex min-h-6 items-center whitespace-nowrap rounded-full bg-gray-100 px-2 text-xs font-medium tabular-nums text-gray-600 transition-colors hover:bg-gray-200 hover:text-foreground',
        className
      )}
    >
      v{__APP_VERSION__}
    </a>
  );
}
