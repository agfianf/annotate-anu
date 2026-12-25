import type { NewRunStart } from '@/lib/auto-label'
import type { AutoLabelRun, ImageChoice } from '@/lib/auto-label-client'

/** The form filled in as for an earlier run. */
export const againFrom = ({ model_id, names, percent }: AutoLabelRun, images: ImageChoice): NewRunStart => ({ again: { model_id, names, images, percent } })
