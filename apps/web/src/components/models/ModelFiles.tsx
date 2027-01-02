/** YOLO files that this app runs itself. An uploaded file can be used for annotating straight away. */

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import ConfirmationModal from '@/components/ConfirmationModal'
import { ActionsMenu } from '@/components/ui/ActionsMenu'
import { Button } from '@/components/ui/button'
import { buttonVariants } from '@/components/ui/button-variants'
import { Trash2 } from '@/components/ui/icons'
import { PanelStrip, rowClass } from '@/components/ui/Panel'
import { useAuth } from '@/contexts/AuthContext'
import { formatFileSize } from '@/features/file-explorer/utils/format'
import { getApiErrorMessage } from '@/lib/api-error'
import { byomClient } from '@/lib/byom-client'
import { plural } from '@/lib/format'
import { modelEndpointUrl, modelServerClient, type ServerModel } from '@/lib/model-server-client'
import { modelFilesQuery } from '@/lib/queries'
import { cn } from '@/lib/utils'
import type { RegisteredModel } from '@/types/byom'
import { columns, lastCell, middleCell } from './columns'
import { StateDot } from '@/components/ui/StateDot'
import { capabilitiesOf, describeFile, describeTask, isOwnDescription } from './model-words'

type FileInfo = Pick<ServerModel, 'name' | 'task' | 'classes'>

const read = async ({ name, task, classes }: FileInfo) => (task && classes ? { task, classes } : modelServerClient.info(name))

async function register(file: FileInfo): Promise<void> {
  const { name } = file
  const info = await read(file)
  await byomClient.registerModel({
    name,
    endpoint_url: modelEndpointUrl(name),
    description: describeFile(info.task, info.classes),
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
      ...(isOwnDescription(model.description) ? { description: describeFile(task, classes) } : {}),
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
  const files = useQuery(modelFilesQuery)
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
    <section aria-labelledby="model-files">
      <PanelStrip className={columns}>
        <h2 id="model-files" className="type-column text-gray-600">
          YOLO files
        </h2>
      </PanelStrip>

      {files.error ? (
        <div role="status" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-4 sm:px-6">
          <p className="min-w-0 max-w-prose text-sm text-gray-600">The model server does not answer, so files cannot be added or used right now. SAM3 works without it.</p>
          <Button variant="outline" size="sm" onClick={() => void files.refetch()} isLoading={files.isFetching}>
            Try again
          </Button>
        </div>
      ) : files.isPending ? (
        <div role="status" aria-label="Loading the files" className="px-4 py-4 sm:px-6">
          <div className="skeleton h-5 w-56" />
        </div>
      ) : (
        <>
          {files.data.length > 0 && (
            <ul className="border-b border-rule">
              {files.data.map((file) => (
                <li key={file.name} className={cn(rowClass, columns)}>
                  <h3 className="type-name min-w-0 text-gray-900 [overflow-wrap:anywhere]">{file.name}</h3>
                  <div className={middleCell}>
                    {file.task && <p className="text-sm text-gray-900">{describeTask(file.task)}</p>}
                    <p className="type-figure text-gray-600">{[file.classes && plural(file.classes.length, 'class', 'classes'), formatFileSize(file.size_bytes)].filter(Boolean).join(', ')}</p>
                  </div>
                  <div className={middleCell}>{isInUse(file.name) ? <StateDot tone="good">Ready to use</StateDot> : <StateDot tone="quiet">Not in use</StateDot>}</div>
                  {isAdmin && (
                    <div className={lastCell}>
                      {!isInUse(file.name) && (
                        <Button variant="open" size="sm" className="min-w-22" onClick={() => void add(file)} isLoading={adding === file.name} aria-label={`Use ${file.name} for annotating`} title="Use it for annotating">
                          Use
                        </Button>
                      )}
                      <ActionsMenu label={`Actions for ${file.name}`} items={[{ icon: <Trash2 />, name: 'Delete the file', isDanger: true, onClick: () => setToDelete(file.name) }]} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-4 sm:px-6">
            <p className="min-w-0 max-w-prose text-sm text-gray-600">
              {isAdmin
                ? 'This app runs the .pt files of Ultralytics itself, such as yolo11n-seg.pt or weights you trained. Files with custom code are refused, but still only upload files you trust.'
                : 'This app runs the .pt files of Ultralytics itself. Only an admin can add or delete them, or make one ready to use.'}
            </p>
            {isAdmin && (
              <label
                className={cn(
                  buttonVariants({ variant: 'outline', size: 'sm' }),
                  'relative has-focus-visible:ring-2 has-focus-visible:ring-ring has-focus-visible:ring-offset-2',
                  percent === null ? 'cursor-pointer' : 'pointer-events-none font-normal tabular-nums'
                )}
              >
                <span aria-live="polite">{percent === null ? 'Upload a .pt file' : percent < 100 ? `Uploading, ${percent}%` : 'Reading the model'}</span>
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
          </div>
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
