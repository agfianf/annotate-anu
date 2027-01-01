/** The boxes, outlines and names on an image, in the pixels of the screen: every line is as thick, and every name as large, on a small tile as on the large picture. */

import { memo, useId, useMemo } from 'react';
import type { AnnotationDisplayState, FillOpacityLevel, StrokeWidthLevel } from '@/hooks/useExploreVisibility';
import { DIM_LEVEL_MAP } from '@/lib/appearance';
import { getTextColorForBackground } from '@/lib/colors';
import { labelKey, paint, pathOf, placeNames, type DrawnShape, type NameTag, type Rect } from '@/lib/drawn-shapes';

const LINE: Record<StrokeWidthLevel, number> = { thin: 1, normal: 1.75, medium: 2.5, thick: 3.5, 'extra-thick': 5 };
const OPACITY: Record<FillOpacityLevel, number> = { none: 0, light: 0.14, medium: 0.28, strong: 0.45, solid: 0.65 };
const LINE_OPACITY: Record<FillOpacityLevel, number> = { none: 0, light: 0.3, medium: 0.55, strong: 0.8, solid: 1 };

/** On a picture this low, full lines would cover what they are about. */
const LOW = 110;

const Name = ({ x, y, width, height, text, color, size }: NameTag & { size: number }) => (
  <>
    <rect x={x} y={y} width={width} height={height} rx="1.5" fill={color} />
    <text x={x + 4} y={y + height / 2 + size * 0.36} fontSize={size} fontWeight="600" fill={getTextColorForBackground(color)}>{text}</text>
  </>
);

interface ShapesProps {
  shapes: readonly DrawnShape[];
  width: number;
  height: number;
  line: number;
  display: AnnotationDisplayState;
}

const Shapes = memo(function Shapes({ shapes, width, height, line, display }: ShapesProps) {
  const { halos, lines, dashes } = useMemo(() => paint(shapes, width, height), [shapes, width, height]);
  const lineOpacity = LINE_OPACITY[display.strokeOpacity];
  return (
    <g fill="none" strokeWidth={line} strokeLinejoin="round">
      {lineOpacity > 0 && halos.map(([color, path]) => <path key={color} d={path} stroke={color} strokeOpacity={0.5 * lineOpacity} strokeWidth={line + 1.5} />)}
      {lines.map(([color, path]) => <path key={color} d={path} stroke={color} strokeOpacity={lineOpacity} fill={color} fillOpacity={OPACITY[display.fillOpacity]} />)}
      {dashes.map(([color, path]) => <path key={color} d={path} stroke={color} strokeOpacity={lineOpacity} strokeDasharray={`${line * 2.5} ${line * 2}`} />)}
    </g>
  );
});

interface AnnotationOverlayProps {
  /** Keeps its identity while nothing changes, see `shapesOf`. */
  shapes: readonly DrawnShape[];
  /** Of the picture on the screen, in px. */
  width: number;
  height: number;
  display: AnnotationDisplayState;
  /** Where the tile shows something else. */
  taken?: Rect[];
  /** Everything but this label steps back. */
  onlyLabel?: string | null;
  /** The shape below the pointer: filled, and with its name. */
  pointed?: DrawnShape | null;
  /** The shape one came for. It is drawn in any case, and a ring shows where a tiny one is. */
  marked?: DrawnShape | null;
}

/** In px. An object smaller than this gets the ring. */
const TINY = 28;
const RING = 44;

function Marked({ shape, width, height, line }: { shape: DrawnShape; width: number; height: number; line: number }) {
  const path = pathOf(shape, width, height);
  const middle = { x: ((shape.left + shape.right) / 2) * width, y: ((shape.top + shape.bottom) / 2) * height };
  const isTiny = Math.max((shape.right - shape.left) * width, (shape.bottom - shape.top) * height) < TINY;
  // A tiny one has no room for a name of its own, so it stands at the ring
  const [across, down] = [RING / 2 / width, RING / 2 / height];
  const named = isTiny ? { ...shape, left: middle.x / width - across, right: middle.x / width + across, top: middle.y / height - down, bottom: middle.y / height + down } : shape;
  const [name] = placeNames([named], width, height, { size: 12, withConfidence: true });
  const edge = getTextColorForBackground(shape.color);
  return (
    <g fill="none" strokeLinejoin="round">
      {[{ stroke: edge, strokeOpacity: 0.7, strokeWidth: line + 4 }, { stroke: shape.color, strokeWidth: line + 1.5 }].map((look) => (
        <g key={look.strokeWidth} {...look}>
          <path d={path} strokeWidth={isTiny ? look.strokeWidth - line - 0.5 : undefined} />
          {isTiny && <circle cx={middle.x} cy={middle.y} r={RING / 2} />}
        </g>
      ))}
      {name && <Name {...name} size={12} />}
    </g>
  );
}

export const AnnotationOverlay = memo(function AnnotationOverlay({ shapes, width, height, display, taken, onlyLabel = null, pointed = null, marked = null }: AnnotationOverlayProps) {
  const maskId = useId();
  const isLow = height < LOW;
  const line = LINE[display.strokeWidth] * (isLow ? 0.7 : 1);
  const size = height >= 480 ? 12 : isLow ? 9 : 10;
  const { showLabels, showConfidence, highlightMode } = display;

  const inFront = useMemo(() => (onlyLabel === null ? shapes : shapes.filter((shape) => labelKey(shape) === onlyLabel)), [shapes, onlyLabel]);
  const behind = useMemo(() => (onlyLabel === null ? [] : shapes.filter((shape) => labelKey(shape) !== onlyLabel)), [shapes, onlyLabel]);
  const names = useMemo(
    () => (showLabels || onlyLabel !== null ? placeNames(inFront, width, height, { size, withConfidence: showConfidence, taken }) : []),
    [showLabels, showConfidence, onlyLabel, inFront, width, height, size, taken]
  );
  const holes = useMemo(() => (highlightMode ? inFront.map((shape) => pathOf(shape, width, height)).join('') : ''), [highlightMode, inFront, width, height]);
  const pointedName = pointed && placeNames([pointed], width, height, { size: 12, withConfidence: true })[0];

  // Darkening counts for images without annotations too: that is how they stand out
  if (shapes.length === 0 && !highlightMode && !marked) return null;
  return (
    <svg aria-hidden="true" width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="pointer-events-none absolute left-0 top-0">
      {highlightMode && (
        <>
          <mask id={maskId}>
            <path d={`M0 0H${width}V${height}H0Z`} fill="white" />
            <path d={holes} fill="black" />
          </mask>
          <path d={`M0 0H${width}V${height}H0Z`} fillOpacity={DIM_LEVEL_MAP[display.dimLevel]} mask={`url(#${maskId})`} />
        </>
      )}
      {behind.length > 0 && <g opacity="0.22"><Shapes shapes={behind} width={width} height={height} line={line} display={display} /></g>}
      <Shapes shapes={inFront} width={width} height={height} line={line} display={display} />
      {names.map((name, index) => <Name key={index} {...name} size={size} />)}
      {marked && <Marked shape={marked} width={width} height={height} line={line} />}
      {pointed && (
        <>
          <path d={pathOf(pointed, width, height)} fill={pointed.color} fillOpacity="0.28" stroke={pointed.color} strokeWidth={line + 1} strokeLinejoin="round" />
          {pointedName && <Name {...pointedName} size={12} />}
        </>
      )}
    </svg>
  );
});
