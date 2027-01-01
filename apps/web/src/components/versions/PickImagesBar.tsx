import { useNavigate, useSearch } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { Layers } from '@/components/ui/icons'
import { FIRST_RULES, versionDrafts } from '@/lib/dataset-versions'
import type { VersionScope } from '@/lib/dataset-versions-client'
import { plural } from '@/lib/format'

interface PickImagesBarProps {
  projectId: string
  /** How many are selected, or else match the filter. */
  count: number
  scope: VersionScope
  /** The filter is still being looked up. */
  isPending: boolean
}

/** Above the gallery while somebody chooses there which images go into a version. */
export function PickImagesBar({ projectId, count, scope, isPending }: PickImagesBarProps) {
  const navigate = useNavigate()
  const { view } = useSearch({ strict: false }) as { view?: string }
  const back = () => void navigate({ to: '/dashboard/projects/$projectId', params: { projectId }, search: { tab: 'versions', version: 'new' } })
  const use = () => {
    const { rules = FIRST_RULES, note = '' } = versionDrafts.get(Number(projectId)) ?? {}
    versionDrafts.set(Number(projectId), { rules: { ...rules, which: 'chosen', scope }, note, view })
    back()
  }
  return (
    <div role="region" aria-label="Images for a version" className="flex min-h-[52px] flex-wrap items-center gap-x-3 gap-y-2 rounded-(--kept-xl,2px) bg-brand-50 px-3 py-2 ring-1 ring-brand-200">
      <Layers className="size-4 shrink-0 text-brand-700" />
      <p className="min-w-0 flex-1 text-sm text-gray-900"><span className="font-semibold">Choose what goes into the version.</span> Filter the images or select some of them.</p>
      <span className="flex gap-2">
        <Button variant="outline" className="h-9 px-[13px]" onClick={back}>Back</Button>
        <Button className="h-9 px-[13px]" disabled={count === 0 || isPending} onClick={use}>Use {plural(count, 'image')}</Button>
      </span>
    </div>
  )
}
