import type { Job } from '@/lib/api-client';

/** The number stays, because everybody finds a job by it. */
export const jobName = ({ id, name }: Pick<Job, 'id' | 'name'>) => (name ? `${name}, job #${id}` : `Job #${id}`);
