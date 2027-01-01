/**
 * Application Entry Point
 * Uses TanStack Router with type-safe routing
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
// Fonts are bundled so the app makes no third-party requests and works offline.
import '@fontsource-variable/inter'
import '@fontsource-variable/jetbrains-mono'
import '@fontsource-variable/newsreader'
import '@fontsource-variable/source-sans-3'
import './index.css'
import { followOtherTabs, onSetsChanged } from './lib/other-tabs'
import { outdateSetLists } from './lib/set-queries'
import { startTheme } from './lib/theme'

// Router
import { router } from './router'

// Auth
import { useAuth } from './contexts/AuthContext'
import { AuthProvider } from './contexts/AuthProvider'

// React Grab (copy a UI element's source location for a coding agent) is a development aid only.
if (import.meta.env.DEV) void import('react-grab')

startTheme()

// Create a client for TanStack Query
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000, // 5 minutes
      gcTime: 30 * 60 * 1000, // 30 minutes
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
})
followOtherTabs(queryClient)
onSetsChanged(() => outdateSetLists(queryClient))

/**
 * Inner App Component
 * Uses auth context to provide router context
 */
// eslint-disable-next-line react-refresh/only-export-components -- the entry file: it renders and nothing imports it
function InnerApp() {
  const auth = useAuth()
  const session = `${auth.user?.id}:${auth.user?.role}`

  // Route guards run on navigation. When the server ends the session or changes the role while a
  // page is open, run them again.
  useEffect(() => {
    void router.invalidate()
  }, [session])

  return (
    <RouterProvider
      router={router}
      context={{ auth, queryClient }}
    />
  )
}

/**
 * App Root
 * Wraps providers in correct order
 */
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <InnerApp />
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
)
