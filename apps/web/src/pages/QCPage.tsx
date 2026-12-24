/** Quality control: the reviews of annotated images, and the review that is open. */

import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { useState } from 'react'
import toast from 'react-hot-toast'
import ConfirmationModal from '@/components/ConfirmationModal'
import { NewSessionDialog } from '@/components/qc/NewSessionDialog'
import { ReviewScreen } from '@/components/qc/ReviewScreen'
import { ProgressCell } from '@/components/table/DataTable'
import { Button } from '@/components/ui/button'
import { ClipboardList, Plus, Trash2 } from '@/components/ui/icons'
import { PageBody, PageHeader } from '@/components/ui/PageHeader'
import { EmptyState, ErrorState } from '@/components/ui/PageState'
import { useAuth } from '@/contexts/AuthContext'
import { useProjectRoles } from '@/hooks/useProjectRoles'
import { getApiErrorMessage } from '@/lib/api-error'
import { plural } from '@/lib/format'
import { qcClient, type QCSession } from '@/lib/qc-client'
import { projectsQuery, reviewsQuery } from '@/lib/queries'
import { canManageReview } from '@/lib/roles'

export default function QCPage() {
  const search = useSearch({ strict: false }) as { sessionId?: string; projectId?: string }
  return search.sessionId ? (
    // Its height counts on this much room around it.
    <div className="p-4 sm:p-6 lg:p-8">
      <ReviewScreen key={search.sessionId} sessionId={search.sessionId} />
    </div>
  ) : (
    <ReviewList projectId={search.projectId ? Number(search.projectId) : undefined} />
  )
}

function ReviewList({ projectId }: { projectId?: number }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const { data: allReviews, error, isFetching, refetch } = useQuery(reviewsQuery)
  const { data: projects } = useQuery(projectsQuery())
  const [isCreating, setIsCreating] = useState(false)
  const [toDelete, setToDelete] = useState<QCSession | null>(null)
  const reviews = allReviews?.filter((review) => projectId === undefined || review.project_id === projectId)
  const roles = useProjectRoles(reviews?.map((review) => review.project_id) ?? [])

  const remove = async (review: QCSession) => {
    try {
      await qcClient.deleteSession(review.id)
      toast.success(`${review.name} was deleted`)
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'The review could not be deleted'))
    }
    void queryClient.invalidateQueries({ queryKey: reviewsQuery.queryKey })
  }

  return (
    <div>
      <PageHeader title="Quality Control" description="Look through annotated images and say which are good, bad or need work.">
        {!!reviews?.length && (
          <Button onClick={() => setIsCreating(true)}>
            <Plus />
            New review
          </Button>
        )}
      </PageHeader>
      <PageBody>

      <div className="surface">
        {!reviews ? (
          error ? (
            <ErrorState title="Could not load the reviews" error={error} onRetry={() => void refetch()} isRetrying={isFetching} />
          ) : (
            <div role="status" aria-label="Loading the reviews" className="divide-y divide-gray-100">
              {[0, 1, 2].map((row) => (
                <div key={row} className="flex h-18 items-center gap-6 px-5">
                  <div className="skeleton h-4 w-48" />
                  <div className="skeleton ml-auto h-3 w-32" />
                </div>
              ))}
            </div>
          )
        ) : reviews.length === 0 ? (
          <EmptyState
            icon={ClipboardList}
            title="No reviews yet"
            action={<Button onClick={() => setIsCreating(true)}>Start a review</Button>}
          >
            A review shows the annotated images of a project or a job one by one. You judge each with a single key.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-gray-100">
            {reviews.map((review) => {
              const total = review.total_items ?? 0
              const project = projects?.find((candidate) => candidate.id === review.project_id)?.name
              return (
                <li
                  key={review.id}
                  className="relative flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3.5 transition-colors hover:bg-brand-50/60"
                >
                  <div className="min-w-0 flex-1 basis-56">
                    <Link
                      to="/dashboard/qc"
                      search={{ sessionId: review.id }}
                      className="font-semibold text-gray-900 after:absolute after:inset-0"
                    >
                      {review.name}
                    </Link>
                    <p className="text-sm text-gray-600">
                      {project ?? `Project ${review.project_id}`}
                      {review.job_id && `, job #${review.job_id}`}
                      {review.mode === 'roi' && ', crops by label'}
                      {!!review.stats?.disputed && `, ${review.stats.disputed} disputed`}
                    </p>
                  </div>
                  {total > 0 ? (
                    <ProgressCell done={review.stats?.reviewed ?? 0} total={total} />
                  ) : (
                    <span className="text-sm text-gray-600">No annotated images yet</span>
                  )}
                  <span className="h-9 w-9">
                    {canManageReview(roles.get(review.project_id), review, user?.id) && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="relative hover:bg-red-50 hover:text-red-700"
                        onClick={() => setToDelete(review)}
                        aria-label={`Delete ${review.name}`}
                        title="Delete"
                      >
                        <Trash2 />
                      </Button>
                    )}
                  </span>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {isCreating && (
        <NewSessionDialog
          projectId={projectId}
          onClose={() => setIsCreating(false)}
          onCreated={(review) => {
            void queryClient.invalidateQueries({ queryKey: reviewsQuery.queryKey })
            void navigate({ to: '/dashboard/qc', search: { sessionId: review.id } })
          }}
        />
      )}
      <ConfirmationModal
        isOpen={toDelete !== null}
        onClose={() => setToDelete(null)}
        onConfirm={() => (toDelete ? remove(toDelete) : undefined)}
        title={`Delete ${toDelete?.name}?`}
        message={`Its ${plural(toDelete?.stats?.reviewed ?? 0, 'verdict')} are deleted too. Publish them first if you need them. This cannot be undone.`}
        confirmText="Delete review"
        isDangerous
      />
      </PageBody>
    </div>
  )
}
