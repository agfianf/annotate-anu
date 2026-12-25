/** Models that label many images on the server: the runs with what came of them, and the form that starts one. */

import { useNavigate, useRouter, useSearch } from '@tanstack/react-router'
import { useCallback } from 'react'
import type { ProjectDetail } from '@/lib/api-client'
import type { NewRunStart } from '@/lib/auto-label'
import { NewRun } from './auto-label/NewRun'
import { RunsList } from './auto-label/RunsList'
import { doDetailsCover } from './tasks/details-cover'

type Search = { run?: string }
type State = { isRunOnTop?: boolean; newRun?: NewRunStart }

export default function ProjectAutoLabelTab({ project }: { project: ProjectDetail }) {
  const navigate = useNavigate()
  const router = useRouter()
  const { run } = useSearch({ strict: false }) as Search
  const canManage = project.user_role === 'owner' || project.user_role === 'maintainer'

  /** Details that cover the page are a step in the history, so that going back closes them. Next to the list they are not. */
  const choose = useCallback(
    (runId: string | undefined) => {
      const { location } = router.state
      if ((location.search as Search).run === runId) return
      if (runId === undefined && (location.state as State).isRunOnTop) return router.history.back()
      const covers = runId !== undefined && doDetailsCover()
      void navigate({
        to: '.',
        search: ((old: object) => ({ ...old, run: runId })) as never,
        replace: !covers,
        state: covers ? ({ isRunOnTop: true } as never) : true,
        resetScroll: false,
      })
    },
    [navigate, router]
  )

  const open = useCallback(
    (runId: string | undefined, { newRun, replace }: { newRun?: NewRunStart; replace?: boolean } = {}) =>
      void navigate({ to: '/dashboard/projects/$projectId', params: { projectId: String(project.id) }, search: { tab: 'auto-label', run: runId }, replace, state: { newRun } as never }),
    [navigate, project.id]
  )

  if (run === 'new' && canManage) {
    const { newRun } = router.state.location.state as State
    return <NewRun project={project} start={newRun} onCancel={() => open(undefined)} onStarted={(runId) => open(runId, { replace: true })} />
  }
  return <RunsList project={project} canManage={canManage} chosenId={run} onChoose={choose} onNew={(newRun) => open('new', { newRun })} />
}
