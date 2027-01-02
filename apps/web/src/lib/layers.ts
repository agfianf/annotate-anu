/** What floats over the page, the newest last: dialogs, menus and lists. Only the newest hears Escape, and a press in one that was opened from another is no press outside of that other one. */
const layers: HTMLElement[] = []

/** Returns the function that takes it off again. */
export function addLayer(element: HTMLElement): () => void {
  layers.push(element)
  return () => {
    const at = layers.indexOf(element)
    if (at >= 0) layers.splice(at, 1)
  }
}

export const isTopLayer = (element: HTMLElement): boolean => layers.at(-1) === element

/** Whether this is in the layer itself or in one that lies over it. */
export function isInOrAbove(element: HTMLElement, target: Node): boolean {
  const at = layers.indexOf(element)
  return at >= 0 && layers.slice(at).some((layer) => layer.contains(target))
}

let hasClosed = false
/** The press that closes a menu does nothing else. A dialog asks with `closedByThisPress` before it takes the same press as one on the page behind it. */
export function pressHasClosed() {
  hasClosed = true
  const clear = () => {
    hasClosed = false
    document.removeEventListener('mousedown', clear)
    document.removeEventListener('pointerdown', clear, true)
  }
  document.addEventListener('mousedown', clear)
  // A finger that scrolls gives no mousedown. The press that is going on now does not reach a listener added to the same place.
  document.addEventListener('pointerdown', clear, true)
}
export const closedByThisPress = (): boolean => hasClosed
