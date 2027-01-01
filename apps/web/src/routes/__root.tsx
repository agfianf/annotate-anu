/**
 * Root Route and Route Tree
 * Defines all routes using TanStack Router code-based routing
 */

import {
  createRootRouteWithContext,
  createRoute,
  lazyRouteComponent,
  Outlet,
  redirect,
} from '@tanstack/react-router'
import { NotFoundPage, PageError, PageLoading } from '../components/RouteFallbacks'
import { RootLayout } from '../components/RootLayout'
import { z } from 'zod'
import { exploreViewSearchSchema } from '../hooks/useExploreUrlSync'
import type { QueryClient } from '@tanstack/react-query'
import { getAccessToken, getStoredUser, type User } from '../lib/api-client'
import { prefetchJob } from '../lib/prefetch-job'
import { projectOverviewQuery } from '../lib/previews'
import { outdateSets, prefetchSet } from '../lib/set-queries'
import { invalidateWork, jobsQuery, modelFilesQuery, modelsQuery, myWorkQuery, projectQuery, projectsQuery, reviewsQuery, storageQuery, taskQuery, tasksQuery, usersQuery } from '../lib/queries'
import { directoryQuery } from '../features/file-explorer/hooks/useFileTree'
import { safeRedirect } from '../lib/navigation'
import { prefetchProjectTab, preloadProjectTab } from '../pages/projectTabs'

// Page components are code-split per route. Each import() becomes its own chunk,
// so the entry bundle only carries the router, auth, and shared UI.
// `defaultPreload: 'intent'` in router.ts starts fetching a chunk on link hover.
const DashboardLayout = lazyRouteComponent(() => import('../components/DashboardLayout'))
const LandingPage = lazyRouteComponent(() => import('../pages/LandingPage'))
const LoginPage = lazyRouteComponent(() => import('../pages/LoginPage'))
const RegisterPage = lazyRouteComponent(() => import('../pages/RegisterPage'))
const AnimationDemoPage = lazyRouteComponent(() => import('../pages/AnimationDemoPage'))
const AnnotationApp = lazyRouteComponent(() => import('../pages/AnnotationApp'))
const QCPage = lazyRouteComponent(() => import('../pages/QCPage'))
const StoragePage = lazyRouteComponent(() => import('../pages/StoragePage'))
const DashboardPage = lazyRouteComponent(() => import('../pages/DashboardPage'))
const ProfilePage = lazyRouteComponent(() => import('../pages/ProfilePage'))
const CvatImportPage = lazyRouteComponent(() => import('../pages/CvatImportPage'))
const AdminPage = lazyRouteComponent(() => import('../pages/AdminPage'))
const ProjectsPage = lazyRouteComponent(() => import('../pages/ProjectsPage'))
const ProjectDetailPage = lazyRouteComponent(() => import('../pages/ProjectDetailPage'))
const JobsPage = lazyRouteComponent(() => import('../pages/JobsPage'))
const FileSharePage = lazyRouteComponent(() => import('../pages/FileSharePage'))
const ModelConfigPage = lazyRouteComponent(() => import('../pages/ModelConfigPage'))

// ============================================================================
// Context Types
// ============================================================================

export interface AuthContext {
  user: User | null
  isLoading: boolean
  isAuthenticated: boolean
  login: (email: string, password: string) => Promise<void>
  logout: () => Promise<boolean>
}

export interface RouterContext {
  auth: AuthContext
  queryClient: QueryClient
}

// ============================================================================
// Search Schemas (Zod validation)
// ============================================================================

// Login page can receive redirect URL
const loginSearchSchema = z.object({
  redirect: z.string().optional().catch(undefined),
})

// Project detail page tabs, plus the Explore tab's saved view. `view` carries a versioned,
// Zod-validated encoding of the gallery's filter contract and `filter` is the legacy base64
// snapshot that export-history links still use; both are `.catch(undefined)` inside
// `exploreViewSearchSchema`, so a stale or hand-edited link degrades to the unfiltered gallery
// instead of failing route validation.
const projectDetailSearchSchema = z
  .object({
    // Without a tab, the page opens the README when the project has one and the tasks otherwise.
    // `history` is what the versions were called when there were only exports; old links still say it.
    tab: z.enum(['readme', 'tasks', 'configuration', 'versions', 'history', 'explore', 'auto-label']).transform((tab) => (tab === 'history' ? 'versions' : tab)).optional().catch(undefined),
    fullview: z.coerce.boolean().optional(),
    /** The task whose details are open next to the list. */
    task: z.coerce.number().int().optional().catch(undefined),
    /** The open part of the configuration, and the label or member whose details are open there. */
    part: z.enum(['labels', 'members', 'settings']).optional().catch(undefined),
    item: z.coerce.string().optional().catch(undefined),
    /** The auto-label run whose details are open, or `new` for the form that starts one. */
    run: z.coerce.string().optional().catch(undefined),
    /** The version whose details are open, or `new` for the form that makes one. */
    version: z.coerce.string().optional().catch(undefined),
    /** Compares that version with this one, or with the one before it (`previous`). */
    from: z.coerce.string().optional().catch(undefined),
    /** Shows the exports of Explore instead of the versions. */
    list: z.literal('exports').optional().catch(undefined),
    /** Explore is open to choose the images of a version. */
    pick: z.literal('version').optional().catch(undefined),
    /** Explore is open to review the images. */
    mode: z.literal('review').optional().catch(undefined),
    /** Explore shows every annotated object on its own instead of the images. */
    show: z.literal('objects').optional().catch(undefined),
  })
  .extend(exploreViewSearchSchema.shape)

