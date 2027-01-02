import { Avatar } from '@/components/ui/Avatar'
import type { Option } from '@/lib/options'

/** A person as a row of a list, with who is signed in marked as “you”. */
export const personOption = (id: string, name: string, userId?: string): Option => ({ value: id, name: id === userId ? `${name} (you)` : name, mark: <Avatar name={name} /> })
