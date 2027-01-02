/** What stands at the end of the strips of one's own panels. */

import { useOverview } from '../actions';
import type { PanelProps } from '../panel';

export function ReadmeEnd({ project }: PanelProps) {
  const { readReadme } = useOverview();
  if (!project.readme?.trim()) return null;
  return (
    <button type="button" onClick={readReadme} className="hover:underline">
      Read all
    </button>
  );
}

export const NoteEnd = () => <span className="text-xs font-normal text-gray-600">Only you see it</span>;
