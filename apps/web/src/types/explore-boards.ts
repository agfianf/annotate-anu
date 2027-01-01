/** What the two boards of charts in Explore read. The API describes each field, see `schemas/explore_board.py`. */

/** Bar `n` goes from `edges[n]` up to `edges[n + 1]`, and `highs[n]` is the largest number in it. The first bar also has what is below it, the last one what is above. */
export interface Bars {
  edges: number[];
  highs: number[];
  /** Images, or boxes or polygons where `images` is there too. */
  counts: number[];
  images: number[] | null;
  median: number | null;
}

/** A chart of dots. `shown` is less than `total` when some are left out. */
export interface Points {
  points: number[][];
  shown: number;
  total: number;
}

export interface CheckState {
  images: number;
  measured: number;
  failed: number;
  /** Images a new check would look at, those that an earlier version measured among them. */
  waiting: number;
}

export interface NamedCount {
  id: string;
  name: string;
  color: string | null;
  images: number;
}

export type ImageBars =
  | 'red' | 'green' | 'blue' | 'brightness' | 'contrast' | 'quality' | 'colorfulness' | 'laplacian' | 'uniqueness' | 'aspect_ratio' | 'file_size';

export interface ImageBoardData {
  total: number;
  check: CheckState;
  bars: Record<ImageBars, Bars>;
  /** Images wider than tall, of those in the bars of `aspect_ratio`. */
  landscape: number;
  /** Width, height and number of images. */
  sizes: Points;
  /** Average red, green and blue from 0 to 1. */
  colors: Points;
  /** Images in which red, green and blue is the strongest, under all filters. */
  strongest: number[];
  /** Red, green and blue: the part of all pixels in each of 32 steps. */
  pixels: Points | null;
  issues: NamedCount[];
  tags: NamedCount[];
}

export type ObjectBars = 'box_size' | 'box_ratio' | 'polygon_size' | 'polygon_points' | 'polygon_fill';

export interface LabelStatistics {
  id: string;
  name: string;
  color: string | null;
  boxes: number;
  polygons: number;
  images: number;
  /** Sizes in pixels below which 10, 25, 50, 75 and 90 of 100 stay. */
  sizes: [number, number, number, number, number] | null;
}

/** Objects over each cell of a grid, row by row from the upper left. */
export interface Heat {
  columns: number;
  rows: number;
  cells: number[];
  objects: number;
}

export interface AnnotationBoardData {
  total: number;
  boxes: number;
  polygons: number;
  bars: Record<ObjectBars | 'object_count', Bars>;
  box_heat: Heat;
  polygon_heat: Heat;
  extent_edges: number[];
  extent_highs: number[];
  /** The cell of the width, the cell of the height, boxes, images. */
  extent: [number, number, number, number][];
  labels: LabelStatistics[];
  together: { labels: string[]; pairs: [number, number, number][] };
}

/** Where one image stands in the charts. */
export interface ImageValues {
  numbers: Record<string, number | null>;
  objects: {
    kind: 'box' | 'polygon';
    label: string;
    around: (number | null)[];
    size: number | null;
    ratio: number | null;
    width: number | null;
    height: number | null;
    points: number | null;
    fill: number | null;
  }[];
}
