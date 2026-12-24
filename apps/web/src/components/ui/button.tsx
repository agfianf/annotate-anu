import * as React from "react";
import type { VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { Loader2 } from "./icons";
import { buttonVariants } from "./button-variants";

// Only the demo page uses the effects, and they need the animation library.
const DecoratedButton = React.lazy(() => import("./DecoratedButton"));

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  /** Disables the button and shows a spinner in front of the label. */
  isLoading?: boolean;
  /**
   * Enable ripple effect on click
   * @default false
   */
  ripple?: boolean;
  /**
   * Enable magnetic effect on hover
   * @default false
   */
  magnetic?: boolean;
  /**
   * Color for ripple effect
   * @default white on dark buttons, ink on light ones
   */
  rippleColor?: string;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ripple = false, magnetic = false, rippleColor, isLoading = false, ...props }, ref) => {
    const prefersReducedMotion = useReducedMotion();
    const baseClassName = cn(buttonVariants({ variant, size, className }));

    // Determine ripple color based on variant
    const defaultRippleColor =
      variant === 'destructive'
        ? 'rgba(239, 68, 68, 0.5)'
        : !variant || variant === 'default'
        ? 'hsl(var(--primary-foreground) / 0.35)'
        : 'hsl(var(--primary) / 0.15)';

    const { children, disabled, ...restProps } = props;
    const button = (
      <button
        className={baseClassName}
        ref={ref}
        disabled={disabled || isLoading}
        aria-busy={isLoading || undefined}
        {...restProps}
      >
        {isLoading && <Loader2 className="animate-spin" />}
        {children}
      </button>
    );
    if (!(ripple || magnetic) || prefersReducedMotion) return button;

    return (
      <React.Suspense fallback={button}>
        <DecoratedButton
          ripple={ripple}
          magnetic={magnetic}
          rippleColor={rippleColor || defaultRippleColor}
          className={baseClassName}
          {...props}
        />
      </React.Suspense>
    );
  }
);
Button.displayName = "Button";

export { Button }
