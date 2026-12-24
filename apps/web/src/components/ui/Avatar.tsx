import { cn } from '@/lib/utils'

const initials = (name: string) => {
  const words = name.trim().split(/[\s._-]+/).filter(Boolean)
  return (words.length > 1 ? words[0][0] + words[words.length - 1][0] : (words[0] ?? '?').slice(0, 2)).toUpperCase()
}

/** The initials of a person in a circle. Put the name next to it, or pass `isNamed` where there is no room for it. */
export function Avatar({ name, isNamed, className }: { name: string; isNamed?: boolean; className?: string }) {
  return (
    <span
      {...(isNamed ? { role: 'img', 'aria-label': name, title: name } : { 'aria-hidden': true })}
      className={cn('inline-flex size-6 shrink-0 select-none items-center justify-center rounded-full bg-brand-100 text-[10px] font-semibold text-brand-800', className)}
    >
      {initials(name)}
    </span>
  )
}
