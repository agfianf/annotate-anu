/**
 * Hook to load images that require authentication
 * Fetches images with JWT token and creates blob URLs for <img> tags
 *
 * Blob URLs are kept in a module-level LRU cache so that scrolling back to a
 * thumbnail (or re-opening the same image) reuses the already-decoded blob
 * instead of refetching it. Concurrent requests for the same URL share one
 * in-flight fetch. Entries are only revoked when the cache grows past its
 * entry or byte budget, and never while a mounted component still uses them.
 */

import { useCallback, useSyncExternalStore } from 'react';
import type { FetchPriority } from '../lib/image-fetch';
import { fetchPicture } from '../lib/thumbnail-pack';
import { getAccessToken } from '../lib/api-client';

export interface AuthenticatedImageState {
  blobUrl: string | null;
  isLoading: boolean;
  error: Error | null;
}

interface CacheEntry {
  promise: Promise<string>;
  /** Aborts the in-flight fetch; only fired once the last subscriber has released the entry. */
  controller?: AbortController;
  blobUrl?: string;
  error?: Error;
  /** Number of mounted hook instances currently using this entry */
  refCount: number;
  lastUsed: number;
  /** Blob size in bytes (0 until loaded) */
  size: number;
  /** Immutable snapshot handed to React; replaced on every state change */
  snapshot: AuthenticatedImageState;
  listeners: Set<() => void>;
}

/** Evict least-recently-used idle entries once the cache exceeds this many URLs */
const MAX_ENTRIES = 1200;
/** Also evict when idle blobs exceed this many bytes (full-size images are large) */
const MAX_BYTES = 256 * 1024 * 1024;

const LOADING_STATE: AuthenticatedImageState = { blobUrl: null, isLoading: true, error: null };
const EMPTY_STATE: AuthenticatedImageState = { blobUrl: null, isLoading: false, error: null };

// Map preserves insertion order; entries are re-inserted on use so iteration
// order is least-recently-used first.
const cache = new Map<string, CacheEntry>();
let totalBytes = 0;

function notify(entry: CacheEntry): void {
  entry.listeners.forEach((listener) => listener());
}

function touch(url: string, entry: CacheEntry): void {
  entry.lastUsed = Date.now();
  cache.delete(url);
  cache.set(url, entry);
}

async function fetchBlobUrl(
  url: string,
  signal: AbortSignal,
  priority?: FetchPriority
): Promise<{ blobUrl: string; size: number }> {
  const blob = await fetchPicture(url, signal, priority);
  return { blobUrl: URL.createObjectURL(blob), size: blob.size };
}

function startFetch(key: string, url: string, entry: CacheEntry, priority?: FetchPriority): void {
  entry.error = undefined;
  entry.blobUrl = undefined;
  entry.snapshot = LOADING_STATE;
  const controller = new AbortController();
  entry.controller = controller;

  const promise = fetchBlobUrl(url, controller.signal, priority).then(
    ({ blobUrl, size }) => {
      // The entry may have been evicted and replaced while the fetch was in
      // flight; only adopt the result if this entry is still the live one.
      if (cache.get(key) !== entry) {
        URL.revokeObjectURL(blobUrl);
        return blobUrl;
      }
      entry.controller = undefined;
      entry.blobUrl = blobUrl;
      entry.size = size;
      totalBytes += size;
      entry.snapshot = { blobUrl, isLoading: false, error: null };
      notify(entry);
      evictIfNeeded();
      return blobUrl;
    },
    (err: unknown) => {
      // The entry was evicted, cancelled, or replaced while the fetch was in
      // flight; there is no live state left to report the failure on.
      if (cache.get(key) !== entry) throw err;
      entry.controller = undefined;
      const error = err instanceof Error ? err : new Error('Failed to load image');
      entry.error = error;
      entry.snapshot = { blobUrl: null, isLoading: false, error };
      notify(entry);
      throw error;
    }
  );
  // Rejections are surfaced through the snapshot; keep the promise from being
  // reported as unhandled when no one awaits it.
  promise.catch(() => {});
  entry.promise = promise;
}

function acquire(key: string, url: string, priority?: FetchPriority): CacheEntry {
  let entry = cache.get(key);
  if (!entry) {
    entry = {
      promise: Promise.resolve(''),
      refCount: 0,
      lastUsed: Date.now(),
      size: 0,
      snapshot: LOADING_STATE,
      listeners: new Set(),
    };
    cache.set(key, entry);
    startFetch(key, url, entry, priority);
  } else if (entry.error && entry.refCount === 0) {
    // A previous attempt failed (expired token, transient network error):
    // retry on the next mount, matching the old refetch-on-mount behaviour.
    startFetch(key, url, entry, priority);
  }
  entry.refCount += 1;
  touch(key, entry);
  return entry;
}

