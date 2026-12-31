import type { QCSession } from '@/lib/qc-client'
import type { ReviewProgress } from '@/lib/review-list'

export const whereOf = (review: QCSession, project: string | undefined) =>
  [project ?? `Project ${review.project_id}`, review.job_id && `job #${review.job_id}`, review.mode === 'roi' && 'crops by label'].filter(Boolean).join(', ')

/** What there is to do in a review, in a word. */
export const stepOf = ({ isFinished, judged }: ReviewProgress, mayOnlyLook: boolean) => (isFinished ? 'Results' : mayOnlyLook ? 'Look' : judged === 0 ? 'Start' : 'Continue')
