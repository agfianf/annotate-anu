import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { ClassList } from '@/components/auto-label/ClassList'
import { Button } from '@/components/ui/button'
import { Choice } from '@/components/ui/Choice'
import { TextField } from '@/components/ui/TextField'
import { describeError } from '@/lib/api-error'
import { FEW_CLASSES, type ClassLabels } from '@/lib/auto-label'
import { PRESET_COLORS } from '@/lib/colors'
import { tagCategoriesApi, tagsApi } from '@/lib/data-management-client'
import { tagCategoriesQuery } from '@/lib/explore-queries'
import { plural } from '@/lib/format'
import { questionsOf } from '@/lib/image-classes'
import { classLabelsOf } from '@/lib/model-settings'

const NOT_KEPT = ''
const NEW = 'new'
/** A category with more tags than this is one to choose, not one to make by a click. */
const MOST_NEW_TAGS = 50

interface QuestionFieldsProps {
  projectId: number
  classes: string[]
  /** The id of the category. */
  question: string | null
  /** What was stored or chosen for the classes, as in the settings. */
  answers: Record<string, string | null> | null | undefined
  disabled: boolean
  onChange: (change: { question?: string | null; chosenTags?: ClassLabels }) => void
  chosen: ClassLabels | undefined
}

/** What a model that sorts whole images answers: which tag category, and which of its tags each class is. */
export function QuestionFields({ projectId, classes, question, answers, disabled, onChange, chosen }: QuestionFieldsProps) {
  const queryClient = useQueryClient()
  const categories = useQuery(tagCategoriesQuery(String(projectId)))
  const [isNew, setIsNew] = useState(false)
  const [name, setName] = useState('')
  const [isMaking, setIsMaking] = useState(false)
  const [error, setError] = useState<string>()

  const questions = questionsOf(categories.data ?? [])
  const current = questions.find(({ id }) => id === question)
  const canMake = classes.length > 0 && classes.length <= MOST_NEW_TAGS

  const make = async () => {
    const wanted = name.trim()
    if (!wanted) return setError('Give it a name, such as Quality.')
    if (questions.some((other) => other.name.toLowerCase() === wanted.toLowerCase())) return setError('There is a category with this name already.')
    setError(undefined)
    setIsMaking(true)
    try {
      const made = await tagCategoriesApi.create(projectId, { name: wanted })
      try {
        for (const [i, tag] of classes.entries()) await tagsApi.create(projectId, { name: tag, color: PRESET_COLORS[(i * 7) % PRESET_COLORS.length], category_id: made.id! })
      } finally {
        // Whatever was made is there, also when it stopped halfway
        await Promise.all([queryClient.invalidateQueries({ queryKey: tagCategoriesQuery(String(projectId)).queryKey }), queryClient.invalidateQueries({ queryKey: ['tags', String(projectId)] })])
        onChange({ question: made.id, chosenTags: undefined })
      }
      setIsNew(false)
      setName('')
    } catch (failure) {
      setError(describeError(failure))
    } finally {
      setIsMaking(false)
    }
  }

  return (
    <>
      <fieldset disabled={disabled || isMaking} className="min-w-0 space-y-3 border-b border-rule px-4 py-5 sm:px-6">
        <Choice
          isField label="What does it answer?" placeholder={categories.isPending ? 'Loading' : question && !current ? 'A category that was deleted' : 'Choose a tag category'}
          disabled={disabled || isMaking || !categories.data} value={isNew ? NEW : question ?? NOT_KEPT}
          options={[
            { value: NOT_KEPT, name: 'Nothing that is kept' },
            ...questions.map(({ id, name, tags }) => ({ value: id, name, detail: plural(tags.length, 'tag') })),
            ...(canMake ? [{ value: NEW, name: 'New category from its classes', isAlways: true, hasLine: true }] : []),
          ]}
          onChange={(value) => {
            setError(undefined)
            setIsNew(value === NEW)
            if (value !== NEW) onChange({ question: value || null, chosenTags: undefined })
          }}
        />
        {isNew ? (
          <div className="space-y-3">
            <TextField
              label="Name of the category" value={name} autoFocus maxLength={100} placeholder="Quality" error={error} hint={`It gets ${plural(classes.length, 'tag')}: ${classes.slice(0, 5).join(', ')}${classes.length > 5 ? ' and more' : ''}.`}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return
                // Enter would save the form around it
                event.preventDefault()
                void make()
              }}
            />
            <Button variant="outline" size="sm" isLoading={isMaking} onClick={() => void make()}>Create the category</Button>
          </div>
        ) : (
          <p className="text-sm text-gray-600">
            {current ? 'Each image has one tag of this category. What the model says is a suggestion until somebody accepts it.' : 'Its answers are shown on the annotation page and then forgotten.'}
          </p>
        )}
        {error && !isNew && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {categories.isError && <p className="text-sm text-amber-800">The tag categories could not be loaded. <button type="button" className="font-medium underline" onClick={() => void categories.refetch()}>Try again</button></p>}
      </fieldset>
      {current && !isNew && (classes.length === 0 ? (
        <p className="border-b border-rule px-4 py-5 text-sm text-gray-700 sm:px-6">This model does not say which classes it has. A class gets the tag with the same name.</p>
      ) : current.tags.length === 0 ? (
        <p className="border-b border-rule px-4 py-5 text-sm text-gray-700 sm:px-6">This category has no tags yet. Add them in Explore, or make a new category from the classes of the model.</p>
      ) : (
        <fieldset disabled={disabled} className="min-w-0">
          <ClassList key={current.id} what="tag" classes={classes} chosen={chosen ?? classLabelsOf(classes, current.tags, { classes: answers })} labels={current.tags} isCompact={classes.length > FEW_CLASSES} onChange={(chosenTags) => onChange({ chosenTags })} />
        </fieldset>
      ))}
    </>
  )
}
