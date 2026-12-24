/**
 * The photos of the landing page, all in one picture. Every photo is public domain or CC0; where each came from is in
 * `public/landing/CREDITS.md`.
 *
 * The outlines in `labels` are what SAM3 answered to `word`, or to `thing` where there is no word, with a detection
 * threshold of 0.5. They are recorded, so that this public page never calls a model. Things that it found twice are in
 * there once. The picture holds distances to the outlines, at half the size of the photos.
 */
export interface Photo {
  /** The word in the prompt bar that this photo answers to, or nothing. */
  word: string
  thing: string
  /** How many of them SAM3 found. */
  found: number
  /** The average brightness, from 0 to 1. */
  light: number
  left: number
  top: number
  width: number
  height: number
  tags: string[]
}

export const SHEET = {
  width: 2560,
  height: 2128,
  src: '/landing/photos.webp',
  small: '/landing/photos-small.webp',
  labels: '/landing/photos-labels.webp',
} as const

export const PHOTOS: Photo[] = [
  { word: 'vehicle', thing: 'car', found: 54, light: 0.39, left: 8, top: 616, width: 432, height: 288, tags: ['motorway', 'traffic', 'daytime'] },
  { word: 'lung', thing: 'lung', found: 2, light: 0.51, left: 312, top: 1832, width: 274, height: 288, tags: ['chest x-ray', 'frontal'] },
  { word: 'cell', thing: 'cell', found: 26, light: 0.87, left: 826, top: 1224, width: 385, height: 288, tags: ['blood smear', 'microscope'] },
  { word: 'product', thing: 'bottle', found: 81, light: 0.44, left: 1628, top: 1224, width: 384, height: 288, tags: ['store shelf', 'cleaning'] },
  { word: 'tool', thing: 'tool', found: 37, light: 0.68, left: 798, top: 1528, width: 370, height: 288, tags: ['flat lay', 'workshop'] },
  { word: 'vehicle', thing: 'tractor', found: 1, light: 0.33, left: 456, top: 616, width: 432, height: 288, tags: ['farming', 'field'] },
  { word: 'vehicle', thing: 'bicycle', found: 2, light: 0.55, left: 904, top: 616, width: 432, height: 288, tags: ['street', 'warm light'] },
  { word: 'vehicle', thing: 'van', found: 1, light: 0.67, left: 1399, top: 312, width: 433, height: 288, tags: ['vintage', 'red'] },
  { word: 'vehicle', thing: 'bus', found: 3, light: 0.37, left: 1352, top: 616, width: 432, height: 288, tags: ['snow', 'city'] },
  { word: 'vehicle', thing: 'train', found: 1, light: 0.39, left: 1800, top: 616, width: 432, height: 288, tags: ['railway', 'station'] },
  { word: '', thing: 'person', found: 7, light: 0.68, left: 8, top: 920, width: 432, height: 288, tags: ['crossing', 'winter'] },
  { word: 'vehicle', thing: 'car', found: 12, light: 0.42, left: 456, top: 920, width: 432, height: 288, tags: ['city street', 'empty road'] },
  { word: 'vehicle', thing: 'ship', found: 1, light: 0.52, left: 2028, top: 1224, width: 384, height: 288, tags: ['port', 'cranes'] },
  { word: 'vehicle', thing: 'airplane', found: 1, light: 0.39, left: 1563, top: 1528, width: 360, height: 288, tags: ['from above', 'desert'] },
  { word: 'animal', thing: 'elephant', found: 6, light: 0.56, left: 2047, top: 8, width: 461, height: 288, tags: ['wildlife', 'herd'] },
  { word: 'animal', thing: 'sheep', found: 33, light: 0.53, left: 1554, top: 8, width: 477, height: 288, tags: ['herd', 'crowded'] },
  { word: 'animal', thing: 'zebra', found: 17, light: 0.51, left: 8, top: 8, width: 504, height: 288, tags: ['wildlife', 'grassland'] },
  { word: '', thing: 'lake', found: 6, light: 0.41, left: 8, top: 1528, width: 384, height: 288, tags: ['satellite', 'city'] },
  { word: 'animal', thing: 'cow', found: 2, light: 0.5, left: 528, top: 8, width: 504, height: 288, tags: ['winter', 'pasture'] },
  { word: '', thing: 'wind turbine', found: 3, light: 0.53, left: 2297, top: 312, width: 230, height: 288, tags: ['energy', 'aerial'] },
  { word: 'animal', thing: 'flamingo', found: 9, light: 0.56, left: 904, top: 920, width: 432, height: 288, tags: ['birds', 'wetland'] },
  { word: 'animal', thing: 'lion', found: 1, light: 0.42, left: 947, top: 312, width: 436, height: 288, tags: ['wildlife', 'resting'] },
  { word: 'animal', thing: 'giraffe', found: 1, light: 0.68, left: 2248, top: 616, width: 302, height: 288, tags: ['wildlife', 'lakeside'] },
  { word: 'animal', thing: 'cat', found: 1, light: 0.36, left: 1352, top: 920, width: 432, height: 288, tags: ['pet', 'red collar'] },
  { word: 'animal', thing: 'dog', found: 1, light: 0.55, left: 1939, top: 1528, width: 338, height: 288, tags: ['pet', 'happy'] },
  { word: '', thing: 'coin', found: 26, light: 0.54, left: 485, top: 312, width: 446, height: 288, tags: ['museum', 'ancient'] },
  { word: '', thing: 'chair', found: 7, light: 0.4, left: 8, top: 312, width: 461, height: 288, tags: ['colourful', 'outdoor'] },
  { word: '', thing: 'cup', found: 18, light: 0.52, left: 408, top: 1528, width: 374, height: 288, tags: ['museum', 'pottery'] },
  { word: '', thing: 'bridge', found: 1, light: 0.51, left: 1848, top: 312, width: 433, height: 288, tags: ['blue sky', 'concrete'] },
  { word: 'animal', thing: 'bird', found: 1, light: 0.36, left: 2245, top: 920, width: 288, height: 288, tags: ['in flight', 'white'] },
  { word: 'animal', thing: 'turtle', found: 1, light: 0.28, left: 1800, top: 920, width: 429, height: 288, tags: ['underwater', 'reef'] },
  { word: 'cell', thing: 'cell', found: 14, light: 0.5, left: 1184, top: 1528, width: 363, height: 288, tags: ['blood', 'electron microscope'] },
  { word: 'cell', thing: 'cell', found: 11, light: 0.88, left: 424, top: 1224, width: 386, height: 288, tags: ['smear', 'microscope'] },
  { word: 'cell', thing: 'cell', found: 81, light: 0.87, left: 1227, top: 1224, width: 385, height: 288, tags: ['smear', 'microscope'] },
  { word: 'lung', thing: 'lung', found: 2, light: 0.72, left: 8, top: 1832, width: 288, height: 288, tags: ['chest x-ray', 'frontal'] },
  { word: 'product', thing: 'product', found: 38, light: 0.42, left: 1048, top: 8, width: 490, height: 288, tags: ['store shelf', 'cleaning'] },
  { word: 'tool', thing: 'tool', found: 11, light: 0.65, left: 8, top: 1224, width: 400, height: 288, tags: ['workshop', 'pliers'] },
]