function release(key: string, entry: CacheEntry): void {
  entry.refCount = Math.max(0, entry.refCount - 1);
  entry.lastUsed = Date.now();
  if (entry.refCount > 0) return;

  // Cancellation is reference counted: only the departure of the last
  // subscriber may abort a shared request. Deferred by a tick because
  // unmount/remount pairs (scrolling a row out and back, StrictMode's double
  // effect invocation) re-acquire the same entry immediately, and aborting
  // those would refetch an image that is still on screen.
  setTimeout(() => {
    if (entry.refCount > 0 || cache.get(key) !== entry) {
      evictIfNeeded();
      return;
    }
    if (entry.controller) {
      cache.delete(key);
      entry.controller.abort();
      entry.controller = undefined;
      return;
    }
    evictIfNeeded();
  }, 0);
}

function evictEntry(url: string, entry: CacheEntry): void {
  cache.delete(url);
  if (entry.blobUrl) {
    URL.revokeObjectURL(entry.blobUrl);
    totalBytes -= entry.size;
  }
}

function evictIfNeeded(): void {
  if (cache.size <= MAX_ENTRIES && totalBytes <= MAX_BYTES) return;

  for (const [url, entry] of cache) {
    if (cache.size <= MAX_ENTRIES && totalBytes <= MAX_BYTES) break;
    // Never evict entries in use or still loading; failed entries hold no blob
    // but are cheap to drop as well.
    if (entry.refCount > 0) continue;
    if (!entry.blobUrl && !entry.error) continue;
    evictEntry(url, entry);
  }
}

/** Loads an image before anything shows it. Returns how to let go of it: a request that nobody waits for any more is stopped. A request keeps its priority when a picture on screen joins it, so ask for `low` only where nobody waits for the image yet. */
export function prefetchImage(url: string, priority?: FetchPriority): () => void {
  const key = keyOf(getAccessToken(), url)
  const entry = acquire(key, url, priority)
  let isHeld = true
  const letGo = () => {
    if (isHeld) release(key, entry)
    isHeld = false
  }
  entry.promise.then(letGo, letGo)
  return letGo
}

/** Loads several that may come on screen later, behind everything that is on it. Made for an effect: what it returns lets go of them all. */
export function prefetchImages(urls: readonly string[]): () => void {
  const holds = urls.map((url) => prefetchImage(url, 'low'))
  return () => holds.forEach((letGo) => letGo())
}

/** Returns the already-decoded blob URL if present in the cache, without starting a fetch. */
export function getCachedImageUrl(url: string | null): string | null {
  if (!url) return null
  const entry = cache.get(keyOf(getAccessToken(), url))
  return entry?.blobUrl ?? null
}

/** Returns the highest-resolution cached thumbnail blob URL for a base thumbnail endpoint, if any. */
export function getBestCachedThumbnail(baseThumbnailUrl: string | null): string | null {
  if (!baseThumbnailUrl || typeof window === 'undefined') return null
  const token = getAccessToken()
  for (const tier of ['4x', '3x', '2x', '1x'] as const) {
    const url = new URL(baseThumbnailUrl, window.location.origin)
    url.searchParams.set('size', tier)
    const entry = cache.get(keyOf(token, url.toString()))
    if (entry?.blobUrl) return entry.blobUrl
  }
  return null
}

const keyOf = (token: string | null, url: string | null) => `${token ?? ''}:${url ?? ''}`

let cacheToken = getAccessToken()

function clearImageCache(): void {
  const nextToken = getAccessToken()
  if (nextToken === cacheToken) return
  cacheToken = nextToken
  const entries = [...cache.values()]
  cache.clear()
  totalBytes = 0
  for (const entry of entries) {
    // Requests started under the previous token must not land in the new session.
    entry.controller?.abort()
    if (entry.blobUrl) URL.revokeObjectURL(entry.blobUrl)
    notify(entry)
  }
}

window.addEventListener('auth-token-changed', clearImageCache)
window.addEventListener('storage', event => {
  if (event.key === 'access_token' || event.key === null) clearImageCache()
})

function subscribeToken(listener: () => void): () => void {
  window.addEventListener('auth-token-changed', listener)
  window.addEventListener('storage', listener)
  return () => {
    window.removeEventListener('auth-token-changed', listener)
    window.removeEventListener('storage', listener)
  }
}

export function useAuthenticatedImage(imageUrl: string | null): AuthenticatedImageState {
  const token = useSyncExternalStore(subscribeToken, getAccessToken, () => null)
  const cacheKey = keyOf(token, imageUrl)
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!imageUrl) return () => {};
      const entry = acquire(cacheKey, imageUrl);
      entry.listeners.add(onStoreChange);
      // The snapshot may have changed between render and subscribe (e.g. a
      // shared in-flight fetch resolved); let React re-check it.
      onStoreChange();
      return () => {
        entry.listeners.delete(onStoreChange);
        release(cacheKey, entry);
      };
    },
    [imageUrl, cacheKey]
  );

  const getSnapshot = useCallback((): AuthenticatedImageState => {
    if (!imageUrl) return EMPTY_STATE;
    return cache.get(cacheKey)?.snapshot ?? LOADING_STATE;
  }, [imageUrl, cacheKey]);

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
