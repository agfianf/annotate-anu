import { useQuery } from '@tanstack/react-query';
import { isRefused } from '@/lib/overview-figures';
import { setsQuery } from '@/lib/set-queries';

/** Explore and the sets hold images of any job, so the server refuses both to a member who was given only some tasks. The list of sets is the lightest way to learn that, and the page has it anyway. */
export const useSeesAll = (projectId: number) => !isRefused(useQuery(setsQuery(String(projectId))).error);
