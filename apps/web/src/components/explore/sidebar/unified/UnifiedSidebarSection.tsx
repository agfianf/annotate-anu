import { ChevronRight, HelpCircle, Plus } from '@/components/ui/icons';
import { useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { VisibilityToggleButton, type VisibilityState as VisibilityStateType } from '@/components/ui/VisibilityToggleButton';
import { cn } from '@/lib/utils';

interface UnifiedSidebarSectionProps {
  title: string;
  icon: ComponentType<{ className?: string }>;
  /** How many things it holds. */
  count?: number;
  /** The panel was opened at this section: on arrival it comes to the top and gets the focus. */
  isStart?: boolean;
  children: ReactNode;
  showAddButton?: boolean;
  onAddClick?: () => void;
  /** Explains the section. */
  tooltip?: string;
  showVisibilityToggle?: boolean;
  /** Whether all of it is shown on the images, none of it, or some. */
  isVisible?: VisibilityStateType;
  onToggleVisibility?: () => void;
}

export function UnifiedSidebarSection({
  title,
  icon: Icon,
  count,
  isStart = false,
  children,
  showAddButton = false,
  onAddClick,
  tooltip,
  showVisibilityToggle = false,
  isVisible = true,
  onToggleVisibility,
}: UnifiedSidebarSectionProps) {
  const [isExpanded, setIsExpanded] = useState(true);
  const headerRef = useRef<HTMLButtonElement>(null);

  // Before the first paint, so the panel does not jump. Only its own scroll area moves: `scrollIntoView` would also shift the panel, which is still growing.
  useLayoutEffect(() => {
    const header = headerRef.current;
    const area = header?.closest('[data-scroll-area]');
    if (!isStart || !header || !area) return;
    area.scrollTop += header.getBoundingClientRect().top - area.getBoundingClientRect().top;
    header.focus({ preventScroll: true });
  }, [isStart]);

  return (
    <section aria-label={title}>
      <div className="sticky top-0 z-10 flex h-9 items-center border-b border-rule bg-band pr-2">
        <button
          ref={headerRef}
          type="button"
          onClick={() => setIsExpanded(!isExpanded)}
          aria-expanded={isExpanded}
          className="flex h-full min-w-0 flex-1 items-center gap-2 pl-3 text-left text-sm font-semibold text-gray-900 focus-visible:-outline-offset-2"
        >
          <ChevronRight className={cn('size-3.5 shrink-0 text-gray-600 transition-transform duration-150 motion-reduce:transition-none', isExpanded && 'rotate-90')} />
          <Icon className="size-4 shrink-0 text-gray-600" />
          <span className="truncate">{title}</span>
          {count !== undefined && <span className="type-figure text-gray-600">{count.toLocaleString()}</span>}
          {tooltip && (
            <span className="cursor-help text-gray-600 hover:text-gray-900" title={tooltip} onClick={(event) => event.stopPropagation()}>
              <HelpCircle className="size-3.5" />
            </span>
          )}
        </button>

        {showAddButton && (
          <button
            type="button"
            onClick={() => {
              // What is added is typed into a form in the section
              setIsExpanded(true);
              onAddClick?.();
            }}
            className="grid size-6 place-items-center rounded-xs text-gray-600 transition-colors hover:bg-tint/5 hover:text-gray-900"
            title={`Add ${title.toLowerCase()}`}
          >
            <Plus className="size-4" />
          </button>
        )}
        {showVisibilityToggle && onToggleVisibility && (
          <VisibilityToggleButton
            isVisible={isVisible}
            onToggle={onToggleVisibility}
            size="md"
            visibleTitle={`Hide all ${title.toLowerCase()}`}
            hiddenTitle={`Show all ${title.toLowerCase()}`}
          />
        )}
      </div>

      {isExpanded && <div className="pb-2 pt-1">{children}</div>}
    </section>
  );
}
