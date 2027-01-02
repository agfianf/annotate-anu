import { Choice } from '@/components/ui/Choice'
import { Check, ChevronDown, ChevronRight, Lightbulb, X } from '@/components/ui/icons'
import type { ImageClasses } from '@/hooks/useImageClasses'
import { sureText, type ClassQuestion } from '@/lib/image-classes'
import { colouredOptions } from '@/lib/options'
import { plural } from '@/lib/plural'

const NONE = ''

/** Who gave the answer, for the tooltip, and the short form beside it. */
function origin({ answer }: ClassQuestion): { text: string; title: string } | null {
  if (!answer) return null
  const sure = sureText(answer.confidence)
  if (answer.model_name) return { text: sure || 'AI', title: `${answer.model_name}${sure && `, ${sure} sure`}${answer.by ? `. Accepted by ${answer.by}` : ''}` }
  return answer.by ? { text: '', title: `Chosen by ${answer.by}` } : null
}

/** What the whole image is: one line for each question of the project, with what models suggest below it. */
export function ImageClassesSection({ classes, isReadOnly, isFolded, onToggle }: { classes: ImageClasses; isReadOnly: boolean; isFolded: boolean; onToggle: () => void }) {
  const { questions, hasFailed, retry, answer, accept, reject } = classes
  if (hasFailed && questions.length === 0) {
    return (
      <p className="shrink-0 border-b border-rule px-3 py-2 text-xs text-amber-800">
        The classes of this image could not be loaded. <button type="button" onClick={retry} className="font-medium underline">Try again</button>
      </p>
    )
  }
  if (questions.length === 0) return null
  const answered = questions.filter((question) => question.answer).length
  const suggested = questions.reduce((sum, question) => sum + question.suggestions.length, 0)
  return (
    <section aria-label="Classes of this image" className="max-h-[40%] shrink-0 overflow-y-auto border-b border-rule">
      <h2>
        <button type="button" onClick={onToggle} aria-expanded={!isFolded} className="flex h-8 w-full items-center gap-2 bg-band px-3 text-gray-600 hover:text-gray-900">
          <span className="type-column">This image</span>
          <span className="type-figure ml-auto" title={`${answered} of ${questions.length} answered`}>{answered} / {questions.length}</span>
          {suggested > 0 && <span title={plural(suggested, 'suggestion')} className="type-figure flex items-center gap-0.5 text-brand-700"><Lightbulb className="size-3.5" />{suggested}</span>}
          {isFolded ? <ChevronRight className="size-4" /> : <ChevronDown className="size-4" />}
        </button>
      </h2>
      {!isFolded && <ul className="py-1">
        {questions.map((question) => {
          const from = origin(question)
          const chosen = question.choices.find(({ id }) => id === question.answer?.tag_id)
          return (
            <li key={question.id} className="px-3 py-1">
              <div className="flex h-7 items-center gap-2 text-xs">
                <span title={question.name} className="w-24 shrink-0 truncate text-gray-700">{question.name}</span>
                {isReadOnly ? (
                  <span title={from?.title} className="flex min-w-0 flex-1 items-center gap-1.5 text-gray-900">
                    {chosen ? <><span aria-hidden="true" className="size-2.5 shrink-0" style={{ backgroundColor: chosen.color }} /><span className="truncate">{chosen.name}</span></> : <span className="text-gray-600">No answer</span>}
                  </span>
                ) : (
                  <Choice
                    isSmall label={question.name} placeholder="Choose" search="Find a tag" empty="This category has no tags yet" title={from?.title} className="max-w-none flex-1"
                    value={question.answer?.tag_id ?? NONE} onChange={(tagId) => answer(question.id, tagId === NONE ? null : tagId)}
                    options={[...colouredOptions(question.choices), ...(question.answer ? [{ value: NONE, name: 'No answer', isAlways: true, hasLine: true }] : [])]}
                  />
                )}
                {from?.text && <span title={from.title} className="type-figure shrink-0 text-gray-600">{from.text}</span>}
              </div>
              {question.suggestions.map((suggestion) => {
                const tag = question.choices.find(({ id }) => id === suggestion.tag_id)
                if (!tag) return null
                const sure = sureText(suggestion.confidence)
                return (
                  <div key={suggestion.id} className="mt-1 flex h-8 items-center gap-1.5 bg-brand-50 pl-2 pr-1 text-xs text-gray-900">
                    <Lightbulb className="size-3.5 shrink-0 text-brand-700" />
                    <span title={`${suggestion.model_name} suggests ${tag.name}${sure && `, ${sure} sure`}`} className="flex min-w-0 flex-1 items-baseline gap-1.5">
                      <span className="truncate font-medium">{tag.name}</span>
                      {sure && <span className="type-figure shrink-0">{sure}</span>}
                      <span className="truncate text-gray-600">{suggestion.model_name}</span>
                    </span>
                    {!isReadOnly && (
                      <>
                        <button type="button" title="Accept (A)" aria-label={`Accept ${tag.name} for ${question.name}`} onClick={() => accept(question.id, suggestion)} className="grid size-6 shrink-0 place-items-center rounded-xs bg-primary text-primary-foreground hover:bg-primary-hover">
                          <Check className="size-3.5" strokeWidth={2.2} />
                        </button>
                        <button type="button" title="Reject (X)" aria-label={`Reject ${tag.name} for ${question.name}`} onClick={() => reject(suggestion.id)} className="grid size-6 shrink-0 place-items-center rounded-xs text-gray-600 hover:bg-red-100 hover:text-red-700">
                          <X className="size-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                )
              })}
            </li>
          )
        })}
      </ul>}
    </section>
  )
}
