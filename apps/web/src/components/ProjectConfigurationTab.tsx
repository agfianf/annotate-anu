/** What a project is made of: its labels, its members, the models people use in it, and its settings. One part at a time, with the chosen row in a panel beside it. */

import { useBlocker, useLocation, useNavigate, useRouter, useSearch } from '@tanstack/react-router';
import { useCallback, useRef, useState } from 'react';
import type { ProjectDetail } from '@/lib/api-client';
import { partOf } from './project-config/config-logic';
import { ConfigNav } from './project-config/ConfigNav';
import { LabelsPart } from './project-config/LabelsPart';
import { MembersPart } from './project-config/MembersPart';
import { ModelsPart } from './project-config/ModelsPart';
import { SettingsPart } from './project-config/SettingsPart';
import type { Draft } from './project-config/types';
import { doDetailsCover } from './tasks/details-cover';
import { UnsavedChangesDialog } from './ui/UnsavedChangesDialog';

interface ProjectConfigurationTabProps {
  project: ProjectDetail;
  onUpdate?: () => void;
}

type Search = { tab?: string; part?: string; item?: string };

export default function ProjectConfigurationTab({ project, onUpdate }: ProjectConfigurationTabProps) {
  const navigate = useNavigate();
  const router = useRouter();
  const search = useSearch({ strict: false }) as Search;
  const hash = useLocation({ select: (location) => location.hash });
  const part = partOf(search.part, hash);

  /** What the open form would lose. It follows every key, so it is no state of this component. */
  const draft = useRef<Draft | null>(null);
  const [lostChanges, setLostChanges] = useState(1);
  const keepDraft = useCallback((next: Draft | null) => {
    draft.current = next;
  }, []);

  // Another row, part, section or page: all of them are addresses, so this is the only place that has to ask.
  const blocker = useBlocker({
    shouldBlockFn: async ({ current, next }) => {
      const place = ({ pathname, search: { tab, part: at, item } }: { pathname: string; search: Search }) => [pathname, tab, at, item].join();
      if (!draft.current || place(current as never) === place(next as never)) return false;
      // What is being saved is only asked about when that fails, or when something was typed since.
      if (await draft.current.running) await new Promise((resolve) => setTimeout(resolve, 50));
      if (!draft.current) return false;
      setLostChanges(draft.current.count);
      return true;
    },
    enableBeforeUnload: () => draft.current !== null,
    withResolver: true,
  });

  /** A panel that covers the page is a step in the history, so that going back closes it. Next to the list it is not. */
  const choose = useCallback(
    (item: string | undefined, isDone = false) => {
      const { location } = router.state;
      if ((location.search as Search).item === item) return;
      if (item === undefined && (location.state as { isItemOnTop?: boolean }).isItemOnTop) return router.history.back({ ignoreBlocker: isDone });
      const covers = item !== undefined && doDetailsCover();
      void navigate({
        to: '.',
        search: ((old: object) => ({ ...old, part, item })) as never,
        replace: !covers,
        state: covers ? ({ isItemOnTop: true } as never) : true,
        resetScroll: false,
        ignoreBlocker: isDone,
      });
    },
    [navigate, router, part]
  );

  const props = { project, item: search.item, onChoose: choose, onDraft: keepDraft, onChanged: () => onUpdate?.() };
  return (
    <div className="flex flex-col bg-white max-lg:min-h-[calc(100dvh-105px)] lg:h-[calc(100dvh-69px)] lg:flex-row">
      <ConfigNav project={project} part={part} />
      {part === 'labels' ? <LabelsPart {...props} /> : part === 'members' ? <MembersPart {...props} /> : part === 'models' ? <ModelsPart {...props} /> : <SettingsPart {...props} />}
      <UnsavedChangesDialog
        isOpen={blocker.status === 'blocked'}
        pendingCount={lostChanges}
        onSave={async () => {
          if ((await draft.current?.save()) ?? true) blocker.proceed?.();
          // What was wrong stands in the form.
          else blocker.reset?.();
        }}
        onDiscard={() => blocker.proceed?.()}
        onCancel={() => blocker.reset?.()}
      />
    </div>
  );
}
