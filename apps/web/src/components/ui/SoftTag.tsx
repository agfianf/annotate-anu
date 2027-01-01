import { softColors } from '@/lib/colors'
import { cn } from '@/lib/utils'

interface SoftTagProps {
  name: string
  color: string
  title?: string
  className?: string
}

/** A label or a tag: a soft ground, text of the same hue, and a small square in the colour itself. */
export function SoftTag({ name, color, title, className }: SoftTagProps) {
  const { ground, text } = softColors(color)
  return (
    <span title={title} style={{ backgroundColor: ground, color: text }} className={cn('inline-flex h-5 max-w-full items-center gap-1.5 rounded-(--kept-sm,2px) px-1.5 text-[11px] font-medium leading-none', className)}>
      <span aria-hidden="true" className="size-[7px] shrink-0 rounded-[2px]" style={{ backgroundColor: color }} />
      <span className="truncate leading-4">{name}</span>
    </span>
  )
}
