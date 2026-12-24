import type { Annotation } from '../types/annotations'
import { asShare, separateAnnotationsByType } from './annotation-converter.ts'

export interface SaveTarget {
  /** ID of the image in the job; the page may know the image under another ID. */
  serverImageId: string
  width: number
  height: number
}

export interface SaveOperation {
  kind: 'create' | 'update' | 'delete'
  type: Annotation['type']
  annotation: Annotation | null
  backendId?: string
  /** Sent with a create, and again when it is repeated, so that the server stores one row however often it is asked. */
  createKey?: string
  target: SaveTarget
}

interface Category {
  created: unknown[]
  updated: unknown[]
  deleted: string[]
}

export type SavePayload = Record<string, Record<string, Category>>

const CATEGORY = { rectangle: 'detections', polygon: 'segmentations', point: 'keypoints' } as const

/** The ID the server stores with the annotation, and answers with when it creates one. */
export const frontendIdOf = (annotation: Annotation): string => annotation.originalFrontendId || annotation.id

function serverFormat(annotation: Annotation, { width, height }: SaveTarget): object & { attributes?: Record<string, unknown> } {
  if (annotation.type === 'point') {
    const point = {
      label_id: annotation.labelId,
      points: [{ name: 'point', x: asShare(annotation.x, width), y: asShare(annotation.y, height), visibility: 2 }],
      attributes: { ...annotation.attributes, frontendId: frontendIdOf(annotation) },
    }
    return point
  }
  const { detections, segmentations } = separateAnnotationsByType([annotation], width, height)
  return detections[0] ?? segmentations[0]
}

/** Request body for the job's bulk annotation endpoint. */
export function buildSavePayload(operations: readonly SaveOperation[]): SavePayload {
  const payload: SavePayload = {}
  for (const { kind, type, annotation, backendId, createKey, target } of operations) {
    const image = (payload[target.serverImageId] ??= {})
    const category = (image[CATEGORY[type]] ??= { created: [], updated: [], deleted: [] })
    if (kind === 'delete') category.deleted.push(backendId!)
    else if (kind === 'update') category.updated.push({ id: backendId, ...serverFormat(annotation!, target) })
    else {
      const row = serverFormat(annotation!, target)
      category.created.push({ ...row, attributes: { ...row.attributes, createKey } })
    }
  }
  return payload
}
