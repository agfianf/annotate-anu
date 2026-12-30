/** For `placeholderData`: while new filters load, the last answer stays, but never that of another project. */
export const keepWithin =
  (projectId: string) =>
  <T>(previous: T | undefined, query: { queryKey: readonly unknown[] } | undefined): T | undefined =>
    query?.queryKey[1] === projectId ? previous : undefined;
