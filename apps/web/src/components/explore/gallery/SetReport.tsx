/** What "Add to set" did, in the place of the button, until somebody has read it. */

import { useEffect, useRef } from 'react';
import { ExternalLink, Undo } from '@/components/ui/icons';
import { BarButton, FloatingBar } from './FloatingBar';
import type { AnnotateSetActions } from './useAnnotateSet';

const SHOWN_MS = 9000;

export function SetReport({ set: { report, dismissReport, undoAdd, open } }: { set: AnnotateSetActions }) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const hold = () => clearTimeout(timer.current);
  const go = () => {
    hold();
    timer.current = setTimeout(dismissReport, SHOWN_MS);
  };
  const goRef = useRef(go);
  useEffect(() => {
    goRef.current = go;
  });
  // A new report has its whole time
  useEffect(() => {
    goRef.current();
    return () => clearTimeout(timer.current);
  }, [report]);
  if (!report) return null;
  const { set, text, imageId, additionId } = report;
  return (
    <div onPointerEnter={hold} onPointerLeave={go} onFocus={hold} onBlur={go}>
      <FloatingBar label="Added to the set" onClose={dismissReport} closeLabel="Close" lead={<span role="status">{text}</span>}>
        <BarButton tone="work" onClick={() => open(set, imageId)} title={imageId ? 'In its own tab, at the first of these images' : 'In its own tab'}><ExternalLink />Open set</BarButton>
        {additionId !== null && <BarButton tone="tag" onClick={() => void undoAdd()} title="Take out what you just added"><Undo />Undo</BarButton>}
      </FloatingBar>
    </div>
  );
}
