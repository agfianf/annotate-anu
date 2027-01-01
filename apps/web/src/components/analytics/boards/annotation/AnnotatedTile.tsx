import { chosenImages } from '../image/parts';
import { CountTile } from '../image/CountTile';
import { percentOf } from '../board-logic';
import type { PartProps } from './parts';

const rows = ({ yes, no }: { yes: number; no: number }) => [
  { id: 'yes', name: 'Annotated', images: yes },
  { id: 'no', name: 'Not annotated', images: no },
];

/** Images with and without annotations. It sets the same filter as the list in the toolbar, which takes one of the two. */
export function AnnotatedTile({ board, all, filters, onFilterUpdate, className }: PartProps) {
  const { yes, no } = board.is_annotated;
  const chosen = filters.is_annotated;
  return (
    <CountTile
      title="Annotated or not"
      info="An image counts as annotated as soon as there is one box, polygon, point or label of the whole image on it."
      items={rows(board.is_annotated)}
      all={rows(all.is_annotated)}
      finding={() => (chosen !== undefined ? chosenImages(board) : yes + no === 0 ? 'No images' : no === 0 ? 'Every image is annotated' : `${percentOf(yes, yes + no)} of the images are annotated`)}
      chosen={chosen === undefined ? [] : [chosen ? 'yes' : 'no']}
      onChoose={([id]) => onFilterUpdate({ is_annotated: id === undefined ? undefined : id === 'yes' })}
      isSingle
      className={className}
    />
  );
}
