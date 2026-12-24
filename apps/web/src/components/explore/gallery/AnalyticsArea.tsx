/** The analytics panels at the right of the gallery, with a handle to change their width. */

import { useCallback, useEffect, useRef, useState } from 'react';
import { AnalyticsPanelContainer } from '@/components/analytics';
import { useAnalyticsPanelContext } from '@/contexts/AnalyticsPanelContext';
import type { ExploreFilters } from '@/lib/data-management-client';
import type { ImageFilterContract } from '@/lib/explore-filter-contract';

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
      className={`relative flex-shrink-0 ${isPanelResizing ? '' : 'transition-[width] duration-200 ease-out'}`}
      style={{ width: `${panelWidth}px` }}
    >
      {/* Enhanced Resize Handle with visible boundary */}
      <div
        className="absolute left-0 top-0 bottom-0 w-3 z-20 cursor-col-resize group flex items-center justify-center"
        onMouseDown={startPanelResizing}
        title="Drag to resize panels"
      >
        {/* Vertical divider line - always visible */}
        <div className="absolute inset-y-0 left-0 w-px bg-gradient-to-b from-transparent via-gray-300 to-transparent" />

        {/* Grip indicator - subtle when idle, prominent on hover */}
        <div className={`w-1 rounded-full transition-all duration-200 ${
          isPanelResizing
            ? 'h-32 bg-emerald-500 shadow-lg shadow-emerald-500/30'
            : 'h-24 bg-gray-200 group-hover:bg-emerald-400 group-hover:h-32 group-hover:shadow-lg group-hover:shadow-emerald-500/30'
        }`} />

        {/* Shadow edge for depth - always visible */}
        <div className="absolute inset-y-0 left-0 w-4 bg-gradient-to-r from-black/5 to-transparent pointer-events-none" />
      </div>

      <AnalyticsPanelContainer
        projectId={projectId}
        filters={filters}
        onFilterUpdate={onFilterUpdate}
      />
    </div>
  );
}
