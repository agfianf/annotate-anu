import { useSyncExternalStore } from 'react';

// Every tile of a gallery needs it, so there is one listener for all of them.
const listeners = new Set<() => void>();
let query: MediaQueryList | null = null;

/** The query matches only the ratio it was made for, so each change needs a new one. */
function watch() {
  query?.removeEventListener('change', watch);
  query = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
  query.addEventListener('change', watch);
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) watch();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    query?.removeEventListener('change', watch);
    query = null;
  };
}

export const useDevicePixelRatio = () => useSyncExternalStore(subscribe, () => window.devicePixelRatio || 1);
