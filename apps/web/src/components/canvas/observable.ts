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

/** A part of the value. Only a change of that part renders again, so `pick` has to return a number, a string or something that stays the same object. */
export function useObservablePart<T, P>(source: Observable<T>, pick: (value: T) => P): P {
  return useSyncExternalStore(source.subscribe, () => pick(source.get()))
}

export function useObservable<T>(source: Observable<T>): T {
  return useSyncExternalStore(source.subscribe, source.get)
}
