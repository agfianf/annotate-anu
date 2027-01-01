/** The boxes, outlines and names on an image, in the pixels of the screen: every line is as thick, and every name as large, on a small tile as on the large picture. */

import { memo, useId, useMemo } from 'react';
import type { AnnotationDisplayState, FillOpacityLevel, StrokeWidthLevel } from '@/hooks/useExploreVisibility';
import { DIM_LEVEL_MAP } from '@/lib/appearance';
import { getTextColorForBackground } from '@/lib/colors';
import { isTiny, labelKey, paint, pathOf, placeNames, ringFor, ringPath, ringsFor, type DrawnShape, type NameTag, type Rect } from '@/lib/drawn-shapes';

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

const NONE: readonly DrawnShape[] = [];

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

/** What met the filters, at full strength whatever the look is: a white line with a dark edge around the colour of the label, which no picture and no label has, and a ring where a shape is too small to see. */
const Matches = memo(function Matches({ shapes, width, height, line, display }: ShapesProps) {
  const { all, lines } = useMemo(() => {
    const lines = new Map(paint(shapes, width, height).lines);
    const radius = ringFor(height) / 2;
    const rings = new Map<string, string>();
    for (const ring of ringsFor(shapes, width, height)) rings.set(ring.color, (rings.get(ring.color) ?? '') + ringPath(ring, radius));
    return { all: [...lines.values(), ...rings.values()].join(''), lines: [...lines].map(([color, path]) => ({ color, path, ring: rings.get(color) })) };
  }, [shapes, width, height]);
  const edge = height < LOW ? 1.75 : 2.25;
  return (
    <g fill="none" strokeLinejoin="round" strokeLinecap="round">
      <path d={all} stroke="#0e0e10" strokeOpacity="0.55" strokeWidth={line + edge + 1.5} />
      <path d={all} stroke="#ffffff" strokeWidth={line + edge} />
      {lines.map(({ color, path, ring }) => (
        <g key={color} stroke={color} strokeWidth={line + 0.25}>
          <path d={path} fill={color} fillOpacity={OPACITY[display.fillOpacity]} />
          {ring && <path d={ring} />}
        </g>
      ))}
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
  /** The filters ask for something in an annotation: what met them stands out, and everything else steps back. */
  marksMatches?: boolean;
  /** Everything but this label steps back, whatever met the filters. */
  onlyLabel?: string | null;
  /** The shape below the pointer: filled, and with its name. */
  pointed?: DrawnShape | null;
  /** The shape one came for. It is drawn in any case, and a ring shows where a tiny one is. */
  marked?: DrawnShape | null;
}

function Marked({ shape, width, height, line }: { shape: DrawnShape; width: number; height: number; line: number }) {
  const path = pathOf(shape, width, height);
  const middle = { x: ((shape.left + shape.right) / 2) * width, y: ((shape.top + shape.bottom) / 2) * height };
  const hasRing = isTiny(shape, width, height);
  const radius = ringFor(height) / 2;
  // A tiny one has no room for a name of its own, so it stands at the ring
  const [across, down] = [radius / width, radius / height];
  const named = hasRing ? { ...shape, left: middle.x / width - across, right: middle.x / width + across, top: middle.y / height - down, bottom: middle.y / height + down } : shape;
  const [name] = placeNames([named], width, height, { size: 12, withConfidence: true });
  const edge = getTextColorForBackground(shape.color);
  return (
    <g fill="none" strokeLinejoin="round">
      {[{ stroke: edge, strokeOpacity: 0.7, strokeWidth: line + 4 }, { stroke: shape.color, strokeWidth: line + 1.5 }].map((look) => (
        <g key={look.strokeWidth} {...look}>
          <path d={path} strokeWidth={hasRing ? look.strokeWidth - line - 0.5 : undefined} />
          {hasRing && <circle cx={middle.x} cy={middle.y} r={radius} />}
        </g>
      ))}
      {name && <Name {...name} size={12} />}
    </g>
  );
}

export const AnnotationOverlay = memo(function AnnotationOverlay({ shapes, width, height, display, taken, marksMatches = false, onlyLabel = null, pointed = null, marked = null }: AnnotationOverlayProps) {
  const maskId = useId();
  const isLow = height < LOW;
  const line = LINE[display.strokeWidth] * (isLow ? 0.7 : 1);
  const size = height >= 480 ? 12 : isLow ? 9 : 10;
  const { showLabels, showConfidence, highlightMode } = display;

  // Most of the time this is all of them, and then nothing is sorted or copied
  const { inFront, matches, plain, behind } = useMemo(() => {
    if (onlyLabel === null && !marksMatches) return { inFront: shapes, matches: NONE, plain: shapes, behind: NONE };
    const isInFront = (shape: DrawnShape) => (onlyLabel === null ? !!shape.isMatch : labelKey(shape) === onlyLabel);
    const inFront = shapes.filter(isInFront);
    const isMarked = (shape: DrawnShape) => marksMatches && !!shape.isMatch;
    return { inFront, matches: inFront.filter(isMarked), plain: inFront.filter((shape) => !isMarked(shape)), behind: shapes.filter((shape) => !isInFront(shape)) };
  }, [shapes, onlyLabel, marksMatches]);
  const names = useMemo(
    () => (showLabels || onlyLabel !== null ? placeNames(inFront, width, height, { size, withConfidence: showConfidence, taken }) : []),
    [showLabels, showConfidence, onlyLabel, inFront, width, height, size, taken]
  );
  const holes = useMemo(() => {
    if (!highlightMode) return '';
    const rings = ringsFor(matches, width, height).map((ring) => ringPath(ring, ringFor(height) / 2));
    return [...inFront.map((shape) => pathOf(shape, width, height)), ...rings].join('');
  }, [highlightMode, inFront, matches, width, height]);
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
      {behind.length > 0 && <g opacity={onlyLabel === null ? 0.35 : 0.22}><Shapes shapes={behind} width={width} height={height} line={line} display={display} /></g>}
      {plain.length > 0 && <Shapes shapes={plain} width={width} height={height} line={line} display={display} />}
      {matches.length > 0 && <Matches shapes={matches} width={width} height={height} line={line} display={display} />}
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
