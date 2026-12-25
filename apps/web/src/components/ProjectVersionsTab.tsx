/** Frozen versions of the images and labels, and the exports made from Explore. */

import { useNavigate, useRouter, useSearch } from '@tanstack/react-router'
import { useCallback } from 'react'
import type { ProjectDetail } from '@/lib/api-client'
import { doDetailsCover } from './tasks/details-cover'
import { CompareVersions } from './versions/CompareVersions'
import { CreateVersion } from './versions/CreateVersion'
import { VersionsList } from './versions/VersionsList'

type Search = { version?: string; from?: string; list?: 'exports' }
type State = { isVersionOnTop?: boolean }

export default function ProjectVersionsTab({ project }: { project: ProjectDetail }) {
  const navigate = useNavigate()
  const router = useRouter()
  const { version, from, list } = useSearch({ strict: false }) as Search
  const canManage = project.user_role === 'owner' || project.user_role === 'maintainer'

  /** Details that cover the page are a step in the history, so that going back closes them. Next to the list they are not. */
  const choose = useCallback(
    (versionId: string | undefined) => {
      const { location } = router.state
      if ((location.search as Search).version === versionId) return
      if (versionId === undefined && (location.state as State).isVersionOnTop) return router.history.back()
      const covers = versionId !== undefined && doDetailsCover()
      void navigate({
        to: '.',
        search: ((old: object) => ({ ...old, version: versionId })) as never,
        replace: !covers,
        state: covers ? ({ isVersionOnTop: true } as never) : true,
        resetScroll: false,
      })
    },
    [navigate, router]
  )

  const open = useCallback(
    (search: Search, replace = false) => void navigate({ to: '/dashboard/projects/$projectId', params: { projectId: String(project.id) }, search: { tab: 'versions', ...search }, replace }),
    [navigate, project.id]
  )

  if (version === 'new' && canManage) {
    return <CreateVersion project={project} onCancel={() => open({})} onCreated={(id) => open({ version: id }, true)} />
  }
  if (version && from) {
    return <CompareVersions projectId={project.id} afterId={version} from={from} onChoose={(beforeId, afterId) => open({ version: afterId, from: beforeId }, true)} />
  }
  return (
    <VersionsList
      project={project}
      canManage={canManage}
      chosenId={version === 'new' ? undefined : version}
      isExports={list === 'exports'}
      onChoose={choose}
      onNew={() => open({ version: 'new' })}
      onCompare={(id) => open({ version: id, from: 'previous' })}
    />
  )
}
