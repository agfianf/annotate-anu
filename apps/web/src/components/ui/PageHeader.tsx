import type { ReactNode } from 'react';

interface PageHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  /** A back link, placed before the title. */
  back?: ReactNode;
  children?: ReactNode;
}

/** Title on the left, actions on the right; the actions move below the title when space runs out. */
export function PageHeader({ title, description, back, children }: PageHeaderProps) {
  return (
    <header className="mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div className="flex min-w-0 items-start gap-2">
        {back}
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-gray-900 [overflow-wrap:anywhere]">{title}</h1>
          {description && <p className="mt-0.5 max-w-2xl text-sm text-gray-600">{description}</p>}
        </div>
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </header>
  );
}
