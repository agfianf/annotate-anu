import { useCallback, useEffect, useRef, useState } from 'react';
import { useTheme } from '@/hooks/useTheme';
import type { AnnotationAnalysisResponse } from '@/types/analytics';
import { cn } from '@/lib/utils';
import { plural } from '@/lib/plural';
import { CHART_TOOLTIP_CLASSNAME } from '../../shared/chartConfig';
import { Section } from '../../shared/PanelComponents';

/**
 * Color interpolation for heatmap cells
 * transparent -> blue -> cyan -> yellow -> red
 */
function getHeatmapColor(value: number, maxValue: number): string {
  if (maxValue === 0 || value === 0) return 'rgba(0, 0, 0, 0)';

  const ratio = Math.min(value / maxValue, 1);

  // Color stops: 0=blue, 0.25=cyan, 0.5=green, 0.75=yellow, 1=red
  if (ratio <= 0.25) {
    const t = ratio / 0.25;
    return `rgba(${Math.round(0 + t * 0)}, ${Math.round(100 + t * 155)}, ${Math.round(200 + t * 55)}, ${0.3 + ratio * 0.7})`;
  } else if (ratio <= 0.5) {
    const t = (ratio - 0.25) / 0.25;
    return `rgba(${Math.round(0 + t * 50)}, ${Math.round(255 - t * 55)}, ${Math.round(255 - t * 155)}, ${0.6 + ratio * 0.4})`;
  } else if (ratio <= 0.75) {
    const t = (ratio - 0.5) / 0.25;
    return `rgba(${Math.round(50 + t * 205)}, ${Math.round(200 - t * 50)}, ${Math.round(100 - t * 100)}, ${0.8 + ratio * 0.2})`;
  } else {
    const t = (ratio - 0.75) / 0.25;
    return `rgba(${Math.round(255)}, ${Math.round(150 - t * 100)}, ${Math.round(0)}, 1)`;
  }
}

/** Where the annotations sit on the images. */
export function SpatialHeatmap({ data }: { data: AnnotationAnalysisResponse }) {
  // Canvas refs for heatmap
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { theme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const [hoveredCount, setHoveredCount] = useState<number | null>(null);
  const [tooltipPos, setTooltipPos] = useState<{ x: number; y: number } | null>(null);

  // Render heatmap on canvas
  const renderHeatmap = useCallback(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container || !data?.grid_density) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Get container size
    const rect = container.getBoundingClientRect();
    const size = Math.min(rect.width, rect.height);

    // Set canvas size (with device pixel ratio for sharpness)
    const dpr = window.devicePixelRatio || 1;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    canvas.style.width = `${size}px`;
    canvas.style.height = `${size}px`;
    ctx.scale(dpr, dpr);

    // Clear canvas
    ctx.clearRect(0, 0, size, size);

    const gridSize = data.grid_size || 10;
    const cellSize = size / gridSize;
    const maxCount = data.max_cell_count || 1;

    // Draw grid cells
    for (let row = 0; row < gridSize; row++) {
      for (let col = 0; col < gridSize; col++) {
        const count = data.grid_density[row]?.[col] ?? 0;
        const color = getHeatmapColor(count, maxCount);

        ctx.fillStyle = color;
        ctx.fillRect(col * cellSize, row * cellSize, cellSize - 1, cellSize - 1);
      }
    }

    // Draw grid lines (subtle)
    ctx.strokeStyle = theme === 'dark' ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.1)';
    ctx.lineWidth = 0.5;
    for (let i = 0; i <= gridSize; i++) {
      ctx.beginPath();
      ctx.moveTo(i * cellSize, 0);
      ctx.lineTo(i * cellSize, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i * cellSize);
      ctx.lineTo(size, i * cellSize);
      ctx.stroke();
    }

    // Draw center of mass marker
    if (data.center_of_mass) {
      const cx = data.center_of_mass.x * size;
      const cy = data.center_of_mass.y * size;

      ctx.beginPath();
      ctx.arc(cx, cy, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#0e0e10';
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }, [data, theme]);

  // Handle mouse move for hover effect
  const handleMouseMove = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || !data?.grid_density) return;

    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const gridSize = data.grid_size || 10;
    const cellSize = rect.width / gridSize;

    const col = Math.floor(x / cellSize);
    const row = Math.floor(y / cellSize);

    if (row >= 0 && row < gridSize && col >= 0 && col < gridSize) {
      setHoveredCount(data.grid_density[row]?.[col] ?? 0);
      // On the side of the pointer that has room
      setTooltipPos({ x: x > rect.width / 2 ? x - 120 : x + 10, y: Math.max(0, y - 36) });
    }
  }, [data]);

  const handleMouseLeave = useCallback(() => {
    setHoveredCount(null);
    setTooltipPos(null);
  }, []);

  // Re-render when data changes or on resize
  useEffect(() => {
    renderHeatmap();

    const handleResize = () => renderHeatmap();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [renderHeatmap]);

  if (data.total_annotations === 0) return null;

  return (
    <Section title="Where the annotations are" info="All images laid on top of each other. The dot is the middle of all annotations.">
      <div ref={containerRef} className="relative aspect-square overflow-hidden bg-gray-50">
        <canvas ref={canvasRef} className="h-full w-full cursor-crosshair" onMouseMove={handleMouseMove} onMouseLeave={handleMouseLeave} />
        {hoveredCount !== null && tooltipPos && (
          <div className={cn(CHART_TOOLTIP_CLASSNAME, 'pointer-events-none absolute z-10 whitespace-nowrap')} style={{ left: tooltipPos.x, top: tooltipPos.y }}>
            {plural(hoveredCount, 'annotation')}
          </div>
        )}
      </div>
      <div className="mt-2 flex items-center gap-2 text-xs text-gray-600">
        <span>Few</span>
        {/* The scale of the colours above */}
        <div className="h-2 flex-1 bg-gradient-to-r from-blue-400 via-yellow-400 to-red-500" />
        <span>Many</span>
      </div>
    </Section>
  );
}
