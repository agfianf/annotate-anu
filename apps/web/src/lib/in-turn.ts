/** Runs tasks one after the other, in the order they are given. Each gets its own result or error; a task that fails does not hold up the next. */
export function inTurn() {
  let last: Promise<unknown> = Promise.resolve()
  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = last.then(task)
    last = run.catch(() => {})
    return run
  }
}
