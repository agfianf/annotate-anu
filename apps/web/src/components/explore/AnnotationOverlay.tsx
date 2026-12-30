/**
 * SVG annotation overlay for thumbnails
 * Renders bounding boxes and polygons with configurable display options
 * Supports highlight mode to dim image and spotlight annotations
 * Enhanced with source icons (manual vs AI) and confidence display
 */

import { memo, useId, useMemo } from 'react';
import type { BboxPreview, OpenSuggestions, PolygonPreview } from '../../lib/data-management-client';
import type { AnnotationDisplayState, DimLevel, StrokeOpacityLevel } from '../../hooks/useExploreVisibility';
import type { AnnotationVisibilityPredicate } from '../../hooks/useDrawnAnnotations';
import { getTextColorForBackground } from '../../lib/colors';
import { drawnSuggestions } from '../../lib/explore-suggestions';

// Stroke width mapping (relative to viewBox 0-1)
const STROKE_WIDTH_MAP: Record<AnnotationDisplayState['strokeWidth'], number> = {
  'thin': 0.004,
  'normal': 0.008,
  'medium': 0.012,
  'thick': 0.018,
  'extra-thick': 0.025,
};

// Fill opacity mapping
const FILL_OPACITY_MAP: Record<AnnotationDisplayState['fillOpacity'], number> = {
  'none': 0,
  'light': 0.1,
  'medium': 0.25,
  'strong': 0.4,
  'solid': 0.6,
};

// Stroke opacity mapping
const STROKE_OPACITY_MAP: Record<StrokeOpacityLevel, number> = {
  'none': 0,
  'light': 0.25,
  'medium': 0.5,
  'strong': 0.75,
  'solid': 1.0,
};

// Dim level mapping for highlight mode (image dimming opacity)
const DIM_LEVEL_MAP: Record<DimLevel, number> = {
  'subtle': 0.3,
  'medium': 0.5,
  'strong': 0.7,
};


interface AnnotationOverlayProps {
  /** Array of bounding boxes to render */
  bboxes?: BboxPreview[];
  /** Array of polygons to render */
  polygons?: PolygonPreview[];
  /** What models suggest, drawn dashed so that it does not pass for a label */
  suggestions?: OpenSuggestions | null;
  /** Display options for annotations */
  displayOptions?: AnnotationDisplayState;
  /** Whether to show only on hover */
  showOnHover?: boolean;
  /**
   * Optional display filter deciding whether an annotation is drawn. Omitted means every
   * annotation is drawn. It never affects which images match a query or any reported count.
   */
  shouldShowAnnotation?: AnnotationVisibilityPredicate;
}

/**
 * Convert polygon points to SVG path string
 */
function pointsToPath(points: [number, number][]): string {
  if (!points || points.length === 0) return '';
  const [first, ...rest] = points;
  return `M ${first[0]},${first[1]} ` +
         rest.map((p) => `L ${p[0]},${p[1]}`).join(' ') +
         ' Z';
}

/**
 * Calculate centroid of a polygon for label positioning
 */
function getCentroid(points: [number, number][]): [number, number] {
  if (!points || points.length === 0) return [0, 0];
  const n = points.length;
  const x = points.reduce((sum, p) => sum + p[0], 0) / n;
  const y = points.reduce((sum, p) => sum + p[1], 0) / n;
  return [x, y];
}

/**
 * Get label position for a bbox (top-left corner, inside bbox)
 */
function getBboxLabelPosition(bbox: BboxPreview): [number, number] {
  return [
    bbox.x_min,  // Left edge of bbox
    bbox.y_min,  // Top edge of bbox
  ];
}

const defaultDisplayOptions: AnnotationDisplayState = {
  strokeWidth: 'normal',
  strokeOpacity: 'solid',
  showLabels: false,
  showConfidence: false,
  showBboxes: true,
  showPolygons: true,
  fillOpacity: 'none',
  highlightMode: false,
  dimLevel: 'medium',
};

