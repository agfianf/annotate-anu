/** The first tab of a project: a greeting with the one thing to do, and a board of panels that everybody arranges for themselves. */

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import ConfirmationModal from '@/components/ConfirmationModal';
import { HeaderAction } from '@/components/project-config/ListParts';
import { Button } from '@/components/ui/button';
import { Choice } from '@/components/ui/Choice';
import { BookOpen, Edit2, Eye, Plus } from '@/components/ui/icons';
import { UnsavedChangesDialog } from '@/components/ui/UnsavedChangesDialog';
import { useLeaveGuard } from '@/hooks/useLeaveGuard';
import type { ProjectDetail } from '@/lib/api-client';
import { describeError } from '@/lib/api-error';
import { add, isSameBoard, keepHidden } from '@/lib/board';
import { boardKey, boardQuery, resetBoard, saveBoard, type Board as SavedBoard, type BoardPanel, type SaveFor } from '@/lib/overview-client';
import { OverviewContext, type OverviewActions } from './actions';
import { Board } from './Board';
import { Greeting } from './Greeting';
import { JobSheet } from './JobSheet';
import { BoardSkeleton } from './OverviewSkeleton';
import { isMaintainer, type PanelKind } from './panel';
import { PanelPicks } from './PanelPicks';
import { panelOf } from './panels';
import { ReadmeSheet } from './ReadmeSheet';
import { SideSheet } from './SideSheet';
import { isShown, SAVE_FOR, shownPanels } from './usual';
import { savedPanels } from './usual-boards';

/** What somebody is arranging. Nothing of it is stored before they say so. */
interface Draft {
  panels: BoardPanel[];
  /** What it was when they began. */
  start: BoardPanel[];
  /** How many times something was changed. */
  steps: number;
}

/** When the board cannot be read, people still see what they would without one of their own. */
const NOTHING_SAVED: SavedBoard = { panels: null, is_own: false };

const buttonText = 'max-[1359px]:sr-only';

