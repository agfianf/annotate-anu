import { useState, useMemo, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { AlertTriangle, Check, ChevronDown, Tag as TagIcon } from '@/components/ui/icons';
import type { PanelProps } from '@/types/analytics';
import { useEnhancedDatasetStats } from '@/hooks/useEnhancedDatasetStats';
import { useAnalyticsToast } from '@/hooks/useAnalyticsToast';
import { cn } from '@/lib/utils';
import { SECTION_CARD_CLASS, TAB_CONTENT_CLASS } from './layout';
import { SectionCard } from './SectionCard';
import { DEFAULT_TAG_COLOR } from '@/lib/colors';

/**
 * Types for grouped tag chart
 */
interface TagItem {
  name: string;
  count: number;
  color: string;
  tag_id: string;
}

interface GroupedCategory {
  category_id: string | null;
  category_name: string;
  category_color: string;
  tags: TagItem[];
}

/**
 * Category Dropdown Component
 */
function CategoryDropdown({
  categories,
  selectedCategoryId,
  onSelect,
  prefersReducedMotion,
}: {
  categories: GroupedCategory[];
  selectedCategoryId: string | null;
  onSelect: (categoryId: string | null) => void;
  prefersReducedMotion: boolean;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const allOptions = [
    { id: null, name: 'All Categories', color: null },
    ...categories.map(c => ({ id: c.category_id, name: c.category_name, color: c.category_color })),
  ];

  const selectedOption = allOptions.find(opt => opt.id === selectedCategoryId) || allOptions[0];

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  return (
    <div className="relative" ref={dropdownRef}>
      <div className="mb-1">
        <label className="text-[10px] font-semibold text-gray-500 uppercase tracking-wide">
          Category:
        </label>
      </div>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="w-full h-8 px-3 py-1.5 text-xs text-gray-700 bg-white/80 border border-brand-200/50 rounded-lg
                   hover:bg-brand-50/50 transition-colors focus:outline-none focus:ring-2 focus:ring-brand-500
                   flex items-center justify-between"
      >
        <span className="flex items-center gap-1.5 truncate">
          {selectedOption.color && (
            <div className="w-1 h-3.5 flex-shrink-0" style={{ backgroundColor: selectedOption.color }} />
          )}
          {selectedOption.name}
        </span>
        <ChevronDown className={`w-3.5 h-3.5 text-gray-400 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={prefersReducedMotion ? {} : { opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? {} : { opacity: 0, y: -8 }}
            transition={{ duration: prefersReducedMotion ? 0.01 : 0.15 }}
            className="absolute top-full left-0 right-0 mt-1 max-h-60 overflow-y-auto z-50
                       bg-white/95 backdrop-blur-sm border border-brand-200/50 rounded-lg shadow-xl"
          >
            {allOptions.map((option) => {
              const isSelected = option.id === selectedCategoryId;
              return (
                <div
                  key={option.id || 'all'}
                  onClick={() => { onSelect(option.id); setIsOpen(false); }}
                  className={`px-3 py-2 text-xs cursor-pointer flex items-center justify-between gap-2
                             ${isSelected ? 'bg-brand-100/50 font-semibold' : 'hover:bg-brand-50/50'}`}
                >
                  <div className="flex items-center gap-1.5 truncate">
                    {option.color && (
                      <div className="w-1 h-3.5 flex-shrink-0" style={{ backgroundColor: option.color }} />
                    )}
                    <span>{option.name}</span>
                  </div>
                  {isSelected && <Check className="w-3.5 h-3.5 text-brand-600" />}
                </div>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/**
 * Balance Score Badge
 */
function BalanceScoreBadge({
  balanceScore,
  imbalanceLevel,
}: {
  balanceScore: number;
  imbalanceLevel: 'balanced' | 'moderate' | 'severe';
}) {
  const colors = {
    balanced: { bg: 'bg-success-50/80', border: 'border-success-200/50', text: 'text-success-700', circle: 'var(--color-success-500)' },
    moderate: { bg: 'bg-yellow-50/80', border: 'border-yellow-200/50', text: 'text-yellow-700', circle: '#F59E0B' },
    severe: { bg: 'bg-red-50/80', border: 'border-red-200/50', text: 'text-red-700', circle: '#EF4444' },
  };
  const colorScheme = colors[imbalanceLevel];

  return (
    <div>
      <div className="mb-1">
        <label className="text-[10px] font-semibold text-gray-500 uppercase tracking-wide">Balance Score:</label>
      </div>
      <div className={`h-8 px-2.5 py-1.5 border rounded-lg flex items-center gap-1.5 ${colorScheme.bg} ${colorScheme.border}`}>
        <div className="w-2 h-2 rounded-full" style={{ backgroundColor: colorScheme.circle }} />
        <span className={`text-xs font-medium truncate ${colorScheme.text}`}>
          {balanceScore}% {imbalanceLevel}
        </span>
      </div>
    </div>
  );
}

/**
 * Class Balance Tab Content - With interactive tag distribution chart
 */
export function ClassBalanceTab({
  data,
  onFilterUpdate,
  prefersReducedMotion,
}: {
  data: NonNullable<ReturnType<typeof useEnhancedDatasetStats>['data']>;
  onFilterUpdate: PanelProps['onFilterUpdate'];
  prefersReducedMotion: boolean;
}) {
  const { showSuccess } = useAnalyticsToast();
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);

  // Group tags by category
  const { groupedTagData, maxTagCount, allCategories } = useMemo(() => {
    if (!data?.tag_distribution) return { groupedTagData: [], maxTagCount: 0, allCategories: [] };

    const groups: Map<string, GroupedCategory> = new Map();
    let maxCount = 0;

    const filteredTags = selectedCategoryId
      ? data.tag_distribution.filter(tag => tag.category_id === selectedCategoryId)
      : data.tag_distribution;

    filteredTags.slice(0, 20).forEach((tag) => {
      const categoryKey = tag.category_id || 'uncategorized';
      if (!groups.has(categoryKey)) {
        groups.set(categoryKey, {
          category_id: tag.category_id || null,
          category_name: tag.category_name || 'Uncategorized',
          category_color: tag.category_color || '#6B7280',
          tags: [],
        });
      }
      groups.get(categoryKey)!.tags.push({
        name: tag.name,
        count: tag.count,
        color: tag.color || DEFAULT_TAG_COLOR,
        tag_id: tag.tag_id,
      });
      if (tag.count > maxCount) maxCount = tag.count;
    });

    const allCategoriesMap: Map<string, GroupedCategory> = new Map();
    data.tag_distribution.forEach((tag) => {
      const categoryKey = tag.category_id || 'uncategorized';
      if (!allCategoriesMap.has(categoryKey)) {
        allCategoriesMap.set(categoryKey, {
          category_id: tag.category_id || null,
          category_name: tag.category_name || 'Uncategorized',
          category_color: tag.category_color || '#6B7280',
          tags: [],
        });
      }
    });

    return {
      groupedTagData: Array.from(groups.values()),
      maxTagCount: maxCount,
      allCategories: Array.from(allCategoriesMap.values()),
    };
  }, [data, selectedCategoryId]);

  const handleCategorySelect = (categoryId: string | null) => {
    setSelectedCategoryId(categoryId);
    const categoryName = categoryId
      ? allCategories.find(c => c.category_id === categoryId)?.category_name || 'Unknown'
      : 'All Categories';
    showSuccess(`Filtered to ${categoryName}`, { icon: '🏷️' });
  };

  const handleTagClick = (tag: TagItem) => {
    if (!tag?.tag_id) return;
    onFilterUpdate({ tag_ids: [tag.tag_id] });
    showSuccess(`Filtering by tag: ${tag.name}`, { icon: '🏷️' });
  };

  const balanceScore = Math.round((1 - data.imbalance_score) * 100);

  return (
    <div className={TAB_CONTENT_CLASS}>
      {/* Filter Controls */}
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="flex-1 min-w-[160px]">
          <CategoryDropdown
            categories={allCategories}
            selectedCategoryId={selectedCategoryId}
            onSelect={handleCategorySelect}
            prefersReducedMotion={prefersReducedMotion}
          />
        </div>
        <div className="flex-shrink-0 sm:w-[180px]">
          <BalanceScoreBadge balanceScore={balanceScore} imbalanceLevel={data.imbalance_level} />
        </div>
      </div>

      {/* Tag Distribution Chart */}
      <SectionCard
        title="Tag Distribution"
        icon={TagIcon}
        iconColor="text-brand-500"
        badge={<span className="text-[10px] text-gray-500">Click to filter</span>}
      >
        <div className="max-h-80 overflow-y-auto space-y-1">
          {groupedTagData.map((group, groupIndex) => (
            <div key={group.category_id || 'uncategorized'}>
              {group.tags.map((tag) => (
                <div
                  key={tag.tag_id}
                  className="flex items-center gap-1.5 py-1 cursor-pointer hover:bg-white/10 transition-colors rounded px-1"
                  onClick={() => handleTagClick(tag)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => e.key === 'Enter' && handleTagClick(tag)}
                >
                  <div className="w-1 h-4 flex-shrink-0 rounded-sm" style={{ backgroundColor: group.category_color }} />
                  <span className="w-20 min-w-[80px] text-[11px] text-gray-700 truncate font-medium" title={tag.name}>{tag.name}</span>
                  <div className="flex-1 h-4 bg-white/10 rounded">
                    <div
                      className="h-full rounded transition-all duration-300"
                      style={{ width: `${maxTagCount > 0 ? (tag.count / maxTagCount) * 100 : 0}%`, backgroundColor: tag.color }}
                    />
                  </div>
                  <span className="w-8 text-[11px] text-gray-400 text-right tabular-nums font-medium">{tag.count}</span>
                </div>
              ))}
              {groupIndex < groupedTagData.length - 1 && (
                <div className="flex items-center gap-1.5 py-1 my-0.5">
                  <div className="flex-1 border-t border-dashed border-white/20" />
                  <span className="flex items-center gap-1 px-1.5 text-[10px] font-semibold text-gray-700">
                    <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: group.category_color }} />
                    {group.category_name}
                  </span>
                  <div className="flex-1 border-t border-dashed border-white/20" />
                </div>
              )}
            </div>
          ))}
        </div>
      </SectionCard>

      {/* Imbalance Insights */}
      {data.imbalance_level !== 'balanced' && (
        <div className={cn(
          SECTION_CARD_CLASS,
          data.imbalance_level === 'severe' ? 'border-red-500/30' : 'border-yellow-500/30'
        )}>
          <div className="flex items-center gap-1.5 mb-2">
            <AlertTriangle className={cn('w-3.5 h-3.5', data.imbalance_level === 'severe' ? 'text-red-400' : 'text-yellow-400')} />
            <span className="text-xs font-semibold text-gray-700">
              {data.imbalance_level === 'severe' ? 'Severe' : 'Moderate'} Imbalance Detected
            </span>
          </div>
          {data.class_recommendations.length > 0 && (
            <ul className="space-y-1">
              {data.class_recommendations.slice(0, 3).map((rec, i) => (
                <li key={i} className="text-[10px] text-gray-400">{rec}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
