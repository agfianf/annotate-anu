import { softColors } from '@/lib/colors'
import { cn } from '@/lib/utils'

interface SoftTagProps {
  name: string
  color: string
  title?: string
  /** Without the square, where room is short, such as on an image. The ground still shows the colour. */
  isPlain?: boolean
  className?: string
}

/** A label or a tag: a soft ground, text of the same hue, and a small square in the colour itself. */
export function SoftTag({ name, color, title, isPlain = false, className }: SoftTagProps) {
  const { ground, text } = softColors(color)
  return (
    <span title={title} style={{ backgroundColor: ground, color: text }} className={cn('inline-flex h-5 max-w-full items-center gap-1.5 rounded-xs text-[11px] font-medium leading-none', isPlain ? 'px-1' : 'px-1.5', className)}>
      {!isPlain && <span aria-hidden="true" className="size-[7px] shrink-0 rounded-[2px]" style={{ backgroundColor: color }} />}
      <span className="truncate leading-4">{name}</span>
    </span>
  )
}
