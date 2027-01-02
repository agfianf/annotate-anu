import { Fragment, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Floating } from '@/components/ui/Floating'
import { Check, MoreVertical } from '@/components/ui/icons'
import { actionClass } from '@/components/ui/dropdown-class'
import { onMenuKeyDown } from '@/hooks/usePopover'

export interface ActionItem {
  icon?: ReactNode
  name: string
  isDanger?: boolean
  /** Why it cannot be used now. */
  blocked?: string
  /** For one of several, such as the split of a task: whether it is the one. */
  isChosen?: boolean
  onClick: () => void
}

/** Actions that belong together, with a line around them. */
export interface ActionGroup {
  title?: string
  items: ActionItem[]
}

interface ActionsMenuProps {
  /** What the button says to a screen reader, such as “Actions for job #12”. */
  label: string
  /** What is shown at the pointer. */
  title?: string
  items: readonly (ActionItem | ActionGroup)[]
  className?: string
}

/** What can be done with one thing, behind three dots. There is no button without anything to choose. */
export function ActionsMenu({ label, title = 'More', items, className }: ActionsMenuProps) {
  const button = useRef<HTMLButtonElement>(null)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  if (items.length === 0) return null
  return (
    <>
      <Button ref={button} variant="ghost" size="icon" className={cn('rounded-none', className)} aria-label={label} title={title} aria-haspopup="menu" aria-expanded={anchor !== null} onClick={() => setAnchor(anchor ? null : button.current)}>
        <MoreVertical />
      </Button>
      {anchor && <Menu label={label} items={items} anchor={anchor} onClose={() => setAnchor(null)} />}
    </>
  )
}

/** Loose items next to each other become a group. What cannot be undone gets one of its own at the end. */
function groupsOf(items: ActionsMenuProps['items']): ActionGroup[] {
  const groups: ActionGroup[] = []
  let loose: ActionItem[] | undefined
  for (const item of items) {
    if ('items' in item) {
      if (item.items.length > 0) groups.push(item)
      loose = undefined
      continue
    }
    if (!loose || (item.isDanger && !loose.at(-1)?.isDanger)) groups.push({ items: (loose = []) })
    loose.push(item)
  }
  return groups
}

function Menu({ label, items, anchor, onClose }: { label: string; items: ActionsMenuProps['items']; anchor: HTMLElement; onClose: () => void }) {
  return (
    <Floating anchor={anchor} onClose={onClose} align="end" most={480} role="menu" aria-label={label} onKeyDown={onMenuKeyDown} className="min-w-48 overflow-y-auto py-1">
      {groupsOf(items).map(({ title, items: group }, at) => (
        <Fragment key={at}>
          {at > 0 && <div role="separator" className="my-1 shrink-0 border-t border-rule" />}
          <div role="group" aria-label={title}>
            {title && <p aria-hidden="true" className="type-column px-3 pb-1 pt-1.5 text-gray-600">{title}</p>}
            {group.map(({ icon, name, isDanger, blocked, isChosen, onClick }) => (
              <button
                key={name}
                type="button"
                role={isChosen === undefined ? 'menuitem' : 'menuitemradio'}
                aria-checked={isChosen}
                aria-disabled={blocked ? true : undefined}
                title={blocked}
                onClick={() => {
                  if (blocked) return
                  onClose()
                  onClick()
                }}
                className={actionClass({ isDanger, isBlocked: !!blocked, isChosen })}
              >
                {icon}
                <span className="min-w-0 flex-1 truncate">{name}</span>
                {isChosen && <Check className="text-brand-600" />}
              </button>
            ))}
          </div>
        </Fragment>
      ))}
    </Floating>
  )
}
