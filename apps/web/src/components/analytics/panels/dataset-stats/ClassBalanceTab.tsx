import { useMemo, useState } from 'react';
import { AlertTriangle, ChevronRight } from '@/components/ui/icons';
import { Button } from '@/components/ui/button';
import { Choice } from '@/components/project-config/ListParts';
import type { PanelProps } from '@/types/analytics';
import type { useEnhancedDatasetStats } from '@/hooks/useEnhancedDatasetStats';
import { DEFAULT_TAG_COLOR } from '@/lib/colors';
import { PanelContainer, Section } from '../../shared/PanelComponents';

const FIRST_TAGS = 20;
const NO_CATEGORY = 'Uncategorized';

/** How often each tag is used, by category. */
export function ClassBalanceTab({
  data,
  onFilterUpdate,
}: {
  data: NonNullable<ReturnType<typeof useEnhancedDatasetStats>['data']>;
  onFilterUpdate: PanelProps['onFilterUpdate'];
}) {
  const [category, setCategory] = useState('');
  const [showsAll, setShowsAll] = useState(false);

  const categories = useMemo(
    () => [...new Map(data.tag_distribution.map((tag) => [tag.category_id || NO_CATEGORY, tag.category_name || NO_CATEGORY]))],
    [data]
  );
  const tags = category ? data.tag_distribution.filter((tag) => (tag.category_id || NO_CATEGORY) === category) : data.tag_distribution;
  const shown = showsAll ? tags : tags.slice(0, FIRST_TAGS);
  const most = Math.max(...tags.map(({ count }) => count), 1);

  if (data.tag_distribution.length === 0) {
    return <p className="p-4 text-sm text-gray-600">Tag images in the gallery to see here which tags are rare.</p>;
  }

  return (
    <PanelContainer>
      {data.imbalance_level !== 'balanced' && (
        <div className="flex gap-2 text-sm">
          <AlertTriangle className={`mt-0.5 h-4 w-4 shrink-0 ${data.imbalance_level === 'severe' ? 'text-red-600' : 'text-amber-600'}`} />
          <ul className="space-y-1 text-gray-700">
            {data.class_recommendations.slice(0, 3).map((advice) => (
              <li key={advice}>{advice}</li>
            ))}
          </ul>
        </div>
      )}
      {categories.length > 1 && (
        <Choice label="Tag category" value={category} onChange={setCategory}>
          <option value="">All categories</option>
          {categories.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </Choice>
      )}
      {categories.map(([id, name]) => {
        const inCategory = shown.filter((tag) => (tag.category_id || NO_CATEGORY) === id);
        return (
          inCategory.length > 0 && (
            <Section key={id} title={name}>
              <ul>
                {inCategory.map((tag) => (
                  <li key={tag.tag_id}>
                    <button
                      type="button"
                      onClick={() => onFilterUpdate({ tag_ids: [tag.tag_id] })}
                      className="-mx-1.5 flex w-[calc(100%+0.75rem)] items-center gap-3 rounded px-1.5 py-1 text-left text-sm transition-colors hover:bg-gray-100"
                    >
                      <span className="w-28 shrink-0 truncate text-gray-900" title={tag.name}>
                        {tag.name}
                      </span>
                      <span className="h-3 flex-1">
                        <span className="block h-full" style={{ width: `${(tag.count / most) * 100}%`, backgroundColor: tag.color || DEFAULT_TAG_COLOR }} />
                      </span>
                      <span className="min-w-8 shrink-0 text-right tabular-nums text-gray-600">{tag.count.toLocaleString()}</span>
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-gray-500" />
                    </button>
                  </li>
                ))}
              </ul>
            </Section>
          )
        );
      })}
      {tags.length > FIRST_TAGS && (
        <Button variant="outline" size="sm" onClick={() => setShowsAll(!showsAll)}>
          {showsAll ? 'Show fewer tags' : `Show all ${tags.length.toLocaleString()} tags`}
        </Button>
      )}
    </PanelContainer>
  );
}
