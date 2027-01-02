/** What a model or a YOLO file can do, in words. */

import { modelEndpointUrl } from '@/lib/model-server-client'
import type { ModelCapabilities, RegisteredModel } from '@/types/byom'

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

/** Made by this app, which also knows where they run. Only the words about them can be changed. */
export const isManaged = ({ endpoint_url }: Pick<RegisteredModel, 'endpoint_url'>) => endpoint_url.startsWith('internal://') || endpoint_url.startsWith(modelEndpointUrl(''))

export const addressOf = (model: Pick<RegisteredModel, 'endpoint_url'>) =>
  !isManaged(model) ? model.endpoint_url : model.endpoint_url.startsWith('internal://') ? 'Made-up results, no server' : 'Runs on a YOLO file of this app'
