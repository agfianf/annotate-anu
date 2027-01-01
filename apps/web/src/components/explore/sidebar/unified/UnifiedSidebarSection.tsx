import { ChevronDown, ChevronRight, HelpCircle, Plus } from '@/components/ui/icons';
import type { IconComponent } from '@/components/ui/icon-factory';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { VisibilityToggleButton, type VisibilityState as VisibilityStateType } from '@/components/ui/VisibilityToggleButton';

interface UnifiedSidebarSectionProps {
  /** Section title */
  title: string;
  /** Icon to display next to title */
  icon: IconComponent;
  /** Optional count badge */
  count?: number;
  /** The panel was opened at this section: on arrival it comes to the top and gets the focus. */
  isStart?: boolean;
  /** Children to render inside section */
  children: ReactNode;
  /** Show add button in header */
  showAddButton?: boolean;
  /** Callback when add button clicked */
  onAddClick?: () => void;
  /** Optional tooltip/hint text to explain the section */
  tooltip?: string;
  /** Show visibility toggle in header */
  showVisibilityToggle?: boolean;
  /** Section visibility state: true (all visible), false (all hidden), 'partial' (mixed) */
  isVisible?: VisibilityStateType;
  /** Callback when visibility toggle is clicked */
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
    <div className="border-b border-gray-100 pl-[3px]">
      {/* Header */}
      <div className="flex items-center">
        {/* Title area - clickable to expand/collapse */}
        <button
          ref={headerRef}
          onClick={() => setIsExpanded(!isExpanded)}
          aria-expanded={isExpanded}
          className="flex flex-1 items-center gap-2 px-3 py-2.5 text-sm text-gray-800 transition-colors hover:bg-gray-50 focus-visible:-outline-offset-2"
        >
          <Icon className="h-3.5 w-3.5 text-gray-600" />
          <span className="font-semibold">{title}</span>
          {count !== undefined && (
            <span className="text-[11px] font-normal tabular-nums text-gray-600">{count}</span>
          )}
          {tooltip && (
            <span
              className="cursor-help text-gray-500 hover:text-gray-800"
              title={tooltip}
              onClick={(e) => e.stopPropagation()}
            >
              <HelpCircle className="w-3 h-3" />
            </span>
          )}
        </button>

        {/* Add button */}
        {showAddButton && (
          <button
            onClick={onAddClick}
            className="p-2 text-gray-700 hover:text-gray-900 hover:bg-gray-100 transition-colors"
            title={`Add ${title.toLowerCase()}`}
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        )}

        {/* Visibility toggle - before chevron */}
        {showVisibilityToggle && onToggleVisibility && (
          <VisibilityToggleButton
            isVisible={isVisible}
            onToggle={onToggleVisibility}
            size="md"
            visibleTitle={`Hide all ${title.toLowerCase()}`}
            hiddenTitle={`Show all ${title.toLowerCase()}`}
          />
        )}

        {/* Expand/collapse chevron - always at the end */}
        <button
          onClick={() => setIsExpanded(!isExpanded)}
          className="mr-1 p-2 text-gray-600 transition-colors hover:bg-gray-50"
          title={isExpanded ? 'Collapse section' : 'Expand section'}
        >
          {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </button>
      </div>

      {/* Content */}
      {isExpanded && (
        <div className="px-1 pb-3 pt-1 animate-in slide-in-from-top-1 duration-200">
          {children}
        </div>
      )}
    </div>
  );
}
