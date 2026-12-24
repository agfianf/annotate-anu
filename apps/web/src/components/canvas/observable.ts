import { useSyncExternalStore } from 'react'

/** A value that changes many times a second (pointer, view, drag). Only what uses it is updated, not the whole canvas. */
export class Observable<T> {
  private value: T
  private readonly listeners = new Set<() => void>()

  constructor(value: T) { this.value = value }

  get = (): T => this.value

  set = (value: T): void => {
    if (Object.is(value, this.value)) return
    this.value = value
    for (const listener of [...this.listeners]) listener()
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
}

export function useObservable<T>(source: Observable<T>): T {
  return useSyncExternalStore(source.subscribe, source.get)
}
