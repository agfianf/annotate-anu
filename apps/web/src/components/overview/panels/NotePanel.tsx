/** A note that only its writer sees. */

import { PanelError } from '@/components/home/parts';
import type { PanelProps } from '../panel';
import { useNote, type NoteState } from './useNote';

const WORDS: Record<Exclude<NoteState['is'], 'saved' | 'failed'>, string> = { same: 'It saves by itself', changed: 'Not saved yet', saving: 'Saving' };

export default function NotePanel({ project }: PanelProps) {
  const { query, text, state, type, save } = useNote(project.id);
  if (text === undefined) return query.isError ? <PanelError title="Could not load your note" query={query} /> : <div role="status" aria-label="Loading your note" className="p-4 sm:px-6 sm:py-5"><div className="skeleton h-[130px]" /></div>;
  return (
    <div className="flex flex-1 flex-col gap-2 p-4 sm:px-6 sm:py-5">
      <textarea aria-label="Your note" value={text} onChange={(event) => type(event.target.value)} placeholder="What you want to remember about this project" className="field min-h-[130px] flex-1 resize-y" />
      {state.is === 'failed' ? (
        <p role="alert" className="text-xs text-red-700">
          Not saved. {state.why}{' '}
          <button type="button" onClick={save} className="font-medium underline underline-offset-2">
            Try again
          </button>
        </p>
      ) : (
        <p role="status" className="text-xs text-gray-600">
          {state.is === 'saved' ? `Saved at ${state.at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}` : WORDS[state.is]}
        </p>
      )}
    </div>
  );
}
