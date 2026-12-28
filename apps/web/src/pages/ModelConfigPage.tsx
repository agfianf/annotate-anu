/** The models people can use next to SAM3: files run by this app, and models on other servers. */

import { useState } from 'react'
import toast from 'react-hot-toast'
import ConfirmationModal from '@/components/ConfirmationModal'
import { ModelFiles } from '@/components/models/ModelFiles'
import { ModelRow } from '@/components/models/ModelRow'
import { RegisterModelDialog } from '@/components/models/RegisterModelDialog'
import { Button } from '@/components/ui/button'
import { Cpu, Plus } from '@/components/ui/icons'
import { PageBody, PageHeader } from '@/components/ui/PageHeader'
import { EmptyState, ErrorState } from '@/components/ui/PageState'
import { useAuth } from '@/contexts/AuthContext'
import { useModelRegistry } from '@/hooks/useModelRegistry'
import { getApiErrorMessage } from '@/lib/api-error'
import { byomClient } from '@/lib/byom-client'
import type { RegisteredModel } from '@/types/byom'

export default function ModelConfigPage() {
  // All projects share the models
  const isAdmin = useAuth().user?.role === 'admin'
  const { registeredModels, refreshModels, loading, error } = useModelRegistry()
  const [isRegistering, setIsRegistering] = useState(false)
  /** Then the page itself offers to register the first one. */
  const isEmpty = !loading && !error && registeredModels.length === 0
  const [modelToDelete, setModelToDelete] = useState<RegisteredModel | null>(null)
  const [checking, setChecking] = useState<string | null>(null)
  const [problems, setProblems] = useState<Record<string, string>>({})

  const check = async ({ id, name }: RegisteredModel) => {
    setChecking(id)
    try {
      const result = await byomClient.checkHealth(id)
      setProblems((previous) => ({ ...previous, [id]: result.is_healthy ? '' : (result.status_message ?? '') }))
      if (result.is_healthy) toast.success(`${name} answers${result.response_time_ms ? ` in ${result.response_time_ms.toFixed(0)} ms` : ''}`)
      else toast.error(`${name} does not answer`)
      await refreshModels()
    } catch (failure) {
      toast.error(getApiErrorMessage(failure, `${name} could not be checked`))
    } finally {
      setChecking(null)
    }
  }

  const remove = async (model: RegisteredModel) => {
    try {
      await byomClient.deleteModel(model.id)
      toast.success(`${model.name} is deleted`)
      await refreshModels()
    } catch (failure) {
      toast.error(getApiErrorMessage(failure, `${model.name} could not be deleted`))
      throw failure
    }
  }

  return (
    <div>
      <PageHeader
        title="Models"
        description="Models that help with annotating, next to the built-in SAM3."
      >
        {isAdmin && !isEmpty && (
          <Button size="sm" onClick={() => setIsRegistering(true)}>
            <Plus />
            Register model
          </Button>
        )}
      </PageHeader>
      <PageBody className="max-w-5xl space-y-4">

      <section aria-labelledby="registered-models" className="surface overflow-hidden">
        <h2 id="registered-models" className="border-b border-gray-200 px-4 py-3 text-sm font-semibold text-gray-900">
          Registered models
        </h2>
        {registeredModels.length > 0 ? (
          <ul className="divide-y divide-gray-200">
            {registeredModels.map((model) => (
              <ModelRow
                key={model.id}
                model={model}
                isChecking={checking === model.id}
                problem={problems[model.id]}
                onCheck={() => check(model)}
                onDelete={isAdmin ? () => setModelToDelete(model) : undefined}
              />
            ))}
          </ul>
        ) : loading ? (
          <div role="status" aria-label="Loading models" className="space-y-3 p-5">
            <div className="skeleton h-14" />
            <div className="skeleton h-14" />
          </div>
        ) : error ? (
          <ErrorState title="Could not load the models" error={new Error(error)} onRetry={refreshModels} />
        ) : (
          <EmptyState icon={Cpu} title="No model registered yet" action={isAdmin && <Button onClick={() => setIsRegistering(true)}><Plus />Register model</Button>}>
            {isAdmin ? 'Add a model that runs on a server, or upload a YOLO file below. SAM3 works without either.' : 'An admin can add one. SAM3 works without it.'}
          </EmptyState>
        )}
      </section>

      <ModelFiles registered={registeredModels} onRegistered={refreshModels} />

      <RegisterModelDialog
        isOpen={isRegistering}
        onClose={() => setIsRegistering(false)}
        onRegistered={(model) => {
          setIsRegistering(false)
          // Whether it answers is the next thing anyone wants to know.
          void check(model)
        }}
      />
      <ConfirmationModal
        isOpen={modelToDelete !== null}
        onClose={() => setModelToDelete(null)}
        onConfirm={() => (modelToDelete ? remove(modelToDelete) : undefined)}
        title={`Delete ${modelToDelete?.name ?? 'model'}?`}
        message="Projects that use this model lose it. Annotations it made stay."
        confirmText="Delete model"
        isDangerous
      />
      </PageBody>
    </div>
  )
}
