import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Preview } from '@/components/ui/Preview'
import { previewsQuery } from '@/lib/previews'
import { cn } from '@/lib/utils'
import { ROW_PICTURES } from './task-list'

interface TaskPicturesProps {
  taskId: number
  /** The tasks to ask for in the same request, this one among them. */
  batch: number[]
  count?: number
  /** The size of one picture. */
  className?: string
}

/** A few tiny pictures of a task, asked for when they come near the window. Missing ones keep their room, so that the names stay in line. */
export function TaskPictures({ taskId, batch, count = ROW_PICTURES, className }: TaskPicturesProps) {
  const strip = useRef<HTMLSpanElement>(null)
  const [isNear, setIsNear] = useState(false)
  const { data, isError } = useQuery({ ...previewsQuery('tasks', batch, ROW_PICTURES), enabled: isNear })

  useEffect(() => {
    if (isNear || !strip.current) return
    const observer = new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && setIsNear(true), { rootMargin: '300px' })
    observer.observe(strip.current)
    return () => observer.disconnect()
  }, [isNear])

  const pictures = data?.[taskId] ?? []
  return (
    <span ref={strip} aria-hidden="true" className="flex shrink-0 gap-[3px]">
      {Array.from({ length: count }, (_, index) => (
        <Preview
          key={index}
          size="1x"
          isPlain
          picture={data || isError || !isNear ? (pictures[index] ?? null) : undefined}
          className={cn('h-[42px] w-[54px] rounded-[3px]', (data || isError) && !pictures[index] && 'invisible', className)}
        />
      ))}
    </span>
  )
}
