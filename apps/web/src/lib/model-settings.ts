/** How the models are used in a project. It is set once in the configuration of the project, and every tool that asks a model goes by it. */

import type { AvailableModel } from '../types/byom'
import { matchingClasses, START_PERCENT, type ClassLabels } from './auto-label.ts'
import { plural } from './format.ts'
import { givesOnlyBoxes } from './vision-models.ts'

export type ShapeKind = 'polygon' | 'bbox'

/** What is missing or null was never set, and each tool then starts as it says itself. */
export interface ModelSettings {
  /** How sure the model must be, in whole percent. */
  percent?: number | null
  shape?: ShapeKind | null
  /** Which pixels belong to an object, and how far an outline may move to save points. */
  mask_percent?: number | null
  tolerance?: number | null
  /** The label of a class, or null to leave the class out. A class that is not named gets the label of the same name. */
  classes?: Record<string, string | null> | null
  /** For a model that sorts whole images: the tag category it answers, and the tag of a class by the same rules as `classes`. */
  question?: string | null
  answers?: Record<string, string | null> | null
}

/** What the tools get for a model the project says nothing about. Always the same one, so that nothing is worked out again. */
export const NO_SETTINGS: ModelSettings = {}

/** By the id of the model. */
export type ProjectModelSettings = Record<string, ModelSettings>

interface LabelLike { id: string; name: string; color: string }
type Model = Pick<AvailableModel, 'provider' | 'capabilities'>

/** How sure a model must be where the project says nothing. */
export const WORDS_PERCENT = 25
export const BOXES_PERCENT = 50
export const DETECT_PERCENT = 50

/** How auto-label draws where the project says nothing, as `model_finder.py` has it. */
export const AUTO_LABEL_MASK_PERCENT = 50
export const AUTO_LABEL_TOLERANCE = 1.5

/** What can be set for a model. Nothing for one that does not say how sure it is. */
export function settable({ provider, capabilities: can }: Model) {
  const isAsked = can.supports_text_prompt || can.supports_bbox_prompt
  const finds = provider !== 'vision-llm' && (isAsked || can.supports_auto_detect)
  const outlines = finds && !givesOnlyBoxes({ capabilities: can })
  return { classes: finds && can.supports_auto_detect && !!can.classes?.length, percent: finds, shape: outlines, outline: outlines && isAsked, question: can.supports_classification }
}

export const isSettable = (model: Model) => Object.values(settable(model)).some(Boolean)

/** What an object becomes. A model that gives only boxes cannot do better. */
export const shapeOf = (model: Pick<AvailableModel, 'capabilities'>, settings: ModelSettings): ShapeKind => givesOnlyBoxes(model) ? 'bbox' : settings.shape ?? 'polygon'

/** The label of each class that gets one. A label that was deleted since counts as never set. */
export function classLabelsOf(classes: readonly string[], labels: readonly LabelLike[], { classes: set }: ModelSettings): ClassLabels {
  const same = matchingClasses(classes, labels)
  return Object.fromEntries(classes.flatMap(name => {
    const own = set && Object.hasOwn(set, name) ? set[name] : undefined
    const labelId = own === null ? undefined : labels.some(({ id }) => id === own) ? own : same[name]
    return labelId ? [[name, labelId]] : []
  }))
}

/** What to store so that the classes get these labels: only those that do not simply follow their name, so that a label made later finds its class by itself. */
export function classesToStore(classes: readonly string[], labels: readonly LabelLike[], chosen: ClassLabels): ModelSettings['classes'] {
  const same = matchingClasses(classes, labels)
  const own = classes.filter(name => chosen[name] !== same[name]).map(name => [name, chosen[name] ?? null])
  return own.length > 0 ? Object.fromEntries(own) : null
}

/** The first of them, for a slider that has to stand somewhere. */
export const startOf = ({ capabilities: can }: Model) => can.supports_text_prompt ? WORDS_PERCENT : can.supports_bbox_prompt ? BOXES_PERCENT : DETECT_PERCENT

/** Where the tools start as long as `percent` was never set: they differ. */
export const startText = ({ capabilities: can }: Model) => listed([
  can.supports_text_prompt && `${WORDS_PERCENT}% for words`,
  can.supports_bbox_prompt && `${BOXES_PERCENT}% for boxes`,
  can.supports_auto_detect && `${DETECT_PERCENT}% on the annotation page`,
  (can.supports_auto_detect || can.supports_text_prompt) && `${START_PERCENT}% for auto-label`,
])

/** The same for `mask_percent`, which only tools that are asked for something send. */
export const maskStartText = ({ capabilities: can }: Model) => listed([
  can.supports_text_prompt && `${WORDS_PERCENT}% for words`,
  can.supports_bbox_prompt && `${BOXES_PERCENT}% for boxes`,
  can.supports_text_prompt && `${AUTO_LABEL_MASK_PERCENT}% for auto-label`,
])

function listed(parts: (string | false)[]): string {
  const all = parts.filter(part => part !== false)
  return all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all.join('')
}

/** “2 of 3 classes have a label” */
export const classesText = (classes: readonly string[], chosen: ClassLabels, what: 'label' | 'tag' = 'label') => {
  const count = Object.keys(chosen).length
  return count === 0 ? `No class has a ${what} yet` : `${count.toLocaleString()} of ${plural(classes.length, 'class', 'classes')} ${count === 1 ? 'has' : 'have'} a ${what}`
}
