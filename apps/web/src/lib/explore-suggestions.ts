/** What of a model's open suggestions is drawn on an image of the gallery. */

import type { OpenSuggestions } from './data-management-client';

interface SuggestionTag {
  x: number;
  y: number;
  name: string;
  confidence?: number | null;
  color: string;
}

export interface DrawnSuggestions {
  /** Every shape, as one SVG path in shares of the image. */
  outline: string;
  /** The shapes of each colour. One path for all of them: a page can show thousands of shapes, and the dashes start anew at each one either way. */
  byColor: [color: string, path: string][];
  /** Where the name of each shape goes, at its top left. */
  tags: SuggestionTag[];
}

export function drawnSuggestions(
  suggestions: OpenSuggestions | null | undefined,
  { boxes, outlines, isShown }: { boxes: boolean; outlines: boolean; isShown?: (labelId?: string, confidence?: number) => boolean }
): DrawnSuggestions | null {
  if (!suggestions) return null;
  const shapes: (SuggestionTag & { path: string })[] = [];
  const add = (shape: { label_id?: string; label_name: string | null; label_color: string; confidence?: number | null }, x: number, y: number, path: string) => {
    if (isShown && !isShown(shape.label_id, shape.confidence ?? undefined)) return;
    shapes.push({ x, y, path, name: shape.label_name ?? '', confidence: shape.confidence, color: shape.label_color });
  };
  if (boxes) {
    for (const box of suggestions.bboxes) add(box, box.x_min, box.y_min, `M${box.x_min} ${box.y_min}H${box.x_max}V${box.y_max}H${box.x_min}Z`);
  }
  if (outlines) {
    for (const outline of suggestions.polygons) {
      if (outline.points.length === 0) continue;
      const left = Math.min(...outline.points.map(([x]) => x));
      const top = Math.min(...outline.points.map(([, y]) => y));
      add(outline, left, top, `M${outline.points.map(([x, y]) => `${x} ${y}`).join('L')}Z`);
    }
  }
  if (shapes.length === 0) return null;

  const byColor = new Map<string, string>();
  for (const { color, path } of shapes) byColor.set(color, (byColor.get(color) ?? '') + path);
  return {
    outline: shapes.map(({ path }) => path).join(''),
    byColor: [...byColor],
    tags: shapes.filter(({ name }) => name).map(({ x, y, name, confidence, color }) => ({ x, y, name, confidence, color })),
  };
}
