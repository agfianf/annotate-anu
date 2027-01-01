import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

interface TooltipProps {
  content: ReactNode;
  show: boolean;
  anchorRef: React.RefObject<HTMLElement>;
  delay?: number;
}

/** An explanation beside an element. It never takes the pointer, so whatever it covers can still be used. */
export function Tooltip({ content, show, anchorRef, delay = 300 }: TooltipProps) {
  const [delayPassed, setDelayPassed] = useState(false);
  // Forgotten during render, so that the next hover waits again.
  if (delayPassed && !show) setDelayPassed(false);
  const isVisible = show && delayPassed;
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const tooltipRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!show) return;
    const timeout = setTimeout(() => setDelayPassed(true), delay);
    return () => clearTimeout(timeout);
  }, [show, delay]);

  // Placed before the first paint: drawn at the corner for a frame, the tooltip could cover the
  // button under the pointer, and leaving it again closed it.
  useLayoutEffect(() => {
    if (isVisible && anchorRef.current && tooltipRef.current) {
      const anchorRect = anchorRef.current.getBoundingClientRect();
      const tooltipRect = tooltipRef.current.getBoundingClientRect();

      // Position tooltip to the right of the anchor
      const left = anchorRect.right + 12; // 12px gap
      const top = anchorRect.top + anchorRect.height / 2 - tooltipRect.height / 2;

      // Adjust if tooltip goes off screen vertically
      const adjustedTop = Math.max(
        8,
        Math.min(top, window.innerHeight - tooltipRect.height - 8)
      );

      setPosition({ top: adjustedTop, left });
    }
  }, [isVisible, anchorRef, content]);

  if (!isVisible) return null;

  const tooltipContent = (
    <div
      ref={tooltipRef}
      role="tooltip"
      className="pointer-events-none fixed z-50 transition-opacity duration-200"
      style={{
        top: `${position.top}px`,
        left: `${position.left}px`,
        opacity: isVisible ? 1 : 0,
      }}
    >
      <div className="relative">
        {/* Arrow pointing left */}
        <div className="absolute left-0 top-1/2 -translate-x-2 -translate-y-1/2">
          <div className="w-0 h-0 border-t-[6px] border-t-transparent border-b-[6px] border-b-transparent border-r-[6px] border-r-white/95" />
        </div>

        {/* Frosted, but nearly opaque: it lies over photos */}
        <div className="bg-white/95 backdrop-blur-md border border-tint/10 rounded-(--kept-lg,2px) shadow-xl px-4 py-3 min-w-[200px] max-w-[320px]">
          {content}
        </div>
      </div>
    </div>
  );

  return createPortal(tooltipContent, document.body);
}

interface TooltipContentProps {
  title: string;
  description?: string;
  shortcut?: string;
  children?: ReactNode;
}

export function TooltipContent({ title, description, shortcut, children }: TooltipContentProps) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <h4 className="text-sm font-bold text-gray-900">{title}</h4>
        {shortcut && (
          <kbd className="px-2 py-0.5 text-xs font-mono bg-tint/10 text-gray-800 rounded-(--kept-sm,2px) border border-gray-400/30 backdrop-blur-sm">
            {shortcut}
          </kbd>
        )}
      </div>
      {description && (
        <p className="text-xs text-gray-700 leading-relaxed">{description}</p>
      )}
      {children && <div className="pt-2 mt-2 border-t border-gray-400/30">{children}</div>}
    </div>
  );
}
