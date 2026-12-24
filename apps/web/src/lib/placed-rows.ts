/** Joins the rows of a justified layout with their images, and hands out the same objects again for a row that did not change. */

import type { LayoutRow } from './justified-layout';

export type PlacedImage<T> = T & { rowIndex: number; columnIndex: number; scaleFactor: number };

interface PlacedRow {
  row: LayoutRow;
  /** The images as they came in: an image with a new tag is a new object, and its row has to be drawn again. */
  sources: object[];
  images: PlacedImage<object>[];
  index: number;
}

/** The last placement of each row, under its first image, so that it goes away together with the image. */
const lastPlacement = new WeakMap<object, PlacedRow>();

export function placeRows<T extends { id: string }>(
  images: T[],
  rows: LayoutRow[]
): { rows: LayoutRow[]; rowImageLists: PlacedImage<T>[][] } {
  // The layout puts every image into a row, in the order they came
  let next = 0;
  const placed = rows.map((row, index): PlacedRow => {
    const sources = images.slice(next, next + row.images.length);
    next += row.images.length;

    const last = lastPlacement.get(sources[0]);
    if (
      last &&
      last.index === index &&
      last.row.height === row.height &&
      last.row.scaleFactor === row.scaleFactor &&
      last.sources.length === sources.length &&
      last.sources.every((source, column) => source === sources[column])
    ) {
      return last;
    }

    const fresh: PlacedRow = {
      row,
      index,
      sources,
      images: sources.map((image, columnIndex) => ({ ...image, rowIndex: index, columnIndex, scaleFactor: row.scaleFactor })),
    };
    lastPlacement.set(sources[0], fresh);
    return fresh;
  });

  return {
    rows: placed.map(({ row }) => row),
    rowImageLists: placed.map((row) => row.images as PlacedImage<T>[]),
  };
}
