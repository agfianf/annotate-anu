import type { CSSProperties } from 'react'
import { cn } from '@/lib/utils'
import { shapeOf } from './shape'

/** A small abstract shape that tells projects apart, in place of their pictures. It turns slowly, and a little further when the `group` around it is pointed at. */
export function ProjectShape({ id, isArchived, className }: { id: number; isArchived?: boolean; className?: string }) {
  const { planes, duration, isReversed } = shapeOf(id)
  return (
    <span
      aria-hidden="true"
      style={{ '--turn': `${duration}s`, '--way': isReversed ? 'reverse' : 'normal' } as CSSProperties}
      className={cn('project-shape size-12 rounded-md', isArchived && 'opacity-60 grayscale', className)}
    >
      <span>
        {planes.map(({ outline, color, opacity, origin, angle }) => (
          <i key={outline} style={{ clipPath: outline, backgroundColor: color, opacity, transformOrigin: origin, rotate: `${angle}deg` }} />
        ))}
      </span>
    </span>
  )
}
