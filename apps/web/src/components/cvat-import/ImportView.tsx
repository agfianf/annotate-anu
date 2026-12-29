import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { RunStatusBadge } from '@/components/auto-label/RunStatusBadge'
import ConfirmationModal from '@/components/ConfirmationModal'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/Modal'
import { ErrorState } from '@/components/ui/PageState'
import { getApiErrorMessage } from '@/lib/api-error'
import { isOver, notesOf } from '@/lib/cvat-import'
import { cvatImportApi, cvatImportQuery, cvatImportsKey, type CvatImportDetails, type CvatSignIn } from '@/lib/cvat-import-client'
import { formatRelativeTime } from '@/lib/format'
import { plural } from '@/lib/plural'
import { ImportRow } from './ImportRow'
import { SignInForm } from './SignInForm'

interface ImportViewProps {
  id: string
  /** Undefined after the page was loaded again: then the password is asked for once more. */
  signIn: CvatSignIn | undefined
  onSignIn: (signIn: CvatSignIn) => void
  onStarted: (started: CvatImportDetails) => void
}

/** What the page says above the list. */
function headline(run: CvatImportDetails): string {
  const { is_check: isCheck, status, states } = run
  if (status === 'waiting') return 'Waits for an earlier import'
  if (status === 'running') return isCheck ? 'Looking at the projects. Nothing is stored' : 'Bringing the projects over'
  if (status === 'failed') return run.error ?? 'It failed'
  if (status === 'stopped') return isCheck ? 'The check was stopped' : 'The import was stopped'
  if (isCheck) return states.checked ? `${plural(states.checked, 'project')} can come over` : 'Nothing to bring over'
  if (states.failed) return `${plural(states.failed, 'project')} did not come over`
  return 'Everything came over'
}

