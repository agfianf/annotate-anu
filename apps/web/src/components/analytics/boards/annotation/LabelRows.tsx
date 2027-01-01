import type { ImageFilterContract } from '@/lib/explore-filter-contract';
import type { AnnotationBoardData, LabelStatistics } from '@/types/explore-boards';
import { pick } from '../board-logic';
import { Rows, type Row } from '../Rows';
import type { PartProps } from './parts';

/** What is chosen, by id alone: a label can carry a range of confidence too. */
const chosenLabels = (filters: ImageFilterContract) => filters.labels?.map((label) => label.split(':')[0]) ?? [];

/** A label that stays keeps its range of confidence. */
function pickLabel(filters: ImageFilterContract, id: string): string[] {
  return pick(chosenLabels(filters), id).map((label) => filters.labels?.find((given) => given.split(':')[0] === label) ?? label);
}

interface LabelRowsProps extends Pick<PartProps, 'filters' | 'onFilterUpdate'> {
  all: AnnotationBoardData;
  row: (label: LabelStatistics) => Pick<Row, 'title' | 'value' | 'content'>;
}

/** A row for every label of the project, which chooses it. */
export const LabelRows = ({ all, filters, onFilterUpdate, row }: LabelRowsProps) => (
  <Rows
    noun="labels"
    chosen={chosenLabels(filters)}
    onPick={(id) => onFilterUpdate({ labels: pickLabel(filters, id) })}
    onClear={() => onFilterUpdate({ labels: [] })}
    rows={all.labels.map((label) => ({ id: label.id, name: label.name, color: label.color, ...row(label) }))}
  />
);
