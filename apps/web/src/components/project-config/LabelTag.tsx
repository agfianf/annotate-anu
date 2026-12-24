import { SoftTag } from '@/components/ui/SoftTag'
import { cn } from '@/lib/utils'

/** A label as large as the text around it. */
export const LabelTag = ({ className, ...tag }: { name: string; color: string; title?: string; className?: string }) => (
  <SoftTag {...tag} className={cn('h-[26px] gap-[7px] rounded-[5px] px-2.5 text-sm [&>span:first-child]:size-[9px] [&>span:last-child]:leading-5', className)} />
)
