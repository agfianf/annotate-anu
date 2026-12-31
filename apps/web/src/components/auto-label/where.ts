import { plural } from '@/lib/format'
import type { AutoLabelRun } from '@/lib/auto-label-client'

/** Which images a run looks at. How many stands next to it. */
export const whereOf = ({ which, task_count }: Pick<AutoLabelRun, 'which' | 'task_count'>): string =>
  ({ unlabelled: 'images without labels', all: 'the whole project', tasks: plural(task_count, 'task'), chosen: 'images from Explore' })[which]
