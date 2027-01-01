import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Choice } from '@/components/ui/Choice';
import { ListGroup } from '@/components/ui/ListGroup';
import { EmptyState } from '@/components/ui/PageState';
import { Remark } from '@/components/versions/Remark';
import type { PanelProps } from '@/types/analytics';
import type { useEnhancedDatasetStats } from '@/hooks/useEnhancedDatasetStats';
import { DEFAULT_TAG_COLOR } from '@/lib/colors';
import { FilterRow, PanelContainer, Section } from '../../shared/PanelComponents';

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
    return <EmptyState title="No tags yet">Tag images in the gallery to see here which tags are rare.</EmptyState>;
  }

  return (
    <PanelContainer>
      {data.imbalance_level !== 'balanced' && (
        <Section>
          <Remark tone={data.imbalance_level === 'severe' ? 'bad' : 'warning'}>{data.class_recommendations.slice(0, 3).join(' ')}</Remark>
        </Section>
      )}
      {categories.length > 1 && (
        <Section>
          <Choice label="Tag category" value={category} onChange={setCategory}>
            <option value="">All categories</option>
            {categories.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Choice>
        </Section>
      )}
      {categories.map(([id, name]) => {
        const inCategory = shown.filter((tag) => (tag.category_id || NO_CATEGORY) === id);
        return (
          inCategory.length > 0 && (
            <ListGroup key={id} title={name}>
              <ul className="py-2">
                {inCategory.map((tag) => (
                  <FilterRow key={tag.tag_id} onClick={() => onFilterUpdate({ tag_ids: [tag.tag_id] })}>
                    <span className="w-28 shrink-0 truncate" title={tag.name}>
                      {tag.name}
                    </span>
                    <span className="h-2.5 flex-1">
                      <span className="block h-full min-w-0.5 rounded-xs" style={{ width: `${(tag.count / most) * 100}%`, backgroundColor: tag.color || DEFAULT_TAG_COLOR }} />
                    </span>
                    <span className="type-figure min-w-8 shrink-0 text-right">{tag.count.toLocaleString()}</span>
                  </FilterRow>
                ))}
              </ul>
            </ListGroup>
          )
        );
      })}
      {tags.length > FIRST_TAGS && (
        <Section>
          <Button variant="outline" size="sm" onClick={() => setShowsAll(!showsAll)}>
            {showsAll ? 'Show fewer tags' : `Show all ${tags.length.toLocaleString()} tags`}
          </Button>
        </Section>
      )}
    </PanelContainer>
  );
}