/** A check or an import, while it works and afterwards. */
export function ImportView({ id, signIn, onSignIn, onStarted }: ImportViewProps) {
  const queryClient = useQueryClient()
  const { data: run, error, isFetching, refetch } = useQuery(cvatImportQuery(id))
  const [isStopping, setIsStopping] = useState(false)
  const [isStarting, setIsStarting] = useState(false)
  const [isAsking, setIsAsking] = useState(false)
  /** Undefined until somebody clicks: then what the import was started with counts. */
  const [choice, setChoice] = useState<boolean>()
  const imported = run?.states.imported ?? 0

  // The list of projects has more than it had
  useEffect(() => {
    if (imported > 0) void queryClient.invalidateQueries({ queryKey: ['projects'] })
  }, [imported, queryClient])

  if (!run) {
    return (
      <div className="surface">
        {error ? (
          <ErrorState title="Could not load the import" error={error} onRetry={() => void refetch()} isRetrying={isFetching} />
        ) : (
          <div role="status" aria-label="Loading the import" className="space-y-3 p-5">
            <div className="skeleton h-5 w-48" />
            <div className="skeleton h-4 w-72" />
          </div>
        )}
      </div>
    )
  }

  const { is_check: isCheck, projects } = run
  const over = isOver(run)
  // A check goes on with what can come over, an import with what did not
  const isImportNext = !isCheck || run.status === 'done'
  const next = over ? projects.filter(({ state }) => (!isCheck ? state === 'failed' || state === 'stopped' : isImportNext ? state === 'checked' : state !== 'here')) : []
  const allowsMissing = choice ?? run.allow_missing_files
  // Projects that were stopped have no report yet
  const isMissing = run.allow_missing_files || next.some(({ report }) => !!report?.missing.count)
  const warnings = projects.filter((project) => notesOf(project, isCheck).some(({ isWarning }) => isWarning)).length
  const finished = projects.filter(({ state }) => state !== 'waiting' && state !== 'working').length

  const start = async (account: CvatSignIn) => {
    const started = await cvatImportApi.start({ ...account, projects: next.map(({ cvat_id, name }) => ({ id: cvat_id, name })), is_check: !isImportNext, allow_missing_files: allowsMissing })
    onSignIn(account)
    setIsAsking(false)
    onStarted(started)
  }

  const goOn = async () => {
    if (!signIn || signIn.address !== run.address) {
      setIsAsking(true)
      return
    }
    setIsStarting(true)
    try {
      await start(signIn)
    } catch (reason) {
      toast.error(getApiErrorMessage(reason, 'The import could not be started'))
    } finally {
      setIsStarting(false)
    }
  }

  const stop = async () => {
    try {
      queryClient.setQueryData(cvatImportQuery(id).queryKey, await cvatImportApi.stop(id))
      void queryClient.invalidateQueries({ queryKey: cvatImportsKey })
    } catch (reason) {
      toast.error(getApiErrorMessage(reason, 'It could not be stopped'))
    }
  }

  const action = !isImportNext ? 'Check again' : isCheck ? `Import ${plural(next.length, 'project')}` : `Try ${plural(next.length, 'project')} again`

  return (
    <>
      <div className="surface overflow-hidden">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-gray-200 px-4 py-3">
          <div className="min-w-0 flex-1 basis-64">
            <p className="flex flex-wrap items-center gap-2">
              <span role="status" className="text-sm font-semibold text-gray-900">
                {headline(run)}
              </span>
              <RunStatusBadge status={run.status} />
            </p>
            <p className="mt-0.5 truncate text-xs leading-4 text-gray-600">
              {run.address} as {run.username} · {over ? '' : `${finished} of ${projects.length} · `}
              {run.started_by && `started by ${run.started_by} `}
              {formatRelativeTime(run.created_at)}
              {warnings > 0 && ` · ${plural(warnings, 'project')} with something to know`}
            </p>
            {run.status === 'stopped' && !isCheck && next.length > 0 && <p className="mt-0.5 text-xs leading-4 text-gray-600">What came over stays, and pictures that are here are not downloaded again.</p>}
          </div>
          {!over && (
            <Button variant="outline" size="sm" onClick={() => setIsStopping(true)}>
              Stop
            </Button>
          )}
          {next.length > 0 && (
            <Button size="sm" isLoading={isStarting} onClick={() => void goOn()}>
              {action}
            </Button>
          )}
        </div>
        {next.length > 0 && isImportNext && isMissing && (
          <label className="flex cursor-pointer items-start gap-3 border-b border-gray-200 bg-amber-50 px-4 py-3 text-sm text-gray-800">
            <input type="checkbox" checked={allowsMissing} onChange={({ target }) => setChoice(target.checked)} className="mt-0.5 size-4 shrink-0 accent-brand-600" />
            <span>
              Import projects even when CVAT has lost some of their pictures
              <span className="block text-xs leading-5 text-gray-600">Without this, such a project does not come over at all. With it, its labels do, and the lost pictures stay empty.</span>
            </span>
          </label>
        )}
        <ul className="divide-y divide-gray-200">
          {projects.map((project) => (
            <ImportRow key={project.cvat_id} project={project} isCheck={isCheck} />
          ))}
        </ul>
      </div>

      <Modal isOpen={isAsking} onClose={() => setIsAsking(false)} title="Sign in to CVAT again" maxWidth="lg">
        <p className="mb-4 text-sm text-gray-600">The password is forgotten when a check or an import ends.</p>
        <SignInForm start={{ address: run.address, username: run.username }} submitText={action} onSubmit={start} />
      </Modal>
      <ConfirmationModal
        isOpen={isStopping}
        onClose={() => setIsStopping(false)}
        onConfirm={stop}
        title={isCheck ? 'Stop the check?' : 'Stop the import?'}
        message={isCheck ? 'Nothing was stored so far.' : 'Projects that came over stay. The one it is at does not come over, but its pictures are kept for the next try.'}
        confirmText="Stop"
      />
    </>
  )
}
