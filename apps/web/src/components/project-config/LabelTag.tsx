import { SoftTag } from '@/components/ui/SoftTag'
import { cn } from '@/lib/utils'

/** A label as large as the text around it. */
export const LabelTag = ({ className, ...tag }: { name: string; color: string; title?: string; className?: string }) => (
  <SoftTag {...tag} className={cn('h-6 gap-2 px-2 font-sans text-sm [&>span:first-child]:size-2 [&>span:last-child]:leading-5', className)} />
)
