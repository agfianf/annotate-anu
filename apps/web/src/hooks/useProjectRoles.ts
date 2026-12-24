import { useQueries } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { projectQuery } from '@/lib/queries';
import type { ProjectRole } from '@/lib/roles';

/** The signed-in person's role in each of the projects. A role that is still loading is missing. Admins own every project, so nothing is asked for them. */
export function useProjectRoles(projectIds: number[]): Map<number, ProjectRole> {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const ids = [...new Set(projectIds)];
  const projects = useQueries({ queries: isAdmin ? [] : ids.map((id) => projectQuery(id)) });
  return new Map(
    ids.flatMap((id, index): [number, ProjectRole][] => {
      const role = isAdmin ? 'owner' : projects[index]?.data?.user_role;
      return role ? [[id, role]] : [];
    })
  );
}
