/** Every panel somebody can put on the board, by what it is about. */

import { useState } from 'react';
import { Plus } from '@/components/ui/icons';
import { SearchField } from '@/components/ui/SearchField';
import type { ProjectDetail } from '@/lib/api-client';
import type { PanelGroup, PanelKind } from './panel';
import { PANELS } from './panels';
import { isShown } from './usual';

const GROUPS: PanelGroup[] = ['Your own', 'Work', 'Objects', 'Images', 'People'];

interface PanelPicksProps {
  role: ProjectDetail['user_role'];
  /** Ids of the panels on the board. */
  onBoard: readonly string[];
  onAdd: (kind: PanelKind) => void;
}

export function PanelPicks({ role, onBoard, onAdd }: PanelPicksProps) {
  const [text, setText] = useState('');
  const found = PANELS.filter(({ id, title }) => isShown(id, role) && title.toLowerCase().includes(text.trim().toLowerCase()));
  return (
    <>
      <div className="border-b border-rule px-4 py-3">
        <SearchField label="Find a panel" value={text} onChange={setText} className="block w-full" />
      </div>
      {GROUPS.map((group) => {
        const kinds = found.filter((kind) => kind.group === group);
        return (
          kinds.length > 0 && (
            <section key={group} aria-label={group}>
              <h3 className="flex h-[30px] items-center border-b border-rule bg-band px-4 text-xs font-medium text-gray-900">{group}</h3>
              <ul>
                {kinds.map((kind) => {
                  const isOn = onBoard.includes(kind.id);
                  return (
                    <li key={kind.id} className="border-b border-rule">
                      {/* One button in both states, so that the focus stays in the list */}
                      <button
                        type="button"
                        aria-disabled={isOn}
                        aria-label={isOn ? `${kind.title} is on your board` : `Add ${kind.title}`}
                        onClick={() => !isOn && onAdd(kind)}
                        className="group flex w-full items-center gap-3 px-4 py-2 text-left text-sm font-medium text-gray-900 transition-colors hover:bg-band focus-visible:-outline-offset-2 aria-disabled:cursor-default"
                      >
                        <span aria-hidden="true" className="flex h-[38px] w-[62px] shrink-0 items-end gap-0.5 border border-rule bg-band p-[5px]">
                          {kind.sketch.map((height, index) => (
                            <i key={index} className="flex-1 bg-brand-500" style={{ height: `${height * 11}%` }} />
                          ))}
                        </span>
                        <span className="min-w-0 flex-1">{kind.title}</span>
                        {isOn ? <span className="text-xs font-normal text-gray-600">On it</span> : <Plus className="size-4 shrink-0 text-gray-600 group-hover:text-gray-900" />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )
        );
      })}
      {found.length === 0 && <p className="p-4 text-sm text-gray-600">No panel has this name.</p>}
    </>
  );
}
