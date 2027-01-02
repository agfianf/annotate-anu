import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { imageClassesApi } from '@/lib/api-client'
import { describeError } from '@/lib/api-error'
import { COUNTS_QUERY_KEY, EXPLORE_QUERY_KEY } from '@/lib/explore-cache'
import { firstSuggestion, withAnswer, withoutSuggestion, type ClassQuestion } from '@/lib/image-classes'

/** `imageId` is that of the image of a job. */
export const imageClassesKey = (imageId: string | undefined) => ['image-classes', imageId] as const

const NONE: ClassQuestion[] = []
const MUTATION = ['image-classes']

type Change =
  | { kind: 'answer'; imageId: string; questionId: string; tagId: string | null }
  | { kind: 'accept'; imageId: string; questionId: string; tagId: string; suggestionId: string }
  | { kind: 'reject'; imageId: string; suggestionId: string }

const send = (change: Change) =>
  change.kind === 'answer' ? imageClassesApi.answer(change.imageId, change.questionId, change.tagId)
    : imageClassesApi.decide(change.imageId, change.suggestionId, change.kind)

/** The classes of the image on screen, and what models suggest for them. */
export function useImageClasses(imageId: string | undefined, isReadOnly: boolean) {
  const queryClient = useQueryClient()
  const query = useQuery({ queryKey: imageClassesKey(imageId), queryFn: ({ signal }) => imageClassesApi.list(imageId!, signal), enabled: !!imageId, staleTime: 30_000 })

  const { mutate } = useMutation({
    mutationKey: MUTATION,
    mutationFn: send,
    // One after the other, so that the last choice is the one that stays
    scope: { id: 'image-classes' },
    onMutate: async (change) => {
      const queryKey = imageClassesKey(change.imageId)
      await queryClient.cancelQueries({ queryKey })
      queryClient.setQueryData<ClassQuestion[]>(queryKey, (old) => old && (change.kind === 'reject' ? withoutSuggestion(old, change.suggestionId) : withAnswer(old, change.questionId, change.tagId)))
    },
    onSuccess: (questions, { imageId }) => {
      // With another change on its way this answer is behind what is shown
      if (queryClient.isMutating({ mutationKey: MUTATION, predicate: ({ state }) => (state.variables as Change | undefined)?.imageId === imageId }) === 1) queryClient.setQueryData(imageClassesKey(imageId), questions)
      // The filters and counts of Explore go by the same tags
      for (const key of [EXPLORE_QUERY_KEY, COUNTS_QUERY_KEY, 'tags']) void queryClient.invalidateQueries({ queryKey: [key], refetchType: 'none' })
    },
    onError: (error, { imageId }) => {
      toast.error(`The class was not saved. ${describeError(error)}`)
      void queryClient.invalidateQueries({ queryKey: imageClassesKey(imageId) })
    },
  })

  const questions = query.data ?? NONE
  const decideFirst = (kind: 'accept' | 'reject') => {
    const first = !isReadOnly && imageId && firstSuggestion(questions)
    if (!first) return
    mutate({ kind, imageId, questionId: first.question.id, tagId: first.suggestion.tag_id, suggestionId: first.suggestion.id })
  }
  return {
    questions,
    hasFailed: query.isError,
    retry: () => void query.refetch(),
    answer: (questionId: string, tagId: string | null) => imageId && mutate({ kind: 'answer', imageId, questionId, tagId }),
    accept: (questionId: string, { id, tag_id }: { id: string; tag_id: string }) => imageId && mutate({ kind: 'accept', imageId, questionId, tagId: tag_id, suggestionId: id }),
    reject: (suggestionId: string) => imageId && mutate({ kind: 'reject', imageId, suggestionId }),
    acceptFirst: () => decideFirst('accept'),
    rejectFirst: () => decideFirst('reject'),
  }
}

export type ImageClasses = ReturnType<typeof useImageClasses>
