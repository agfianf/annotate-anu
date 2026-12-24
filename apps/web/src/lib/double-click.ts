/** Two clicks on one button within this time are one double click. Somebody who looks at each image needs longer, while the browser itself would still count clicks half a second apart as a double click. */
const DOUBLE_CLICK_MS = 300

export interface Click {
  /** What the button does. */
  target: string
  time: number
}

/** Whether this click only finishes a double click. `last` is the last one that counted. A click made by key has no `detail`, and holding the key is dealt with where it is pressed. */
export const isDoubleClick = (last: Click | null, click: Click, detail: number) => detail > 0 && last !== null && last.target === click.target && click.time - last.time < DOUBLE_CLICK_MS
