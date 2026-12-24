import type { ButtonHTMLAttributes } from 'react';
import { MagneticButton } from './animate/MagneticButton';
import { RippleEffect } from './animate/RippleEffect';

interface DecoratedButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  ripple: boolean;
  magnetic: boolean;
  rippleColor: string;
}

/** The ripple and magnetic versions of Button, apart from it because they need the animation library. */
export default function DecoratedButton({ ripple, magnetic, rippleColor, className, children, ...props }: DecoratedButtonProps) {
  if (!ripple) return <MagneticButton className={className} {...props}>{children}</MagneticButton>;
  if (!magnetic) return <RippleEffect color={rippleColor} className={className} {...props}>{children}</RippleEffect>;
  return (
    <MagneticButton className={className} strength={0.25} {...props}>
      <RippleEffect color={rippleColor} className="w-full h-full" {...props}>
        {children}
      </RippleEffect>
    </MagneticButton>
  );
}
