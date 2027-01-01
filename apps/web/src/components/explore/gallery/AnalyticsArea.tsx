/** The analytics panels at the right of the gallery, with a handle to change their width. */

import { useCallback, useEffect, useRef, useState } from 'react';
import { AnalyticsPanelContainer } from '@/components/analytics';
import { useAnalyticsPanelContext } from '@/contexts/AnalyticsPanelContext';
import type { ExploreFilters } from '@/lib/data-management-client';
import type { ImageFilterContract } from '@/lib/explore-filter-contract';
import { cn } from '@/lib/utils';

const MIN_PANEL_WIDTH = 280;
const MAX_PANEL_WIDTH = 600;
const DEFAULT_PANEL_WIDTH = 380;

interface AnalyticsAreaProps {
  projectId: string;
  filters: ImageFilterContract;
  onFilterUpdate: (filters: Partial<ExploreFilters>) => void;
}

export function AnalyticsArea({ projectId, filters, onFilterUpdate }: AnalyticsAreaProps) {
  const { state } = useAnalyticsPanelContext();

  // Panel container resize state

  const [panelWidth, setPanelWidth] = useState(() => {
    const saved = localStorage.getItem('explorePanelWidth');
    return saved ? parseInt(saved, 10) : DEFAULT_PANEL_WIDTH;
  });
  const [isPanelResizing, setIsPanelResizing] = useState(false);
  const panelContainerRef = useRef<HTMLDivElement>(null);

  // Save panel width to localStorage
  useEffect(() => {
    const timer = setTimeout(() => {
      localStorage.setItem('explorePanelWidth', panelWidth.toString());
    }, 300);
    return () => clearTimeout(timer);
  }, [panelWidth]);

  // Panel resize handlers
  const startPanelResizing = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setIsPanelResizing(true);
  }, []);

  const stopPanelResizing = useCallback(() => {
    setIsPanelResizing(false);
  }, []);

  const resizePanel = useCallback(
    (e: MouseEvent) => {
      if (isPanelResizing && panelContainerRef.current) {
        // Calculate width from right edge of viewport to mouse position
        const containerRight = panelContainerRef.current.getBoundingClientRect().right;
        const newWidth = containerRight - e.clientX;
        if (newWidth >= MIN_PANEL_WIDTH && newWidth <= MAX_PANEL_WIDTH) {
          setPanelWidth(newWidth);
        }
      }
    },
    [isPanelResizing]
  );

  useEffect(() => {
    if (isPanelResizing) {
      window.addEventListener('mousemove', resizePanel);
      window.addEventListener('mouseup', stopPanelResizing);
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      return () => {
        window.removeEventListener('mousemove', resizePanel);
        window.removeEventListener('mouseup', stopPanelResizing);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
      };
    }
  }, [isPanelResizing, resizePanel, stopPanelResizing]);

  if (!state.isVisible) return null;

  return (
    <div
      ref={panelContainerRef}
      className={cn('relative shrink-0 border-l border-rule', !isPanelResizing && 'transition-[width] duration-200 ease-out')}
      style={{ width: `${panelWidth}px` }}
    >
      {/* The line between the gallery and the panels, wide enough to take hold of */}
      <div
        className="group absolute inset-y-0 -left-px z-20 w-2 cursor-col-resize"
        onMouseDown={startPanelResizing}
        title="Drag to resize panels"
      >
        <div className={cn('h-full w-0.5 transition-colors', isPanelResizing ? 'bg-brand-500' : 'group-hover:bg-brand-500')} />
      </div>

      <AnalyticsPanelContainer
        projectId={projectId}
        filters={filters}
        onFilterUpdate={onFilterUpdate}
      />
    </div>
  );
}
