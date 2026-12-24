import type { Box } from './field'

/** What the page asks of whatever draws the photos. `PhotoStage` does it in 3D, `FlatStage` without WebGL. */
export interface Stage {
  /** The size of the window, and where the words, the grid and the canvas are in it. */
  setBoxes(size: { width: number; height: number }, words: Box, rows: Box, board: Box): void
  /** The photos that fit what was asked, or null when nothing is. */
  setAnswer(photos: number[] | null): void
  /** From floating (0) to the grid (1), and from the grid (0) to the canvas (1). */
  setProgress(rows: number, open: number): void
  setPointer(x: number, y: number, inside: boolean): void
  setRunning(running: boolean): void
  setPlaying(playing: boolean): void
  dispose(): void
}

export interface StageEvents {
  onReady: () => void
  /** The photo under the pointer, or null. */
  onPoint: (photo: number | null) => void
  /** Before every frame: how far the page is, and where the photo under the pointer is. */
  onFrame: (rows: number, open: number, pointed: { x: number; y: number } | null) => void
}

export interface StageOptions {
  /** No movement, only the result. */
  still: boolean
  /** For phones: smaller pictures and fewer pixels. */
  light: boolean
  /** On the page of the dark theme. */
  dark: boolean
}

/** The photo that opens in the canvas. */
export const OPENS = 0
