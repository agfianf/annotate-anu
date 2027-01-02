/** In the list of sets, as long as some of versions 0.9.0 and 0.10.0 are only in this browser. */

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { plural } from '@/lib/format';
import type { useBrowserSets } from './useBrowserSets';

export function BrowserSets({ old: { sets, isMoving, move, forget } }: { old: ReturnType<typeof useBrowserSets> }) {
  const [isAsking, setIsAsking] = useState(false);
  if (sets.length === 0) return null;
  return (
    <div role="group" aria-label="Sets only in this browser" className="border-b border-rule bg-brand-50 px-4 py-3">
      <p className="text-sm text-gray-900">{isAsking ? `Delete ${sets.length === 1 ? 'this list' : `these ${sets.length} lists`}? The images and their annotations stay.` : `${plural(sets.length, 'set')} from before ${sets.length === 1 ? 'is' : 'are'} only in this browser. Move ${sets.length === 1 ? 'it' : 'them'} to the project, where everybody sees ${sets.length === 1 ? 'it' : 'them'}?`}</p>
      <div className="mt-2 flex gap-2">
        {isAsking ? (
          <>
            <Button size="sm" variant="outline" onClick={() => setIsAsking(false)}>Keep</Button>
            <Button size="sm" variant="outline" onClick={forget}>Delete</Button>
          </>
        ) : (
          <>
            <Button size="sm" isLoading={isMoving} onClick={() => void move()}>Move to the project</Button>
            <Button size="sm" variant="outline" disabled={isMoving} onClick={() => setIsAsking(true)}>Delete</Button>
          </>
        )}
      </div>
    </div>
  );
}
