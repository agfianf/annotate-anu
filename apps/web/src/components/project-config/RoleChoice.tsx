import { cn } from '@/lib/utils'
import { ROLES } from './config-logic'

/** The roles with what each may do. */
export function RoleChoice({ legend, value, onChange }: { legend: string; value: string; onChange: (role: string, isByKey: boolean) => void }) {
  return (
    <fieldset>
      <legend className="type-name float-left w-full px-6 pb-2 pt-4 text-gray-900">{legend}</legend>
      {ROLES.map(({ id, label, detail }) => (
        <label key={id} className={cn('clear-both flex cursor-pointer gap-3 border-t border-rule px-6 py-2.5 transition-colors last:border-b', id === value ? 'bg-brand-50' : 'hover:bg-band')}>
          <input type="radio" name="project-role" value={id} checked={id === value} onChange={({ nativeEvent }) => onChange(id, (nativeEvent as MouseEvent).detail === 0)} className="mt-0.5 size-4 shrink-0 accent-brand-600" />
          <span>
            <span className="block text-sm font-medium leading-5 text-gray-900">{label}</span>
            <span className="block text-xs text-gray-600">{detail}</span>
          </span>
        </label>
      ))}
    </fieldset>
  )
}
