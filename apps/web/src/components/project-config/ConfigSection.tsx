import type { ReactNode } from 'react';

interface ConfigSectionProps {
  id?: string;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}

/** One card of the configuration tab. */
export function ConfigSection({ id, title, description, action, children }: ConfigSectionProps) {
  return (
    <section id={id} className="surface scroll-mt-20">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 px-5 py-4">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">{title}</h2>
          {description && <p className="text-sm text-gray-600">{description}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
