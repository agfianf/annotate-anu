import { useSyncExternalStore } from 'react';

/** Tailwind's `md`, for the few places where a phone needs other elements and not just other styles. */
const query = () => window.matchMedia('(max-width: 767.98px)');

function subscribe(onChange: () => void) {
  const mediaQuery = query();
  mediaQuery.addEventListener('change', onChange);
  return () => mediaQuery.removeEventListener('change', onChange);
}

export function useIsNarrow(): boolean {
  return useSyncExternalStore(subscribe, () => query().matches);
}
