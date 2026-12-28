/** YOLO files that this app runs itself. An uploaded file can be used for annotating straight away. */

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import ConfirmationModal from '@/components/ConfirmationModal'
import { Button } from '@/components/ui/button'
import { CheckCircle2, Loader2, Trash2, Upload } from '@/components/ui/icons'
import { ErrorState } from '@/components/ui/PageState'
import { useAuth } from '@/contexts/AuthContext'
import { getApiErrorMessage } from '@/lib/api-error'
import { byomClient } from '@/lib/byom-client'
import { modelEndpointUrl, modelServerClient, type ServerModel } from '@/lib/model-server-client'
import { cn } from '@/lib/utils'
import type { OutputType, RegisteredModel } from '@/types/byom'

/** What a file can do follows from the kind of network in it. */
const TASKS: Record<string, string> = {
  detect: 'Finds objects as boxes',
  segment: 'Finds objects with their outline',
  classify: 'Sorts whole images into classes',
  obb: 'Finds objects as turned boxes',
  pose: 'Finds objects as boxes, without their keypoints',
}

function capabilitiesOf(task: string, classes: string[]) {
  const isClassifier = task === 'classify'
  return {
    supports_text_prompt: false,
    supports_bbox_prompt: false,
    supports_auto_detect: !isClassifier,
    supports_class_filter: !isClassifier,
    supports_classification: isClassifier,
    output_types: (task === 'segment' || task === 'obb' ? ['polygon', 'bbox'] : ['bbox']) as OutputType[],
    classes,
  }
}

type FileInfo = Pick<ServerModel, 'name' | 'task' | 'classes'>

const describe = (task: string, classes: string[]) => `${TASKS[task] ?? task}, ${classes.length} classes`
/** Written by this page, now or before, rather than by a person. */
const isOwnDescription = (description?: string | null) => !description || /\d+ classes\)?$/.test(description)

const read = async ({ name, task, classes }: FileInfo) => (task && classes ? { task, classes } : modelServerClient.info(name))

async function register(file: FileInfo): Promise<void> {
  const { name } = file
  const info = await read(file)
  await byomClient.registerModel({
    name,
    endpoint_url: modelEndpointUrl(name),
    description: describe(info.task, info.classes),
    capabilities: capabilitiesOf(info.task, info.classes),
    endpoint_config: {
      inference_path: '/inference',
      response_mapping: {
        boxes_field: 'boxes',
        scores_field: 'scores',
        masks_field: 'masks',
        labels_field: 'labels',
        num_objects_field: 'num_objects',
      },
    },
  })
}

/** A new file under the same name can have other classes, or do something else altogether. */
async function updateRegistered(models: RegisteredModel[], file: FileInfo): Promise<void> {
  const { task, classes } = await read(file)
  for (const model of models) {
    await byomClient.updateModel(model.id, {
      capabilities: { ...model.capabilities, ...capabilitiesOf(task, classes) },
      ...(isOwnDescription(model.description) ? { description: describe(task, classes) } : {}),
    })
  }
}

interface ModelFilesProps {
  registered: RegisteredModel[]
  onRegistered: () => void
}