// Font styling for annotation labels - compact top-left positioning
const LABEL_FONT_FAMILY = "'Source Sans 3 Variable', 'Source Sans 3', sans-serif";
const LABEL_FONT_SIZE = 0.018;  // Slightly larger for readability
const LABEL_FONT_WEIGHT = '600';
const LABEL_PADDING_X = 0.006;  // Horizontal padding
const LABEL_PADDING_Y = 0.004;  // Vertical padding
const LABEL_CHAR_WIDTH = 0.008; // Approximate width per character

/** In shares of the image, like every length here */
const SUGGESTION_DASHES = '0.022 0.016';

/** A name at the top left of a shape */
function NameTag({ x, y, text, color }: { x: number; y: number; text: string; color: string }) {
  const height = LABEL_FONT_SIZE + LABEL_PADDING_Y * 2;
  return (
    <g>
      <rect x={x} y={y} width={text.length * LABEL_CHAR_WIDTH + LABEL_PADDING_X * 2} height={height} fill={color} fillOpacity={0.95} />
      <text
        x={x + LABEL_PADDING_X}
        y={y + height / 2}
        fill={getTextColorForBackground(color)}
        fontFamily={LABEL_FONT_FAMILY}
        fontSize={LABEL_FONT_SIZE}
        fontWeight={LABEL_FONT_WEIGHT}
        textAnchor="start"
        dominantBaseline="middle"
      >
        {text}
      </text>
    </g>
  );
}

interface PolygonGeometry {
  path: string;
  centroid: [number, number];
}

/** Combine bounding boxes by label color into single SVG paths when labels are hidden (10x-30x fewer DOM nodes). */
function groupBboxesByColor(bboxes: BboxPreview[]): [string, string][] {
  const byColor = new Map<string, string[]>();
  for (const bbox of bboxes) {
    const color = bbox.label_color;
    const part = `M${bbox.x_min} ${bbox.y_min}H${bbox.x_max}V${bbox.y_max}H${bbox.x_min}Z`;
    const list = byColor.get(color);
    if (list) list.push(part);
    else byColor.set(color, [part]);
  }
  return [...byColor.entries()].map(([color, parts]) => [color, parts.join(' ')]);
}

/** Combine polygons by label color into single SVG paths when labels are hidden. */
function groupPolygonsByColor(polygons: PolygonPreview[], geometries: PolygonGeometry[]): [string, string][] {
  const byColor = new Map<string, string[]>();
  for (let i = 0; i < polygons.length; i++) {
    const path = geometries[i]?.path;
    if (!path) continue;
    const color = polygons[i].label_color;
    const list = byColor.get(color);
    if (list) list.push(path);
    else byColor.set(color, [path]);
  }
  return [...byColor.entries()].map(([color, parts]) => [color, parts.join(' ')]);
}