// Job list filters, in the address so that a filtered list can be linked to and survives going back.
const jobsSearchSchema = z.object({
  /** Job statuses, separated by commas. */
  status: z.string().optional().catch(undefined),
  /** A user id. */
  assignee: z.string().optional().catch(undefined),
})

const qcSearchSchema = z.object({
  // The router reads a bare number in an address as a number.
  sessionId: z.coerce.string().optional(),
  projectId: z.coerce.string().optional(),
})

// Annotation app
const cvatImportSearchSchema = z.object({
  /** The check or the import that is shown. */
  id: z.uuid().optional().catch(undefined),
})

const annotateSearchSchema = z.object({
  jobId: z.coerce.string().optional(),
  imageId: z.coerce.string().optional(),
  /** Instead of a job: a set of images that Explore put together. It is kept in the browser it was made in. */
  setId: z.coerce.string().optional().catch(undefined),
  // Opened from a quality review, which the page's back arrow then leads to
  from: z.enum(['qc']).optional().catch(undefined),
  session: z.coerce.string().optional().catch(undefined),
})

// ============================================================================
// Root Route
// ============================================================================

export const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
  pendingComponent: PageLoading,
  notFoundComponent: NotFoundPage,
  errorComponent: PageError,
})

// ============================================================================
// Public Routes
// ============================================================================

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: LandingPage,
})

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  validateSearch: loginSearchSchema,
  beforeLoad: ({ context, search, cause }) => {
    // Someone who signs in on this page is sent on by the page itself, once its boxes are drawn.
    if (context.auth.user && cause !== 'stay') throw redirect({ href: safeRedirect(search.redirect) })
  },
  component: LoginPage,
})

const registerRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/register',
  component: RegisterPage,
})

const animationsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/animations',
  component: AnimationDemoPage,
})

const annotateRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/annotation',
  validateSearch: annotateSearchSchema,
  // Images kept in this browser need no account, a job and a set do.
  beforeLoad: ({ context, search, location }) => {
    if ((search.jobId || search.setId) && !context.auth.isAuthenticated && !getAccessToken()) {
      throw redirect({ to: '/login', search: { redirect: location.href } })
    }
  },
  // The page does not wait for it, and so opens with its frame. Going from image to image changes the address too, and needs none of this again.
  loader: ({ context, location, cause }) => {
    if (cause === 'stay') return
    const { jobId, imageId, setId } = location.search as z.infer<typeof annotateSearchSchema>
    if (setId) void prefetchSet(context.queryClient, setId, imageId)
    else if (jobId) void prefetchJob(context.queryClient, jobId, imageId)
  },
  // Opening a job starts it and annotating moves its counts, so the lists left behind are out of date.
  onLeave: ({ context }) => {
    invalidateWork(context.queryClient)
    outdateSets(context.queryClient)
  },
  component: AnnotationApp,
})

// ============================================================================
// Authenticated Layout Route
// ============================================================================

const authenticatedRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'authenticated',
  beforeLoad: ({ context, location }) => {
    // The token is checked too: right after signing in it is stored before the context has the user.
    if (!context.auth.isAuthenticated && !getAccessToken()) {
      throw redirect({ to: '/login', search: { redirect: location.href } })
    }
  },
  component: () => <Outlet />,
})

// ============================================================================
// Dashboard Routes
// ============================================================================

const dashboardLayoutRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: '/dashboard',
  component: DashboardLayout,
})

const dashboardIndexRoute = createRoute({
  getParentRoute: () => dashboardLayoutRoute,
  path: '/',
  loader: ({ context: { auth, queryClient } }) => {
    // Right after signing in, the stored user is known before the context is.
    const user = auth.user ?? getStoredUser()
    if (user) void queryClient.prefetchQuery(myWorkQuery(user.id))
    void queryClient.prefetchQuery(projectsQuery())
    void queryClient.prefetchQuery(projectOverviewQuery())
    void queryClient.prefetchQuery(reviewsQuery)
  },
  component: DashboardPage,
})

const dashboardProfileRoute = createRoute({
  getParentRoute: () => dashboardLayoutRoute,
  path: '/profile',
  component: ProfilePage,
})

