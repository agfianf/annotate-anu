import type { ImageFilterContract } from '@/lib/explore-filter-contract';
import type { AnnotatedImages } from '@/types/explore-boards';
import { percentOf } from './board-logic';
import type { Figure } from './BoardHead';

/** The images in view with and without annotations. The board leaves this filter out, as every chart does, so it is applied here. */
export function annotatedInView({ is_annotated: { yes, no } }: { is_annotated: AnnotatedImages }, { is_annotated: chosen }: ImageFilterContract): AnnotatedImages {
  return { yes: chosen === false ? 0 : yes, no: chosen === true ? 0 : no };
}

export function annotatedFigure(board: { is_annotated: AnnotatedImages }, filters: ImageFilterContract): Figure {
  const { yes, no } = annotatedInView(board, filters);
  return { name: 'Annotated', value: yes.toLocaleString(), of: percentOf(yes, yes + no) };
}
