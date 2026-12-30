/** Position of the next image that is wanted, after the current one and then from the start. -1 when no other is. */
export function nextWhere<T>(images: readonly T[], current: number, isWanted: (image: T) => boolean): number {
  for (let step = 1; step < images.length + (current < 0 ? 1 : 0); step++) {
    const position = (current + step) % images.length
    if (isWanted(images[position])) return position
  }
  return -1
}
