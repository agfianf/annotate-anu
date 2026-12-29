/** Brings projects over from a CVAT server: sign in there, choose, check, import. */

import { useNavigate, useSearch } from '@tanstack/react-router'
import { useState } from 'react'
import toast from 'react-hot-toast'
import { EarlierImports } from '@/components/cvat-import/EarlierImports'
import { ImportView } from '@/components/cvat-import/ImportView'
import { ProjectPicker } from '@/components/cvat-import/ProjectPicker'
import { SignInForm } from '@/components/cvat-import/SignInForm'
import { BackLink } from '@/components/ui/BackLink'
import { Button } from '@/components/ui/button'
import { PageBody, PageHeader } from '@/components/ui/PageHeader'
import { getApiErrorMessage } from '@/lib/api-error'
import { cvatImportApi, type CvatImportDetails, type CvatProject, type CvatSignIn } from '@/lib/cvat-import-client'
import { plural } from '@/lib/plural'

export default function CvatImportPage() {
  const navigate = useNavigate()
  const { id } = useSearch({ strict: false }) as { id?: string }
  // Only in memory: nobody finds the password in the browser later
  const [signIn, setSignIn] = useState<CvatSignIn>()
  const [projects, setProjects] = useState<CvatProject[]>()
  const [chosen, setChosen] = useState<ReadonlySet<number>>(new Set())
  const [isStarting, setIsStarting] = useState(false)

  const connect = async (typed: CvatSignIn) => {
    const found = await cvatImportApi.projects(typed)
    setSignIn({ ...typed, address: found.address })
    setProjects(found.projects)
    setChosen(new Set())
  }

  const show = (run: CvatImportDetails) => {
    // After an import the list says about some projects that they are not here
    if (!run.is_check) setProjects(undefined)
    void navigate({ to: '/dashboard/import-cvat', search: { id: run.id } })
  }

  const check = async () => {
    if (!signIn || !projects) return
    setIsStarting(true)
    try {
      show(await cvatImportApi.start({ ...signIn, projects: projects.filter((project) => chosen.has(project.id)).map(({ id, name }) => ({ id, name })), is_check: true }))
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'The check could not be started'))
    } finally {
      setIsStarting(false)
    }
  }

  const images = projects?.reduce((sum, project) => sum + (chosen.has(project.id) ? project.images : 0), 0) ?? 0
  const isChoosing = !id && !!signIn && !!projects
  const back = id ? <BackLink to="/dashboard/import-cvat" search={{}} label="Back to the import" /> : <BackLink to="/dashboard/projects" label="Back to the projects" />

  return (
    <div>
      <PageHeader title="Import from CVAT" small="Projects" back={back}>
        {isChoosing && (
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setSignIn(undefined)
                setProjects(undefined)
              }}
            >
              Other server
            </Button>
            <Button size="sm" disabled={chosen.size === 0} isLoading={isStarting} onClick={() => void check()}>
              {chosen.size === 0 ? 'Check projects' : `Check ${plural(chosen.size, 'project')}`}
            </Button>
          </>
        )}
      </PageHeader>
      <PageBody className="space-y-4">
        {id ? (
          <ImportView key={id} id={id} signIn={signIn} onSignIn={setSignIn} onStarted={show} />
        ) : isChoosing ? (
          <>
            <p className="text-sm text-gray-600" aria-live="polite">
              {chosen.size === 0 ? `Choose what to bring over from ${signIn.address}. A check comes first and stores nothing.` : `${plural(chosen.size, 'project')} with ${plural(images, 'image')} chosen. A check comes first and stores nothing.`}
            </p>
            <ProjectPicker projects={projects} chosen={chosen} onChoose={setChosen} />
          </>
        ) : (
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <section aria-labelledby="cvat-sign-in" className="surface p-5">
              <h2 id="cvat-sign-in" className="text-sm font-semibold text-gray-900">
                Sign in to CVAT
              </h2>
              <p className="mb-4 mt-1 text-sm text-gray-600">For CVAT 1.x. Tasks, jobs, labels, boxes, polygons and pictures come over. Nothing is changed in CVAT, so people can keep working there.</p>
              <SignInForm start={signIn} submitText="Show the projects" onSubmit={connect} />
            </section>
            <EarlierImports />
          </div>
        )}
      </PageBody>
    </div>
  )
}
