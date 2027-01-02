import toast from 'react-hot-toast'
import { Copy } from '@/components/ui/icons'
import { copyText } from '@/lib/clipboard'
import { cn } from '@/lib/utils'

interface CodeBlockProps {
  name: string
  /** Missing for what nobody would copy. */
  canCopy?: boolean
  /** For prose, which has long lines. */
  wraps?: boolean
  children: string
}

/** Text for a machine, under a strip with its name. */
export function CodeBlock({ name, canCopy, wraps, children }: CodeBlockProps) {
  const copy = () => void copyText(children).then(() => toast.success(`${name} copied`), () => toast.error('Could not copy. Select the text and copy it yourself.'))
  return (
    <div className="border border-rule">
      <div className="flex h-8 items-center justify-between border-b border-rule bg-band pl-3">
        <span className="type-column text-gray-600">{name}</span>
        {canCopy && (
          <button type="button" onClick={copy} aria-label={`Copy: ${name}`} className="flex h-full items-center gap-1.5 px-3 text-xs font-medium text-brand-700 hover:underline focus-visible:-outline-offset-2">
            <Copy className="size-3.5" />
            Copy
          </button>
        )}
      </div>
      <pre tabIndex={0} aria-label={name} className={cn('max-h-80 overflow-auto bg-white p-3 font-mono text-xs leading-5 text-gray-900 focus-visible:-outline-offset-2', wraps && 'whitespace-pre-wrap [overflow-wrap:anywhere]')}>{children}</pre>
    </div>
  )
}
