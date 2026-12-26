import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { ArrowLeft, Undo, UploadCloud } from '@/components/ui/icons'
import { PageHeader } from '@/components/ui/PageHeader'
import type { QCSession, QCStats } from '@/lib/qc-client'
import { projectsQuery } from '@/lib/queries'
import { PublishDialog } from './PublishDialog'
import { whereOf } from './where'
import { VerdictBar } from './verdicts'

const BackLink = () => (
  <Link to="/dashboard/qc" aria-label="All reviews" title="All reviews" className="-ml-1 rounded-lg p-1.5 text-gray-600 transition-colors hover:bg-tint/5 hover:text-gray-900">
    <ArrowLeft className="size-4" />
  </Link>
)

/** The bar while the review itself is not there yet, or could not be opened. */
export const PlainHeader = ({ title }: { title: ReactNode }) => <PageHeader isWide back={<BackLink />} small="Quality" title={title} />

interface ReviewHeaderProps {
  session: QCSession
  stats: QCStats | undefined
  /** Null while it is not known. */
  total: number | null
  mayPublish: boolean
  isResults: boolean
  /** Shows what was judged so far. */
  onResults: () => void
  /** Left out where nothing can be taken back step by step. */
  undo?: { isPossible: boolean; run: () => void }
}

export function ReviewHeader({ session, stats, total, mayPublish, isResults, onResults, undo }: ReviewHeaderProps) {
  const [isPublishing, setIsPublishing] = useState(false)
  const { data: projects } = useQuery(projectsQuery())
  const judged = stats?.reviewed ?? 0
  return (
    <>
      <PageHeader
        isWide
        back={<BackLink />}
        small={whereOf(session, projects?.find(({ id }) => id === session.project_id)?.name)}
        title={session.name}
        tabs={
          !isResults && (
            <button
              type="button"
              onClick={onResults}
              disabled={judged === 0}
              title={judged > 0 ? 'See what was judged' : undefined}
              className="flex h-9 w-full items-center gap-3.5 rounded-lg px-2 text-sm tabular-nums enabled:hover:bg-tint/5"
            >
              <span className="shrink-0 text-gray-600">
                <b className="font-semibold text-gray-900">{judged.toLocaleString()}</b>
                {total !== null && ` of ${total.toLocaleString()}`} judged
              </span>
              <VerdictBar stats={stats} total={total} className="min-w-20 flex-1 lg:w-60 lg:flex-none" />
            </button>
          )
        }
      >
        {undo && (
          <Button variant="outline" size="sm" onClick={undo.run} disabled={!undo.isPossible} title="Take back the last verdict (Ctrl+Z)" aria-label="Undo">
            <Undo />
            <span className="max-sm:hidden">Undo</span>
          </Button>
        )}
        {mayPublish && (
          <Button variant={isResults ? 'default' : 'outline'} size="sm" onClick={() => setIsPublishing(true)} aria-label="Publish">
            <UploadCloud />
            <span className="max-sm:hidden">Publish</span>
          </Button>
        )}
      </PageHeader>
      {isPublishing && <PublishDialog session={session} onClose={() => setIsPublishing(false)} />}
    </>
  )
}
