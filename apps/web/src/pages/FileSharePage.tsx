import { PageHeader } from '@/components/ui/PageHeader'
import { FileExplorer } from '@/features/file-explorer'

export default function FileSharePage() {
  return (
    <div>
      <PageHeader title="File Share" description="The images on the server. Tasks are made from these files." />
      <div className="h-[calc(100dvh-11rem)] min-h-96">
        <FileExplorer />
      </div>
    </div>
  )
}
