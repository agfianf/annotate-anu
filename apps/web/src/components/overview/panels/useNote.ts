/** A note that saves by itself a moment after the last key. */

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { describeError } from '@/lib/api-error';
import { inTurn } from '@/lib/in-turn';
import { noteKey, noteQuery, saveNote } from '@/lib/overview-client';

const REST_MS = 800;

/** What could not be saved before the panel went away, by user and project. It is there again when the panel comes back. */
const unsaved = new Map<string, string>();

export type NoteState = { is: 'same' } | { is: 'changed' } | { is: 'saving' } | { is: 'saved'; at: Date } | { is: 'failed'; why: string };

export function useNote(projectId: number) {
  const client = useQueryClient();
  const { user } = useAuth();
  const key = `${user?.id}:${projectId}`;
  const query = useQuery(noteQuery(projectId));
  /** What was typed here. Null as long as the note is the one of the server. */
  const [typed, setTyped] = useState<string | null>(() => unsaved.get(key) ?? null);
  const [state, setState] = useState<NoteState>(() => (unsaved.has(key) ? { is: 'failed', why: 'It could not be saved before.' } : { is: 'same' }));
  /** What still has to be saved. */
  const waiting = useRef<string | null>(unsaved.get(key) ?? null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [oneByOne] = useState(inTurn);

  const save = useCallback(() => {
    clearTimeout(timer.current);
    void oneByOne(async () => {
      const text = waiting.current;
      // The save before this one had it already
      if (text === null) return;
      setState({ is: 'saving' });
      try {
        // An older answer must not come after it
        await client.cancelQueries({ queryKey: noteKey(projectId) });
        await saveNote(projectId, text);
        client.setQueryData(noteKey(projectId), { body: text });
        unsaved.delete(key);
        // Something was typed in the meantime, and its own save follows
        if (waiting.current !== text) return setState({ is: 'changed' });
        waiting.current = null;
        setState({ is: 'saved', at: new Date() });
      } catch (error) {
        unsaved.set(key, waiting.current ?? text);
        setState({ is: 'failed', why: describeError(error) });
      }
    });
  }, [client, key, oneByOne, projectId]);

  const type = (text: string) => {
    setTyped(text);
    waiting.current = text;
    setState({ is: 'changed' });
    clearTimeout(timer.current);
    timer.current = setTimeout(save, REST_MS);
  };

  // Somebody who leaves the page or the browser tab right after typing keeps it too
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden' && waiting.current !== null) save();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      if (waiting.current !== null) save();
    };
  }, [save]);

  return { query, text: typed ?? query.data?.body, state, type, save };
}
