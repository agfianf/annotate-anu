import { Outlet } from '@tanstack/react-router'
import { TanStackRouterDevtools } from '@tanstack/router-devtools'
import { ExploreViewProvider } from '../contexts/ExploreViewProvider'
import { AppToaster } from './AppToaster'

/** What every route renders inside: the providers that need the router, and the toasts. */
export function RootLayout() {
  return (
    <ExploreViewProvider>
      <Outlet />
      <AppToaster />
      {import.meta.env.DEV && <TanStackRouterDevtools position="bottom-right" />}
    </ExploreViewProvider>
  )
}