export const AnnotationOverlay = memo(function AnnotationOverlay({
  bboxes,
  polygons,
  suggestions,
  displayOptions = defaultDisplayOptions,
  showOnHover = true,
  shouldShowAnnotation,
}: AnnotationOverlayProps) {
  // Generate unique ID for mask to avoid conflicts with multiple overlays
  const maskId = useId();

  // Filter annotations if filter function provided (memoized: this component is
  // mounted once per visible thumbnail and re-renders on every scroll tick)
  const filteredBboxes = useMemo(
    () =>
      shouldShowAnnotation
        ? bboxes?.filter((bbox) => shouldShowAnnotation(bbox.label_id, bbox.confidence))
        : bboxes,
    [bboxes, shouldShowAnnotation]
  );
  const filteredPolygons = useMemo(
    () =>
      shouldShowAnnotation
        ? polygons?.filter((poly) => shouldShowAnnotation(poly.label_id, poly.confidence))
        : polygons,
    [polygons, shouldShowAnnotation]
  );

  // SVG path strings and centroids are pure functions of the polygon points;
  // compute them once per polygon list instead of per render (and twice per
  // render in highlight mode, where the mask duplicates each path).
  const polygonGeometry = useMemo<PolygonGeometry[] | undefined>(
    () =>
      filteredPolygons?.map((poly) => ({
        path: pointsToPath(poly.points),
        centroid: getCentroid(poly.points),
      })),
    [filteredPolygons]
  );

  const showBboxes = displayOptions.showBboxes && filteredBboxes && filteredBboxes.length > 0;
  const showPolygons = displayOptions.showPolygons && filteredPolygons && filteredPolygons.length > 0;
  const highlightMode = displayOptions.highlightMode ?? false;
  const showLabels = displayOptions.showLabels;
  const { showBboxes: boxes, showPolygons: outlines } = displayOptions;
  const suggested = useMemo(
    () => drawnSuggestions(suggestions, { boxes, outlines, isShown: shouldShowAnnotation }),
    [suggestions, boxes, outlines, shouldShowAnnotation]
  );

  // Batch shapes by color into one <path> per color whenever labels are not drawn, slashing SVG
  // DOM nodes per tile during scroll.
  const batchedBboxes = useMemo(
    () => (showBboxes && !showLabels && filteredBboxes ? groupBboxesByColor(filteredBboxes) : null),
    [showBboxes, showLabels, filteredBboxes]
  );
  const batchedPolygons = useMemo(
    () =>
      showPolygons && !showLabels && filteredPolygons && polygonGeometry
        ? groupPolygonsByColor(filteredPolygons, polygonGeometry)
        : null,
    [showPolygons, showLabels, filteredPolygons, polygonGeometry]
  );
  const maskPath = useMemo(() => {
    if (!highlightMode) return '';
    const parts: string[] = [];
    if (showBboxes && filteredBboxes) {
      for (const bbox of filteredBboxes) {
        parts.push(`M${bbox.x_min} ${bbox.y_min}H${bbox.x_max}V${bbox.y_max}H${bbox.x_min}Z`);
      }
    }
    if (showPolygons && polygonGeometry) {
      for (const geom of polygonGeometry) {
        if (geom.path) parts.push(geom.path);
      }
    }
    if (suggested?.outline) parts.push(suggested.outline);
    return parts.join(' ');
  }, [highlightMode, showBboxes, filteredBboxes, showPolygons, polygonGeometry, suggested]);

  // Return null only if no annotations AND highlight mode is off
  // (highlight mode should dim all images even without annotations)
  if (!showBboxes && !showPolygons && !suggested && !highlightMode) return null;

  const strokeWidth = STROKE_WIDTH_MAP[displayOptions.strokeWidth];
  const strokeOpacity = STROKE_OPACITY_MAP[displayOptions.strokeOpacity ?? 'solid'];
  const fillOpacity = FILL_OPACITY_MAP[displayOptions.fillOpacity];
  const dimLevel = DIM_LEVEL_MAP[displayOptions.dimLevel ?? 'medium'];

  return (
    <svg
      className={`absolute inset-0 pointer-events-none transition-opacity duration-200 ${
        showOnHover ? 'opacity-0 group-hover:opacity-100' : 'opacity-100'
      }`}
      viewBox="0 0 1 1"
      preserveAspectRatio="none"
      style={{ width: '100%', height: '100%' }}
    >
      {/* Highlight mode: dim overlay with annotation cutouts */}
      {highlightMode && (
        <>
          <defs>
            <mask id={maskId}>
              {/* White background = fully visible (dimmed area) */}
              <rect x="0" y="0" width="1" height="1" fill="white" />
              {maskPath && <path d={maskPath} fill="black" />}
            </mask>
          </defs>

          {/* Dark overlay with mask (annotation areas are cut out) */}
          <rect
            x="0"
            y="0"
            width="1"
            height="1"
            fill="black"
            fillOpacity={dimLevel}
            mask={`url(#${maskId})`}
          />
        </>
      )}

      {/* Render bboxes (detections): batched by color when labels are hidden */}
      {batchedBboxes
        ? batchedBboxes.map(([color, d]) => (
            <path
              key={`bbox-group-${color}`}
              d={d}
              fill={color}
              fillOpacity={fillOpacity}
              stroke={color}
              strokeWidth={strokeWidth}
              strokeOpacity={strokeOpacity}
            />
          ))
        : showBboxes &&
          filteredBboxes?.map((bbox, idx) => {
            const labelPos = getBboxLabelPosition(bbox);
            const confidenceText =
              bbox.source !== 'manual' && bbox.confidence != null
                ? ` ${Math.round(bbox.confidence * 100)}`
                : '';
            const labelText = `${bbox.label_name}${confidenceText}`;

            const shape = (
              <rect
                key={`bbox-${idx}`}
                x={bbox.x_min}
                y={bbox.y_min}
                width={bbox.x_max - bbox.x_min}
                height={bbox.y_max - bbox.y_min}
                fill={bbox.label_color}
                fillOpacity={fillOpacity}
                stroke={bbox.label_color}
                strokeWidth={strokeWidth}
                strokeOpacity={strokeOpacity}
              />
            );
            if (!bbox.label_name) return shape;

            return (
              <g key={`bbox-${idx}`}>
                {shape}
                <NameTag x={labelPos[0]} y={labelPos[1]} text={labelText} color={bbox.label_color} />
              </g>
            );
          })}

      {/* Render polygons (segmentations): batched by color when labels are hidden */}
      {batchedPolygons
        ? batchedPolygons.map(([color, d]) => (
            <path
              key={`poly-group-${color}`}
              d={d}
              fill={color}
              fillOpacity={fillOpacity}
              stroke={color}
              strokeWidth={strokeWidth}
              strokeOpacity={strokeOpacity}
              strokeLinejoin="round"
            />
          ))
        : showPolygons &&
          filteredPolygons?.map((poly, idx) => {
            const geom = polygonGeometry?.[idx];
            if (!geom || !geom.path) return null;
            const { path: pathD, centroid } = geom;

            const confidenceText =
              poly.source !== 'manual' && poly.confidence != null
                ? ` ${Math.round(poly.confidence * 100)}`
                : '';
            const labelText = `${poly.label_name}${confidenceText}`;
            const textColor = getTextColorForBackground(poly.label_color);

            const shape = (
              <path
                key={`poly-${idx}`}
                d={pathD}
                fill={poly.label_color}
                fillOpacity={fillOpacity}
                stroke={poly.label_color}
                strokeWidth={strokeWidth}
                strokeOpacity={strokeOpacity}
                strokeLinejoin="round"
              />
            );
            if (!poly.label_name) return shape;

            return (
              <g key={`poly-${idx}`}>
                {shape}
                {(() => {
                  const textWidth = labelText.length * LABEL_CHAR_WIDTH + LABEL_PADDING_X * 2;
                  const textHeight = LABEL_FONT_SIZE + LABEL_PADDING_Y * 2;
                  return (
                    <g>
                      <rect
                        x={centroid[0] - textWidth / 2}
                        y={centroid[1] - textHeight / 2}
                        width={textWidth}
                        height={textHeight}
                        fill={poly.label_color}
                        fillOpacity={0.95}
                      />
                      <text
                        x={centroid[0]}
                        y={centroid[1]}
                        fill={textColor}
                        fontFamily={LABEL_FONT_FAMILY}
                        fontSize={LABEL_FONT_SIZE}
                        fontWeight={LABEL_FONT_WEIGHT}
                        textAnchor="middle"
                        dominantBaseline="middle"
                      >
                        {labelText}
                      </text>
                    </g>
                  );
                })()}
              </g>
            );
          })}

      {/* Suggestions: the colour of the label in dashes on a white line, so that they show on any image */}
      {suggested && (
        <g fill="none" strokeWidth={strokeWidth} strokeLinejoin="round">
          <path d={suggested.outline} stroke="white" strokeOpacity={0.8 * strokeOpacity} />
          {suggested.byColor.map(([color, path]) => (
            <path key={color} d={path} stroke={color} strokeOpacity={strokeOpacity} strokeDasharray={SUGGESTION_DASHES} />
          ))}
        </g>
      )}
      {suggested && showLabels && suggested.tags.map(({ x, y, name, confidence, color }, index) => (
        <NameTag key={index} x={x} y={y} text={confidence == null ? name : `${name} ${Math.round(confidence * 100)}`} color={color} />
      ))}
    </svg>
  );
});
