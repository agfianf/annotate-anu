import { Link } from '@tanstack/react-router'
import { useProjectRoles } from '@/hooks/useProjectRoles'

interface ProjectSettingsLineProps {
  projectId: number
  modelId: string
  /** What the project says, in a few words. */
  children: string
}

/** In the panel of a tool: what the project says about the model, and the way there for those who may change it. */
export function ProjectSettingsLine({ projectId, modelId, children }: ProjectSettingsLineProps) {
  const role = useProjectRoles([projectId]).get(projectId)
  const canChange = role === 'owner' || role === 'maintainer'
  return (
    <div className="border-t border-rule pt-4 text-sm text-gray-700">
      <p>{children}</p>
      <p className="mt-0.5 text-xs text-gray-600">
        Set for the whole project.{' '}
        {canChange ? (
          <Link to="/dashboard/projects/$projectId" params={{ projectId: String(projectId) }} search={{ tab: 'configuration', part: 'models', item: modelId }} className="font-medium text-brand-700 hover:underline">
            Change it
          </Link>
        ) : 'A maintainer can change it.'}
      </p>
    </div>
  )
}
