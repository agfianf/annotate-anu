/** The charts that can stand beside the gallery, behind one button. */

import { memo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/button';
import { Plus } from '@/components/ui/icons';
import { useAnalyticsPanels } from '@/hooks/useAnalyticsPanels';
import { onMenuKeyDown, usePopover } from '@/hooks/usePopover';
import type { PanelType } from '@/types/analytics';
import { PANEL_REGISTRY } from './panelRegistry';

interface PanelLibraryProps {
  onSelectPanel?: (type: PanelType) => void;
}

export const PanelLibrary = memo(function PanelLibrary({ onSelectPanel }: PanelLibraryProps) {
  const { addPanel } = useAnalyticsPanels();
  const button = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);

  return (
    <>
      <Button ref={button} type="button" variant="outline" size="sm" aria-haspopup="menu" aria-expanded={anchor !== null} onClick={() => setAnchor(anchor ? null : button.current)}>
        <Plus />
        Add chart
      </Button>
      {anchor && (
        <Menu
          anchor={anchor}
          onClose={() => setAnchor(null)}
          onSelect={(type) => {
            addPanel(type);
            onSelectPanel?.(type);
          }}
        />
      )}
    </>
  );
});

const WIDTH = 320;

function Menu({ anchor, onClose, onSelect }: { anchor: HTMLElement; onClose: () => void; onSelect: (type: PanelType) => void }) {
  const element = usePopover(onClose, anchor);
  const [position] = useState(() => {
    const { bottom, left } = anchor.getBoundingClientRect();
    return { top: bottom + 4, left: Math.max(8, Math.min(left, innerWidth - WIDTH - 8)), width: WIDTH };
  });

  return createPortal(
    <div ref={element} role="menu" aria-label="Available analytics panels" onKeyDown={onMenuKeyDown} style={position} className="fixed z-50 rounded-xs border border-rule bg-white py-1 shadow-xl">
      {Object.values(PANEL_REGISTRY).map(({ type, name, description, icon: Icon }) => (
        <button
          key={type}
          type="button"
          role="menuitem"
          aria-label={`Add ${name} panel`}
          onClick={() => {
            onClose();
            onSelect(type);
          }}
          className="flex w-full items-start gap-3 px-3 py-2.5 text-left transition-colors hover:bg-band focus-visible:-outline-offset-2"
        >
          <Icon className="mt-0.5 size-4 shrink-0 text-gray-600" />
          <span className="min-w-0">
            <span className="block text-sm font-medium text-gray-900">{name}</span>
            <span className="block text-xs text-gray-600">{description}</span>
          </span>
        </button>
      ))}
    </div>,
    document.body
  );
}
