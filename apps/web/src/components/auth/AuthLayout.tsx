import { Link } from '@tanstack/react-router';
import type { ReactNode, Ref } from 'react';
import { Detection, type DetectionHandle } from '@/components/auth/Detection';
import { PictureWall } from '@/components/auth/PictureWall';
import { CrystalLogo } from '@/components/crystal/CrystalLogo';
import { cn } from '@/lib/utils';

interface AuthLayoutProps {
  title: string;
  description?: ReactNode;
  /** Finds the parts of the form, see Detection. */
  detection?: Ref<DetectionHandle>;
  /** For a form with many fields, which then needs less height. */
  isWide?: boolean;
  children: ReactNode;
}

/** The frame of the sign-in and register pages: a wall of pictures, and the form beside it. */
export function AuthLayout({ title, description, detection, isWide, children }: AuthLayoutProps) {
  return (
    <div className="min-h-dvh bg-white lg:flex">
      <PictureWall />
      <main className="relative flex min-h-dvh min-w-0 flex-1 flex-col px-6 pb-10 pt-16 lg:min-h-0 lg:py-10">
        <Link to="/" className="absolute right-6 top-5 rounded text-sm text-gray-600 underline-offset-2 hover:text-gray-900 hover:underline">
          About AnnotateANU
        </Link>
        <Detection ref={detection} className={cn('m-auto w-full', isWide ? 'max-w-[440px]' : 'max-w-[344px]')}>
          {/* The picture has some air round the cube, which the box round it leaves out. */}
          <span data-part="Logo" className="block h-[98px] w-[88px]">
            <CrystalLogo size={104} live className="-left-2.5 -top-[3px]" />
          </span>
          <h1 data-part="Heading" className="mt-5 w-fit text-[26px] font-semibold leading-[34px] tracking-[-0.02em] text-foreground">
            {title}
          </h1>
          {description && <p className="mt-2 text-pretty text-sm text-gray-600">{description}</p>}
          <div className="mt-6">{children}</div>
        </Detection>
      </main>
    </div>
  );
}
