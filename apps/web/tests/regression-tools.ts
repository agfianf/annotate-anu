/** Shared by the checks of `browser-regressions.mjs`. */

export function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message)
}

export async function until(predicate: () => boolean) {
  const deadline = Date.now() + 5000
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for React state')
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}