const onlyAdmins = ({ context }: { context: RouterContext }) => {
  // Right after signing in, the stored user is known before the context is.
  if ((context.auth.user ?? getStoredUser())?.role !== 'admin') {
    throw redirect({ to: '/dashboard' })
  }
}

const dashboardAdminRoute = createRoute({
  getParentRoute: () => dashboardLayoutRoute,
  path: '/admin',
  beforeLoad: onlyAdmins,
  loader: ({ context }) => void context.queryClient.prefetchQuery(usersQuery),
  component: AdminPage,
})

const dashboardCvatImportRoute = createRoute({
  getParentRoute: () => dashboardLayoutRoute,
  path: '/import-cvat',
  validateSearch: cvatImportSearchSchema,
  beforeLoad: onlyAdmins,
  component: CvatImportPage,
})

const dashboardProjectsRoute = createRoute({
  getParentRoute: () => dashboardLayoutRoute,
  path: '/projects',
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(projectsQuery())
    void context.queryClient.prefetchQuery(projectOverviewQuery())
  },
  component: ProjectsPage,
})

const dashboardProjectDetailRoute = createRoute({
  getParentRoute: () => dashboardLayoutRoute,
  path: '/projects/$projectId',
  validateSearch: projectDetailSearchSchema,
  // Loaders do not wait for data: they start the requests early (on hover, too) and the page shows its frame.
  loader: ({ context, params, location }) => {
    void context.queryClient.prefetchQuery(projectQuery(params.projectId))
    void context.queryClient.prefetchQuery(tasksQuery(params.projectId))
    const { tab, view, filter, show } = location.search as z.infer<typeof projectDetailSearchSchema>
    // A saved view of Explore, and its objects, read something else than the gallery as they open
    return view || filter || show ? preloadProjectTab(tab) : prefetchProjectTab(context.queryClient, params.projectId, tab)
  },
  component: ProjectDetailPage,
})

const dashboardProjectTasksRoute = createRoute({
  getParentRoute: () => dashboardLayoutRoute,
  path: '/projects/$projectId/tasks',
  // The task board lives in the project page; this address is kept for old links.
  beforeLoad: ({ params }) => {
    throw redirect({ to: '/dashboard/projects/$projectId', params, search: { tab: 'tasks' }, replace: true })
  },
})

const dashboardProjectTaskJobsRoute = createRoute({
  getParentRoute: () => dashboardLayoutRoute,
  path: '/projects/$projectId/tasks/$taskId',
  validateSearch: jobsSearchSchema,
  loader: ({ context, params }) => {
    void context.queryClient.prefetchQuery(projectQuery(params.projectId))
    void context.queryClient.prefetchQuery(taskQuery(params.taskId))
    void context.queryClient.prefetchQuery(jobsQuery(params.taskId))
  },
  component: JobsPage,
})

const dashboardTaskJobsRoute = createRoute({
  getParentRoute: () => dashboardLayoutRoute,
  path: '/tasks/$taskId/jobs',
  validateSearch: jobsSearchSchema,
  component: JobsPage,
})

const dashboardFilesRoute = createRoute({
  getParentRoute: () => dashboardLayoutRoute,
  path: '/files',
  loader: ({ context }) => void context.queryClient.prefetchQuery(directoryQuery('')),
  component: FileSharePage,
})

const dashboardQCRoute = createRoute({
  getParentRoute: () => dashboardLayoutRoute,
  path: '/qc',
  validateSearch: qcSearchSchema,
  loader: ({ context }) => void context.queryClient.prefetchQuery(reviewsQuery),
  component: QCPage,
})

const dashboardStorageRoute = createRoute({
  getParentRoute: () => dashboardLayoutRoute,
  path: '/storage',
  loader: ({ context }) => void context.queryClient.prefetchQuery(storageQuery),
  component: StoragePage,
})

const dashboardModelsRoute = createRoute({
  getParentRoute: () => dashboardLayoutRoute,
  path: '/models',
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(modelsQuery)
    void context.queryClient.prefetchQuery(modelFilesQuery)
  },
  component: ModelConfigPage,
})

// ============================================================================
// Route Tree
// ============================================================================

export const routeTree = rootRoute.addChildren([
  indexRoute,
  loginRoute,
  registerRoute,
  animationsRoute,
  annotateRoute,
  authenticatedRoute.addChildren([
    dashboardLayoutRoute.addChildren([
      dashboardIndexRoute,
      dashboardProfileRoute,
      dashboardAdminRoute,
      dashboardCvatImportRoute,
      dashboardProjectsRoute,
      dashboardProjectDetailRoute,
      dashboardProjectTasksRoute,
      dashboardProjectTaskJobsRoute,
      dashboardTaskJobsRoute,
      dashboardFilesRoute,
      dashboardQCRoute,
      dashboardStorageRoute,
      dashboardModelsRoute,
    ]),
  ]),
])