export default function OverviewTab({ project }: { project: ProjectDetail }) {
  const client = useQueryClient();
  const role = project.user_role;
  const board = useQuery(boardQuery(project.id));
  const saved = board.data ?? (board.isError ? NOTHING_SAVED : undefined);
  const shown = useMemo(() => saved && shownPanels(saved, role), [saved, role]);

  const [draft, setDraft] = useState<Draft | null>(null);
  const [saveFor, setSaveFor] = useState<SaveFor>('me');
  const [isSaving, setIsSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [isPicking, setIsPicking] = useState(false);
  const [isAskingUsual, setIsAskingUsual] = useState(false);

  const [job, setJob] = useState<number | 'latest' | null>(null);
  const [isReadmeOpen, setIsReadmeOpen] = useState(false);
  const actions = useMemo<OverviewActions>(() => ({ peekJob: setJob, readReadme: () => setIsReadmeOpen(true) }), []);

  const hasChanged = !!draft && !isSameBoard(draft.panels, draft.start);
  const close = () => {
    setDraft(null);
    setFailure(null);
    setIsPicking(false);
  };
  const edit = () => {
    if (!shown) return;
    setSaveFor('me');
    setFailure(null);
    setDraft({ panels: shown, start: shown, steps: 0 });
    window.scrollTo({ top: 0 });
  };
  const arrange = (panels: BoardPanel[]) => setDraft((before) => before && { ...before, panels, steps: before.steps + 1 });

  /** An answer that was on its way would bring the old board back. */
  const keep = async (answer: SavedBoard) => {
    await client.cancelQueries({ queryKey: boardKey(project.id) });
    client.setQueryData(boardKey(project.id), answer);
  };
  /** Throws when it fails, and then the draft is still there. */
  const save = async () => {
    if (!draft || !saved) return;
    // Who changed nothing goes on following the start of their role
    if (!hasChanged && saveFor === 'me') return close();
    setIsSaving(true);
    setFailure(null);
    try {
      await keep(await saveBoard(project.id, keepHidden(savedPanels(saved, role), draft.panels, (id) => isShown(id, role)), saveFor));
      if (saveFor !== 'me') toast.success(SAVE_FOR.find(({ id }) => id === saveFor)!.done);
      close();
    } catch (error) {
      setFailure(`The board was not saved, but what you arranged is still here. ${describeError(error)}`);
      throw error;
    } finally {
      setIsSaving(false);
    }
  };
  const leaving = useLeaveGuard({ isDraft: true, pendingEdits: () => (hasChanged ? draft.steps : 0), saveNow: save, discardUnsaved: close });

  const backToUsual = async () => {
    setFailure(null);
    try {
      const answer = await resetBoard(project.id);
      await keep(answer);
      const panels = shownPanels(answer, role);
      setDraft({ panels, start: panels, steps: 0 });
    } catch (error) {
      setFailure(`Your board is still the old one. ${describeError(error)}`);
    }
  };
  const askForUsual = () => {
    // A board of one's own hides the start of the role, which only the server knows
    if (saved?.is_own) setIsAskingUsual(true);
    else if (shown && draft && !isSameBoard(draft.panels, shown)) arrange(shown);
  };
  const addPanel = ({ id, span }: PanelKind) => {
    if (!draft) return;
    arrange(add(draft.panels, { id, span }, (other) => panelOf(other)?.span ?? 12));
    requestAnimationFrame(() => document.getElementById(`panel-${id}`)?.closest('section')?.scrollIntoView({ block: 'nearest' }));
  };

  const usualButton = (
    <button type="button" onClick={askForUsual} className="text-xs font-medium text-brand-700 hover:underline">
      Back to the usual ones
    </button>
  );
  const picks = draft && <PanelPicks role={role} onBoard={draft.panels.map(({ id }) => id)} onAdd={addPanel} />;

  return (
    <OverviewContext value={actions}>
      <HeaderAction>
        {draft ? (
          <>
            <Button size="sm" variant="outline" onClick={close} disabled={isSaving}>
              Cancel
            </Button>
            <Button size="sm" onClick={() => void save().catch(() => {})} isLoading={isSaving}>
              Save
            </Button>
          </>
        ) : (
          <>
            <Button size="sm" variant="outline" title="Read the README" onClick={actions.readReadme}>
              <BookOpen />
              <span className={buttonText}>README</span>
            </Button>
            <Button size="sm" variant="outline" title="Look at the job somebody worked on last" onClick={() => setJob('latest')}>
              <Eye />
              <span className={buttonText}>Last job</span>
            </Button>
            {/* Without the board nobody knows what saving would write over */}
            <Button size="sm" variant="outline" title="Arrange your board" onClick={edit} disabled={!board.data}>
              <Edit2 />
              <span className={buttonText}>Edit</span>
            </Button>
          </>
        )}
      </HeaderAction>

      {draft ? (
        <section aria-label="Editing the board" className="border-b border-rule bg-brand-50 px-4 py-3 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
            <p className="min-w-0 flex-1 basis-72 text-sm text-gray-600">
              <strong className="font-semibold text-gray-900">This is your own board.</strong> Drag a panel, change its width, or take it off. {isMaintainer(role) ? 'Nobody else sees it unless you save it for them.' : 'Nobody else sees what you change.'}
            </p>
            {isMaintainer(role) && (
              <div className="flex items-center gap-2.5 text-sm text-gray-900">
                <span aria-hidden="true">Save for</span>
                <Choice label="Save for" value={saveFor} onChange={(value) => setSaveFor(value as SaveFor)} className="max-w-none">
                  {SAVE_FOR.map(({ id, label }) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </Choice>
              </div>
            )}
            <Button size="sm" variant="open" className="xl:hidden" onClick={() => setIsPicking(true)}>
              <Plus />
              Add a panel
            </Button>
          </div>
          {failure && (
            <p role="alert" className="mt-2 text-sm text-red-700">
              {failure}
            </p>
          )}
        </section>
      ) : (
        <Greeting project={project} />
      )}

      {board.isError && !board.data && (
        <p role="alert" className="flex flex-wrap items-center gap-x-3 border-b border-rule bg-white px-4 py-2 text-sm text-gray-700 sm:px-6">
          Your board could not be read, so these are the usual panels. {describeError(board.error)}
          <button type="button" onClick={() => void board.refetch()} className="font-medium text-brand-700 hover:underline">
            Try again
          </button>
        </p>
      )}

      {shown ? (
        <div className={draft ? 'xl:grid xl:grid-cols-[minmax(0,1fr)_340px]' : undefined}>
          <div inert={isSaving} className="min-w-0">
            <Board project={project} panels={draft?.panels ?? shown} isEditing={!!draft} onEdit={arrange} />
          </div>
          {draft && (
            <aside aria-label="Add a panel" className="overflow-y-auto border-l border-rule bg-white max-xl:hidden xl:sticky xl:top-[69px] xl:h-[calc(100dvh-69px)]">
              <div className="flex h-10 items-center justify-between gap-4 border-b border-rule bg-band px-4">
                <h2 className="type-column text-gray-600">Add a panel</h2>
                {usualButton}
              </div>
              {picks}
            </aside>
          )}
        </div>
      ) : (
        <BoardSkeleton />
      )}

      <SideSheet isOpen={isPicking && !!draft} onClose={() => setIsPicking(false)} isNarrow label="Add a panel" title="Add a panel" badge={<div className="flex flex-1 justify-end">{usualButton}</div>}>
        <div tabIndex={-1} data-autofocus className="outline-none">
          {picks}
        </div>
      </SideSheet>
      <ReadmeSheet project={project} isOpen={isReadmeOpen} onClose={() => setIsReadmeOpen(false)} />
      <JobSheet projectId={project.id} job={job} onJob={setJob} onClose={() => setJob(null)} />
      <ConfirmationModal
        isOpen={isAskingUsual}
        onClose={() => setIsAskingUsual(false)}
        onConfirm={backToUsual}
        title="Back to the usual panels?"
        message="The panels you chose and how you arranged them go away now. Your note and the boards of others stay."
        confirmText="Back to the usual ones"
        cancelText="Keep mine"
      />
      <UnsavedChangesDialog
        isOpen={leaving.isAsking}
        pendingCount={draft?.steps ?? 1}
        onSave={leaving.saveAndLeave}
        onDiscard={leaving.discardAndLeave}
        onCancel={leaving.stay}
      />
    </OverviewContext>
  );
}
