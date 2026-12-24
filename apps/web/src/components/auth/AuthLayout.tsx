import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { CrystalLogo } from '@/components/crystal/CrystalLogo';

/** The frame of the sign-in and register pages. */
export function AuthLayout({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-gradient-to-br from-emerald-50 via-white to-emerald-100/70 px-4 py-8">
      <div className="w-full max-w-md">
        {/* Beside the link, not in it: a press or a drag is for the crystal. On a low screen it makes room for the form. */}
        <CrystalLogo size={216} live className="mx-auto max-w-[24dvh]" />
        <Link to="/" className="mx-auto mb-6 mt-1 block w-fit rounded-lg text-2xl font-bold tracking-tight text-emerald-600">
          AnnotateANU
        </Link>
        <div className="surface p-6 shadow-xl shadow-emerald-900/5 sm:p-8">
          <h1 className="text-2xl font-bold tracking-tight text-gray-900">{title}</h1>
          {description && <p className="mt-1 text-gray-600">{description}</p>}
          <div className="mt-6">{children}</div>
        </div>
      </div>
    </main>
  );
}

