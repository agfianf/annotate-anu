/** The page to return to after signing in: a path in this app, never another site. */
export const safeRedirect = (target?: string): string =>
  target && /^\/(?![/\\])/.test(target) && !target.startsWith('/login') ? target : '/dashboard';
