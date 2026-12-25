import { useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import { getApiErrorMessage } from '@/lib/api-error'
import { versionsApi, versionsKey, type DatasetVersion } from '@/lib/dataset-versions-client'

/** What can be done with a version. One thing at a time for each, which is in `busyId` meanwhile. */
export function useVersionActions(projectId: number) {
  const queryClient = useQueryClient()
  const [busyId, setBusyId] = useState<string | null>(null)

  const actions = useMemo(() => {
    /** Says whether it worked. */
    const act = async (version: DatasetVersion, work: () => Promise<string | void>, failed: string): Promise<boolean> => {
      setBusyId(version.id)
      try {
        const done = await work()
        if (done) toast.success(done)
        return true
      } catch (error) {
        toast.error(getApiErrorMessage(error, failed))
        return false
      } finally {
        await queryClient.invalidateQueries({ queryKey: versionsKey(projectId) })
        setBusyId(null)
      }
    }
    return {
      editNote: (version: DatasetVersion, note: string) => act(version, () => versionsApi.editNote(projectId, version.id, note).then(() => undefined), 'The note could not be saved'),
      checkFiles: (version: DatasetVersion) => act(version, () => versionsApi.checkFiles(projectId, version.id).then(() => `The files of version ${version.number} are being read`), 'The files could not be checked'),
      remove: (version: DatasetVersion) =>
        act(version, async () => {
          await versionsApi.remove(projectId, version.id)
          return version.state === 'freezing' ? 'Cancelled' : `Version ${version.number} deleted`
        }, version.state === 'freezing' ? 'It could not be cancelled' : 'The version could not be deleted'),
    }
  }, [projectId, queryClient])

  return { ...actions, busyId }
}

export type VersionActions = ReturnType<typeof useVersionActions>
