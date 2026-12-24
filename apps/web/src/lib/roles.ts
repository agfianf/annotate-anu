/** What an account may do. */
export const USER_ROLES = [
  { id: 'admin', label: 'Admin' },
  { id: 'member', label: 'Member' },
  { id: 'annotator', label: 'Annotator' },
] as const;

/** What a person may do in one project, from least to most. */
const PROJECT_ROLES = ['viewer', 'annotator', 'maintainer', 'owner'] as const;
export type ProjectRole = (typeof PROJECT_ROLES)[number];

export const hasProjectRole = (role: ProjectRole | undefined, required: ProjectRole) =>
  role !== undefined && PROJECT_ROLES.indexOf(role) >= PROJECT_ROLES.indexOf(required);

/** Maintainers may publish and delete a review, and so may the annotator who created it. */
export const canManageReview = (role: ProjectRole | undefined, review: { created_by: string | null }, userId: string | undefined) =>
  hasProjectRole(role, 'maintainer') || (hasProjectRole(role, 'annotator') && !!userId && review.created_by === userId);
