/** "1 image", "2 images" */
export const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`
