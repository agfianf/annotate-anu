import { ChevronDown, ChevronRight, Minus, MoreVertical, Plus, Settings } from '@/components/ui/icons';
import { useState, useRef, useEffect, useCallback, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { VisibilityToggleButton } from '@/components/ui/VisibilityToggleButton';
import { ColorDot } from '../ColorDot';

export interface RowAction {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  variant?: 'default' | 'danger';
}

interface UnifiedSidebarRowProps {
  /** Display name */
  name: string;
  /** Color for indicator */
  color: string;
  /** Callback when color changes via picker */
  onColorChange?: (color: string) => void;
  /** Optional usage count */
  count?: number;
  /** Filter mode (tri-state: idle, include, exclude) */
  /** 'mixed' is for a group whose tags have different filters. */
  filterMode?: 'idle' | 'include' | 'exclude' | 'mixed';
  /** Whether visible (eye state) */
  isVisible: boolean;
  /** Filter toggle callback (undefined = no filter checkbox) */
  onToggleFilter?: () => void;
  /** Visibility toggle callback */
  onToggleVisibility: () => void;
  /** Whether this item has children */
  expandable?: boolean;
  /** Children to render when expanded */
  children?: ReactNode;
  /** Indentation level (0, 1, 2...) */
  indent?: number;
  /** Hover action menu items */
  actions?: RowAction[];
  /** Show config button (gear icon) */
  showConfigButton?: boolean;
  /** Config button click callback */
  onConfigClick?: () => void;
  /** Show add button (plus icon) for quick tag creation */
  showAddButton?: boolean;
  /** Add button click callback */
  onAddClick?: () => void;
  /** Configuration panel content to render at top of expanded children */
  configPanelContent?: ReactNode;
}

export function UnifiedSidebarRow({
  name,
  color,
  onColorChange,
  count,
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
  const [showActions, setShowActions] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const [menuPosition, setMenuPosition] = useState({ top: 0, left: 0 });

  const handleFilterClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onToggleFilter) {
      onToggleFilter();
    }
  };

  const handleExpandClick = () => {
    if (expandable) {
      setIsExpanded(!isExpanded);
    }
  };

  const updateMenuPosition = useCallback(() => {
    if (menuButtonRef.current) {
      const rect = menuButtonRef.current.getBoundingClientRect();
      const menuWidth = 140;

      // Position dropdown below and aligned to the right of the button
      setMenuPosition({
        top: rect.bottom + 2,
        left: rect.right - menuWidth,
      });
    }
  }, []);

  const handleMenuToggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!isMenuOpen) {
      updateMenuPosition();
    }
    setIsMenuOpen(!isMenuOpen);
  };

  // Update position when menu is open (handle scroll)
  useEffect(() => {
    if (isMenuOpen) {
      updateMenuPosition();
      window.addEventListener('scroll', updateMenuPosition, true);
      window.addEventListener('resize', updateMenuPosition);

      return () => {
        window.removeEventListener('scroll', updateMenuPosition, true);
        window.removeEventListener('resize', updateMenuPosition);
      };
    }
  }, [isMenuOpen, updateMenuPosition]);

  const handleMenuClose = () => {
    setIsMenuOpen(false);
  };

  const handleAddClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsExpanded(true); // Auto-expand when clicking add button
    if (onAddClick) {
      onAddClick();
    }
  };

  const handleConfigClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsExpanded(true); // Auto-expand when clicking config button
    if (onConfigClick) {
      onConfigClick();
    }
  };

  return (
    <div className="relative">
      <div
        className="flex items-center gap-2 cursor-pointer hover:bg-gray-100 py-1.5 pr-2 rounded transition-colors group relative"
        style={{ paddingLeft: `${7 + indent * 16}px` }}
        onClick={expandable ? handleExpandClick : onToggleFilter}
        onMouseEnter={() => setShowActions(true)}
        onMouseLeave={() => setShowActions(false)}
      >
        {/* Filter Checkbox (tri-state: idle, include, exclude) */}
        {onToggleFilter && (
          <button
            type="button"
            aria-label={`Filter by ${name}: ${{ idle: 'off', include: 'only images with it', exclude: 'images with it left out', mixed: 'some of its tags' }[filterMode]}`}
            onClick={handleFilterClick}
            className={`w-4 h-4 rounded border-2 flex items-center justify-center flex-shrink-0 transition-colors ${
              filterMode === 'include'
                ? 'bg-brand-600 border-brand-600'
                : filterMode === 'exclude'
                ? 'bg-red-500 border-red-500'
                : filterMode === 'mixed'
                ? 'bg-white border-brand-600'
                : 'bg-white border-gray-400 hover:border-brand-600 dark:border-control!'
            }`}
            title={
              filterMode === 'include'
                ? 'Only images with this tag. Click to leave them out instead.'
                : filterMode === 'exclude'
                ? 'Images with this tag are left out. Click to stop filtering.'
                : 'Click to show only images with this tag'
            }
          >
            {filterMode === 'include' && (
              <svg className="w-2 h-2 text-white" viewBox="0 0 12 12" fill="none">
                <path
                  d="M2.5 6L5 8.5L9.5 3.5"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            )}
            {filterMode === 'mixed' && <span className="h-1.5 w-1.5 rounded-sm bg-brand-600" />}
            {filterMode === 'exclude' && (
              <Minus className="w-2.5 h-2.5 text-white" strokeWidth={3} />
            )}
          </button>
        )}

        {/* Visibility Eye */}
        <VisibilityToggleButton
          isVisible={isVisible}
          onToggle={onToggleVisibility}
          size="sm"
          visibleTitle="Hide on thumbnails"
          hiddenTitle="Show on thumbnails"
        />

        <ColorDot name={name} color={color} onChange={onColorChange} isFaded={!isVisible} />

        {/* Name */}
        <span
          className={`flex-1 text-sm truncate transition-colors ${
            isVisible ? 'text-slate-700' : 'text-slate-500'
          }`}
        >
          {name}
        </span>

        {/* Count */}
        {count !== undefined && (
          <span className="text-xs text-gray-600 tabular-nums">{count}</span>
        )}

        {/* Add Button (Plus Icon) */}
        {showAddButton && onAddClick && (
          <button
            onClick={handleAddClick}
            className={`p-1 rounded transition-colors ${
              showActions
                ? 'opacity-100 hover:bg-gray-200'
                : 'sr-only group-focus-within:not-sr-only'
            }`}
            title="Add a tag to this group" aria-label={`Add a tag to ${name}`}
          >
            <Plus className="w-3.5 h-3.5 text-gray-600" />
          </button>
        )}

        {/* Config Button (Gear Icon) */}
        {showConfigButton && onConfigClick && (
          <button
            onClick={handleConfigClick}
            className={`p-1 rounded transition-colors ${
              showActions
                ? 'opacity-100 hover:bg-gray-200'
                : 'sr-only group-focus-within:not-sr-only'
            }`}
            title="Settings of this group" aria-label={`Settings of ${name}`}
          >
            <Settings className="w-3.5 h-3.5 text-gray-600" />
          </button>
        )}

        {/* Actions Menu */}
        {actions.length > 0 && (
          <div className="relative">
            <button
              ref={menuButtonRef}
              type="button"
              aria-label={`More actions for ${name}`}
              aria-expanded={isMenuOpen}
              onClick={handleMenuToggle}
              className={`p-1 rounded transition-colors ${
                showActions || isMenuOpen
                  ? 'opacity-100 hover:bg-gray-200'
                  : 'sr-only group-focus-within:not-sr-only'
              }`}
            >
              <MoreVertical className="w-3.5 h-3.5 text-gray-600" />
            </button>
          </div>
        )}

        {/* Expand Chevron */}
        {expandable && (
          <button
            type="button"
            aria-label={`Tags of ${name}`}
            aria-expanded={isExpanded}
            onClick={(e) => {
              e.stopPropagation();
              setIsExpanded(!isExpanded);
            }}
            className="p-0.5 hover:bg-gray-200 rounded transition-colors"
          >
            {isExpanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-gray-600" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-gray-600" />
            )}
          </button>
        )}
      </div>

      {/* Dropdown Menu (Portal) */}
      {isMenuOpen && actions.length > 0 && createPortal(
        <>
          {/* Click-outside overlay */}
          <div
            className="fixed inset-0 z-[9998]"
            onClick={handleMenuClose}
          />

          <div
            className="fixed bg-white border border-gray-200 rounded-lg shadow-xl z-[9999] min-w-[140px] py-1"
            style={{
              top: `${menuPosition.top}px`,
              left: `${menuPosition.left}px`,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {actions.map((action, idx) => (
              <button
                key={idx}
                onClick={(e) => {
                  e.stopPropagation();
                  action.onClick();
                  handleMenuClose();
                }}
                className={`w-full px-3 py-1.5 text-left text-xs flex items-center gap-2 transition-colors ${
                  action.variant === 'danger'
                    ? 'text-red-600 hover:bg-red-50'
                    : 'text-slate-600 hover:bg-gray-100'
                }`}
              >
                <span className="w-3.5 h-3.5">{action.icon}</span>
                <span>{action.label}</span>
              </button>
            ))}
          </div>
        </>,
        document.body
      )}

      {/* Children (nested items) */}
      {expandable && isExpanded && (
        <div className="animate-in slide-in-from-top-1 duration-150">
          {configPanelContent && <div className="mb-1">{configPanelContent}</div>}
          {children}
        </div>
      )}
    </div>
  );
}
