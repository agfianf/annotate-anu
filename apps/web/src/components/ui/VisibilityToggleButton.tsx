import { Eye, EyeOff } from '@/components/ui/icons';
import { cn } from '@/lib/utils';

export type VisibilityState = boolean | 'partial';

/** Predefined color themes for the visibility toggle */
export type VisibilityColorTheme = 'neutral' | 'orange' | 'blue' | 'purple' | 'cyan';

interface VisibilityToggleButtonProps {
  /** Visibility state: true (visible), false (hidden), or 'partial' (mixed) */
  isVisible: VisibilityState;
  /** Callback when toggle is clicked */
  onToggle: () => void;
  /** Size variant */
  size?: 'sm' | 'md';
  /** Additional class names */
  className?: string;
  /** Tooltip text for visible state */
  visibleTitle?: string;
  /** Tooltip text for hidden state */
  hiddenTitle?: string;
  /** Disable the button */
  disabled?: boolean;
  /** Color theme for the icon (default: neutral) */
  colorTheme?: VisibilityColorTheme;
}

/** Color classes for each theme */
const colorClasses: Record<VisibilityColorTheme, { visible: string; partial: string; hover: string }> = {
  neutral: {
    visible: 'text-gray-700',
    partial: 'text-gray-500',
    hover: 'hover:bg-gray-100',
  },
  orange: {
    visible: 'text-orange-600',
    partial: 'text-orange-500',
    hover: 'hover:bg-orange-100',
  },
  blue: {
    visible: 'text-blue-600',
    partial: 'text-blue-500',
    hover: 'hover:bg-blue-100',
  },
  purple: {
    visible: 'text-purple-600',
    partial: 'text-purple-500',
    hover: 'hover:bg-purple-100',
  },
  cyan: {
    visible: 'text-cyan-600',
    partial: 'text-cyan-500',
    hover: 'hover:bg-cyan-100',
  },
};

/**
 * Reusable visibility toggle button with Eye/EyeOff icon.
 * Supports three states: visible (true), hidden (false), and partial ('partial').
 */
export function VisibilityToggleButton({
  isVisible,
  onToggle,
  size = 'sm',
  className,
  visibleTitle = 'Hide',
  hiddenTitle = 'Show',
  disabled = false,
  colorTheme = 'neutral',
}: VisibilityToggleButtonProps) {
  const isPartial = isVisible === 'partial';
  const isVisibleBool = isVisible === true;

  const sizeClasses = {
    sm: 'p-0.5',
    md: 'p-1',
  };

  const iconSizeClasses = {
    sm: 'w-3.5 h-3.5',
    md: 'w-4 h-4',
  };

  const colors = colorClasses[colorTheme];

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!disabled) {
      onToggle();
    }
  };

  const title = isPartial
    ? `${hiddenTitle} (some are hidden)`
    : isVisibleBool
    ? visibleTitle
    : hiddenTitle;

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={disabled}
      aria-label={title}
      className={cn(
        'rounded-(--kept-sm,2px) flex-shrink-0 transition-colors',
        sizeClasses[size],
        isVisibleBool
          ? `${colors.visible} ${colors.hover}`
          : isPartial
          ? `${colors.partial} ${colors.hover}`
          : 'text-gray-500 hover:bg-gray-100',
        disabled && 'opacity-50 cursor-not-allowed',
        className
      )}
      title={title}
    >
      {isVisibleBool || isPartial ? (
        <Eye
          className={cn(
            iconSizeClasses[size],
            isPartial && 'opacity-60'
          )}
        />
      ) : (
        <EyeOff className={iconSizeClasses[size]} />
      )}
    </button>
  );
}
