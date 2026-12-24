import { cn } from '@/lib/utils'
import { ROLES } from './config-logic'

/** The roles with what each may do. */
export function RoleChoice({ legend, value, onChange }: { legend: string; value: string; onChange: (role: string, isByKey: boolean) => void }) {
  return (
    <fieldset className="px-3 py-3.5">
      <legend className="float-left w-full px-1.5 pb-2 text-[13px] font-semibold leading-5 text-gray-900">{legend}</legend>
      {ROLES.map(({ id, label, detail }) => (
        <label key={id} className={cn('clear-both flex cursor-pointer gap-[11px] rounded-lg px-[11px] py-[9px]', id === value ? 'bg-brand-50' : 'hover:bg-gray-50')}>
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
