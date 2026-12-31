/** What a model or a YOLO file can do, in words and in the settings of the server. */

import type { ModelCapabilities, OutputType } from '@/types/byom'

/** What a file can do follows from the kind of network in it. */
const TASKS: Record<string, string> = {
  detect: 'Finds objects as boxes',
  segment: 'Finds objects with their outline',
  classify: 'Sorts whole images into classes',
  obb: 'Finds objects as turned boxes',
  pose: 'Finds objects as boxes, without their keypoints',
}

export const describeTask = (task: string) => TASKS[task] ?? task

export const describeFile = (task: string, classes: string[]) => `${describeTask(task)}, ${classes.length} classes`

const writtenByApp = /\d+ classes\)?$/
/** Written by this page, now or before, rather than by a person. */
export const isOwnDescription = (description?: string | null) => !description || writtenByApp.test(description)

export function capabilitiesOf(task: string, classes: string[]) {
  const isClassifier = task === 'classify'
  return {
    supports_text_prompt: false,
    supports_bbox_prompt: false,
    supports_auto_detect: !isClassifier,
    supports_class_filter: !isClassifier,
    supports_classification: isClassifier,
    output_types: (task === 'segment' || task === 'obb' ? ['polygon', 'bbox'] : ['bbox']) as OutputType[],
    classes,
  }
}

const ABILITIES: [keyof ModelCapabilities, string][] = [
  ['supports_auto_detect', 'finds objects by itself'],
  ['supports_text_prompt', 'finds what you name'],
  ['supports_bbox_prompt', 'outlines what is in a box you draw'],
  ['supports_classification', 'sorts whole images into classes'],
  ['supports_detect', 'finds what you describe'],
  ['supports_segment', 'outlines what you describe'],
  ['supports_ocr', 'reads text'],
  ['supports_query', 'answers questions about an image'],
]

export function describeAbilities(capabilities: Partial<ModelCapabilities> | null): string {
  const text = ABILITIES.filter(([key]) => capabilities?.[key]).map(([, words]) => words).join(', ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** The sentence that says the most: that of a YOLO file also counts its classes. */
export const describeModel = ({ description, capabilities }: { description: string | null; capabilities: ModelCapabilities | null }) =>
  description && writtenByApp.test(description) ? { does: description } : { does: describeAbilities(capabilities), note: description }
