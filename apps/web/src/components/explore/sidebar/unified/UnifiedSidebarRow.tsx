import { useState, type ReactNode } from 'react';
import { ActionsMenu, type ActionItem } from '@/components/ui/ActionsMenu';
import { ChevronRight, Plus, Settings } from '@/components/ui/icons';
import { VisibilityToggleButton } from '@/components/ui/VisibilityToggleButton';
import { shareWords } from '@/lib/share';
import { cn } from '@/lib/utils';
import { CheckMark, type CheckState } from '@/components/ui/CheckMark';
import { ColorDot } from '../ColorDot';
import { ON_HOVER } from '../on-hover';
import { ShareBar } from '../ShareBar';

/** 'mixed' is for a group whose tags have different filters. */
type FilterMode = 'idle' | 'include' | 'exclude' | 'mixed';

const FILTERS: Record<FilterMode, { state: CheckState; label: string; title: string }> = {
  idle: { state: 'off', label: 'off', title: 'Click to show only images with this tag' },
  include: { state: 'on', label: 'only images with it', title: 'Only images with this tag. Click to leave them out instead.' },
  exclude: { state: 'out', label: 'images with it left out', title: 'Images with this tag are left out. Click to stop filtering.' },
  mixed: { state: 'some', label: 'some of its tags', title: 'Click to show only images with this tag' },
};

interface UnifiedSidebarRowProps {
  name: string;
  color: string;
  onColorChange?: (color: string) => void;
  /** Of the images with a tag, or of the tags in a group. */
  count?: number;
  /** The images found, of which the count is a share. A group has none. */
  of?: number;
  filterMode?: FilterMode;
  /** Whether it is shown on the images. */
  isVisible: boolean;
  onToggleFilter?: () => void;
  onToggleVisibility: () => void;
  /** A group: a click on the row opens and closes it. */
  expandable?: boolean;
  children?: ReactNode;
  /** How deep it is in the tree, from 0. */
  indent?: number;
  /** Rare actions, in the menu at the end. */
  actions?: ActionItem[];
  showConfigButton?: boolean;
  onConfigClick?: () => void;
  showAddButton?: boolean;
  onAddClick?: () => void;
  /** Settings of the group, above its tags. */
  configPanelContent?: ReactNode;
}

const actionClass = 'grid size-6 place-items-center rounded-xs text-gray-600 transition-colors hover:bg-tint/5 hover:text-gray-900';

/** A tag or a group of tags: one line with what it filters, its name and how many images have it. */
export function UnifiedSidebarRow({
  name,
  color,
  onColorChange,
  count,
  of,
  filterMode = 'idle',
  isVisible,
  onToggleFilter,
  onToggleVisibility,
  expandable = false,
  children,
  indent = 0,
  actions = [],
  showConfigButton = false,
  onConfigClick,
  showAddButton = false,
  onAddClick,
  configPanelContent,
}: UnifiedSidebarRowProps) {
  const [isExpanded, setIsExpanded] = useState(true);
  const filter = FILTERS[filterMode];

  /** What they add to the group has to be seen. */
  const openWith = (action: () => void) => () => {
    setIsExpanded(true);
    action();
  };

  return (
    <div>
      <div
        className={cn('group/row relative flex h-8 cursor-pointer items-center gap-2.5 pr-3 transition-colors', filterMode === 'include' ? 'bg-brand-50' : 'hover:bg-band')}
        style={{ paddingLeft: 12 + indent * 16 }}
        onClick={expandable ? () => setIsExpanded(!isExpanded) : onToggleFilter}
      >
        {onToggleFilter && (
          <button
            type="button"
            aria-label={`Filter by ${name}: ${filter.label}`}
            title={filter.title}
            onClick={(event) => {
              event.stopPropagation();
              onToggleFilter();
            }}
            className="relative shrink-0 rounded-xs after:absolute after:-inset-1.5"
          >
            <CheckMark state={filter.state} />
          </button>
        )}

        <ColorDot name={name} color={color} onChange={onColorChange} isFaded={!isVisible} />

        <span className="relative flex h-full min-w-0 flex-1 items-center gap-2.5" title={[name, shareWords(count, of)].filter(Boolean).join('\n')}>
          <span className={cn('min-w-0 flex-1 truncate text-sm', isVisible ? 'text-gray-900' : 'text-gray-600')}>
            {name}
          </span>

          <span className="flex shrink-0 items-center">
            {/* The menu lies outside of the row, but React brings its clicks here too */}
            <span className={ON_HOVER} onClick={(event) => event.stopPropagation()}>
              <span className="flex">
                {showAddButton && onAddClick && (
                  <button type="button" onClick={openWith(onAddClick)} className={actionClass} title="Add a tag to this group" aria-label={`Add a tag to ${name}`}>
                    <Plus className="size-3.5" />
                  </button>
                )}
                {showConfigButton && onConfigClick && (
                  <button type="button" onClick={openWith(onConfigClick)} className={actionClass} title="Settings of this group" aria-label={`Settings of ${name}`}>
                    <Settings className="size-3.5" />
                  </button>
                )}
                {actions.length > 0 && <ActionsMenu label={`Actions for ${name}`} items={actions} className="size-6" />}
              </span>
            </span>
            {/* Whatever is hidden on the images says so all the time */}
            <span className={isVisible ? ON_HOVER : undefined}>
              <VisibilityToggleButton isVisible={isVisible} onToggle={onToggleVisibility} size="md" visibleTitle={`Hide ${name} on thumbnails`} hiddenTitle={`Show ${name} on thumbnails`} className="block" />
            </span>
            {count !== undefined && <span className={cn('type-figure ml-1.5', of !== undefined && count > 0 ? 'text-gray-900' : 'text-gray-600')}>{count.toLocaleString()}</span>}
          </span>
          <ShareBar count={count} of={of} color={color} />
        </span>

        {expandable && (
          <button
            type="button"
            aria-label={`Tags of ${name}`}
            aria-expanded={isExpanded}
            onClick={(event) => {
              event.stopPropagation();
              setIsExpanded(!isExpanded);
            }}
            className={cn(actionClass, '-ml-1.5 -mr-1.5 shrink-0')}
          >
            <ChevronRight className={cn('size-3.5 transition-transform duration-150 motion-reduce:transition-none', isExpanded && 'rotate-90')} />
          </button>
        )}
      </div>

      {expandable && isExpanded && (
        <>
          {configPanelContent}
          {children}
        </>
      )}
    </div>
  );
}