export function ModelFiles({ registered, onRegistered }: ModelFilesProps) {
  // All projects share the files and the registered models
  const isAdmin = useAuth().user?.role === 'admin'
  const files = useQuery({ queryKey: ['model-files'], queryFn: () => modelServerClient.listModels(), retry: false })
  const [percent, setPercent] = useState<number | null>(null)
  const [adding, setAdding] = useState<string | null>(null)
  const [toDelete, setToDelete] = useState<string | null>(null)
  const modelsOn = (name: string) => registered.filter((model) => model.endpoint_url === modelEndpointUrl(name))
  const isInUse = (name: string) => modelsOn(name).length > 0

  const add = async (file: FileInfo) => {
    setAdding(file.name)
    try {
      await register(file)
      toast.success(`${file.name} is ready. Choose it at the top of the annotation page.`)
      onRegistered()
    } catch (error) {
      toast.error(getApiErrorMessage(error, `${file.name} could not be registered`))
    } finally {
      setAdding(null)
    }
  }

  const replace = async (file: FileInfo) => {
    try {
      await updateRegistered(modelsOn(file.name), file)
      toast.success(`${file.name} is replaced`)
    } catch (error) {
      toast.error(getApiErrorMessage(error, `${file.name} is replaced, but its classes could not be updated. Upload it again.`))
    }
    onRegistered()
  }

  const upload = async (file: File) => {
    setPercent(0)
    try {
      const uploaded = await modelServerClient.uploadModel(file, setPercent)
      void files.refetch()
      if (isInUse(uploaded.name)) await replace(uploaded)
      else await add(uploaded)
    } catch (error) {
      toast.error(getApiErrorMessage(error, `${file.name} could not be uploaded`))
    } finally {
      setPercent(null)
    }
  }

  const remove = async (name: string) => {
    try {
      await modelServerClient.deleteModel(name)
      toast.success(`${name} is deleted`)
      void files.refetch()
    } catch (error) {
      toast.error(getApiErrorMessage(error, `${name} could not be deleted`))
      throw error
    }
  }

  return (
    <section aria-labelledby="model-files" className="surface p-4">
      <h2 id="model-files" className="text-sm font-semibold text-gray-900">Your YOLO files</h2>
      <p className="mb-4 mt-0.5 text-sm text-gray-600">
        This app runs Ultralytics <code>.pt</code> files itself.{' '}
        {isAdmin ? 'Files with custom code inside are refused, but still only upload files you trust.' : 'Only an admin can add or delete them, or make one ready to use.'}
      </p>

      {files.error ? (
        <ErrorState
          title="The model server does not answer"
          error={files.error}
          onRetry={() => void files.refetch()}
          isRetrying={files.isFetching}
        />
      ) : (
        <>
          {isAdmin && (
            <label
              className={cn(
                'flex flex-col items-center gap-1 rounded-xl border-2 border-dashed border-gray-300 p-6 text-center transition-colors focus-within:border-brand-600',
                percent === null ? 'cursor-pointer hover:border-brand-600 hover:bg-brand-50' : 'bg-gray-50'
              )}
            >
              {percent === null ? <Upload className="h-6 w-6 text-gray-500" /> : <Loader2 className="h-6 w-6 animate-spin text-brand-700" />}
              <span className="text-sm font-medium text-gray-900" aria-live="polite">
                {percent === null ? 'Upload a .pt file' : percent < 100 ? `Uploading, ${percent}%` : 'Reading the model'}
              </span>
              <span className="text-xs text-gray-600">For example yolo11n-seg.pt, or weights you trained</span>
              <input
                type="file"
                accept=".pt"
                className="sr-only"
                disabled={percent !== null}
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ''
                  if (file) void upload(file)
                }}
              />
            </label>
          )}

          {files.isPending ? (
            <div role="status" aria-label="Loading the files" className="skeleton mt-4 h-16" />
          ) : (
            files.data.length > 0 && (
              <ul className="mt-4 divide-y divide-gray-200">
                {files.data.map((file) => (
                  <li key={file.name} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 last:pb-0">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-gray-900">{file.name}</p>
                      <p className="text-sm text-gray-600">
                        {[
                          file.task && (TASKS[file.task] ?? file.task),
                          file.classes && `${file.classes.length} classes`,
                          `${(file.size_bytes / 1024 / 1024).toFixed(1)} MB`,
                        ].filter(Boolean).join(', ')}
                      </p>
                    </div>
                    {isInUse(file.name) ? (
                      <span className="flex items-center gap-1.5 text-sm text-success-800">
                        <CheckCircle2 className="h-4 w-4" />
                        Ready to use
                      </span>
                    ) : isAdmin && (
                      <Button variant="outline" size="sm" onClick={() => void add(file)} isLoading={adding === file.name}>
                        Use for annotating
                      </Button>
                    )}
                    {isAdmin && (
                      <Button variant="ghost" size="icon" className="hover:bg-red-50 hover:text-red-700" onClick={() => setToDelete(file.name)} aria-label={`Delete the file ${file.name}`} title={`Delete the file ${file.name}`}>
                        <Trash2 />
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )
          )}
        </>
      )}

      <ConfirmationModal
        isOpen={toDelete !== null}
        onClose={() => setToDelete(null)}
        onConfirm={() => (toDelete ? remove(toDelete) : undefined)}
        title={`Delete the file ${toDelete ?? ''}?`}
        message={toDelete && isInUse(toDelete) ? 'A registered model runs on this file and stops working. Annotations it made stay.' : 'Annotations it made stay.'}
        confirmText="Delete file"
        isDangerous
      />
    </section>
  )
}
