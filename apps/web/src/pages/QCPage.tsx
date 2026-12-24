/** Quality: the reviews of annotated images, and the review that is open. */

import { useSearch } from '@tanstack/react-router'
import { ReviewList } from '@/components/qc/ReviewList'
import { ReviewScreen } from '@/components/qc/ReviewScreen'

export default function QCPage() {
  const { sessionId } = useSearch({ strict: false }) as { sessionId?: string }
  return sessionId ? <ReviewScreen key={sessionId} sessionId={sessionId} /> : <ReviewList />
}
