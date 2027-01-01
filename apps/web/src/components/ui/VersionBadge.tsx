import { REPOSITORY } from '@/components/landing/links';
import { cn } from '@/lib/utils';

/** The version of the app, which is the name of its git tag. It opens the changelog. */
export function VersionBadge({ isSmall, className }: { /** For beside a name. It can be clicked a little outside of its edge too. */ isSmall?: boolean; className?: string }) {
  return (
    <a
      href={`${REPOSITORY}/blob/main/CHANGELOG.md`}
      target="_blank"
      rel="noopener noreferrer"
      title="See what changed"
      aria-label={`v${__APP_VERSION__}, see what changed`}
      className={cn(
        'inline-flex items-center whitespace-nowrap type-figure rounded-xs transition-colors',
        isSmall ? 'relative h-4 bg-brand-50 px-1 text-[11px] text-brand-700 after:absolute after:-inset-1 hover:bg-brand-100' : 'min-h-6 bg-band px-2 text-gray-600 hover:bg-gray-200 hover:text-foreground',
        className
      )}
    >
      v{__APP_VERSION__}
    </a>
  );
}
