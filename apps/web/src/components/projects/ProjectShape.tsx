import type { CSSProperties } from 'react'
import { cn } from '@/lib/utils'
import { shapeOf } from './shape'

/** A small abstract picture that tells projects apart, in place of their photos. A part of it moves slowly, and it grows a little when the `group` around it is pointed at. */
export function ProjectShape({ id, isArchived, className }: { id: number; isArchived?: boolean; className?: string }) {
  const { ground, back, front, motion, duration, isReversed } = shapeOf(id)
  return (
    <span
      aria-hidden="true"
      style={{ backgroundColor: ground, '--time': `${duration}s`, '--way': isReversed ? 'reverse' : 'normal' } as CSSProperties}
      className={cn('project-shape size-12 rounded-xl', isArchived && 'opacity-60 grayscale', className)}
    >
      <span>
        {/* Both come from shape.ts alone, never from what somebody typed */}
        <svg viewBox="0 0 48 48" dangerouslySetInnerHTML={{ __html: back }} />
        <svg viewBox="0 0 48 48" data-motion={motion} dangerouslySetInnerHTML={{ __html: front }} />
      </span>
    </span>
  )
}
