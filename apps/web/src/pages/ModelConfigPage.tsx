/** The models people can use next to SAM3: files run by this app, and models on other servers. */

import { useState } from 'react'
import toast from 'react-hot-toast'
import ConfirmationModal from '@/components/ConfirmationModal'
import { ModelFiles } from '@/components/models/ModelFiles'
import { columns } from '@/components/models/columns'
import { BuiltInRow, ModelRow } from '@/components/models/ModelRow'
import { RegisterModelDialog } from '@/components/models/RegisterModelDialog'
import { Button } from '@/components/ui/button'
import { Plus } from '@/components/ui/icons'
import { PageHeader } from '@/components/ui/PageHeader'
import { ErrorState } from '@/components/ui/PageState'
import { PanelStrip } from '@/components/ui/Panel'
import { useAuth } from '@/contexts/AuthContext'
import { useModelRegistry } from '@/hooks/useModelRegistry'
import { usePageTitle } from '@/hooks/usePageTitle'
import { getApiErrorMessage } from '@/lib/api-error'
import { byomClient } from '@/lib/byom-client'
import type { RegisteredModel } from '@/types/byom'

export default function ModelConfigPage() {
  usePageTitle('Models')
  // All projects share the models
  const isAdmin = useAuth().user?.role === 'admin'
  const { registeredModels, refreshModels, loading, error } = useModelRegistry()
  const [isRegistering, setIsRegistering] = useState(false)
  /** The number makes each opening start from what is stored. */
  const [editing, setEditing] = useState<{ model: RegisteredModel; isOpen: boolean; number: number } | null>(null)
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
      <PageHeader title="Models">
        {isAdmin && (
          <Button size="sm" onClick={() => setIsRegistering(true)}>
            <Plus />
            Register model
          </Button>
        )}
      </PageHeader>
      <div className="page-sheet divide-y divide-rule border-b border-rule">
        <section aria-labelledby="registered-models">
          <PanelStrip className={columns}>
            <h2 id="registered-models" className="type-column text-gray-600">
              Models
            </h2>
            <span aria-hidden="true" className="type-column text-gray-600 max-md:hidden">
              What it does
            </span>
            <span aria-hidden="true" className="type-column text-gray-600 max-md:hidden">
              Status
            </span>
          </PanelStrip>
          <ul>
            <BuiltInRow />
            {registeredModels.map((model) => (
              <ModelRow
                key={model.id}
                model={model}
                isChecking={checking === model.id}
                problem={problems[model.id]}
                onCheck={() => check(model)}
                onEdit={isAdmin ? () => setEditing((last) => ({ model, isOpen: true, number: (last?.number ?? 0) + 1 })) : undefined}
                onDelete={isAdmin ? () => setModelToDelete(model) : undefined}
              />
            ))}
          </ul>
          {loading ? (
            <div role="status" aria-label="Loading models" className="space-y-3 border-t border-rule px-4 py-4 sm:px-6">
              <div className="skeleton h-5 w-56" />
              <div className="skeleton h-5 w-40" />
            </div>
          ) : error ? (
            <ErrorState title="Could not load the models" error={new Error(error)} onRetry={refreshModels} className="border-t border-rule" />
          ) : (
            registeredModels.length === 0 && (
              <p className="border-t border-rule px-4 py-4 text-sm text-gray-600 sm:px-6">
                {isAdmin ? 'Register a model that runs on a server, or upload a YOLO file below.' : 'An admin can add more models.'}
              </p>
            )
          )}
        </section>

        <ModelFiles registered={registeredModels} onRegistered={refreshModels} />
      </div>

      <RegisterModelDialog
        isOpen={isRegistering}
        onClose={() => setIsRegistering(false)}
        onSaved={(model) => {
          setIsRegistering(false)
          // Whether it answers is the next thing anyone wants to know.
          void check(model)
        }}
      />
      {editing && (
        <RegisterModelDialog
          key={editing.number}
          model={editing.model}
          isOpen={editing.isOpen}
          onClose={() => setEditing({ ...editing, isOpen: false })}
          onSaved={(model, isOtherServer) => {
            setEditing({ ...editing, isOpen: false })
            void (isOtherServer ? check(model) : refreshModels())
          }}
        />
      )}
      <ConfirmationModal
        isOpen={modelToDelete !== null}
        onClose={() => setModelToDelete(null)}
        onConfirm={() => (modelToDelete ? remove(modelToDelete) : undefined)}
        title={`Delete ${modelToDelete?.name ?? 'model'}?`}
        message="Projects that use this model lose it. Annotations it made stay."
        confirmText="Delete model"
        isDangerous
      />
    </div>
  )
}
