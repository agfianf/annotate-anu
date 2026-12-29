import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Image } from '@/components/ui/icons'
import { Preview } from '@/components/ui/Preview'
import { previewsQuery } from '@/lib/previews'
import { cn } from '@/lib/utils'
import { ROW_PICTURES } from './task-list'

interface TaskPictureProps {
  taskId: number
  /** The tasks to ask for in the same request, this one among them. Without it the server has no pictures. */
  batch?: number[]
  className?: string
}

/** One picture of a task, asked for when it comes near the window. */
export function TaskPicture({ taskId, batch, className }: TaskPictureProps) {
  const box = useRef<HTMLSpanElement>(null)
  const [isNear, setIsNear] = useState(false)
  const { data, isError } = useQuery({ ...previewsQuery('tasks', batch ?? [], ROW_PICTURES), enabled: isNear && !!batch })

  useEffect(() => {
    if (isNear || !box.current) return
    const observer = new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && setIsNear(true), { rootMargin: '300px' })
    observer.observe(box.current)
    return () => observer.disconnect()
  }, [isNear])

  const picture = data?.[taskId]?.[0]
  const isEmpty = !picture && (!batch || !!data || isError)
  return (
    <span ref={box} aria-hidden="true" className={cn('block shrink-0 overflow-hidden rounded-lg', className)}>
      {isEmpty ? (
        <span className="flex size-full items-center justify-center bg-gray-100 text-gray-400">
          <Image className="size-6" />
        </span>
      ) : (
        <Preview size="1x" isPlain picture={picture} className="size-full" />
      )}
    </span>
  )
}
