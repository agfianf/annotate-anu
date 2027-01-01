import { useRouterState } from '@tanstack/react-router'
import { Toaster } from 'react-hot-toast'

/**
 * The messages of every page except the annotation page, which has its own place for them. Two
 * toasters at once show each message twice, and when one of them goes away react-hot-toast 2.6.1
 * disconnects the other, which leaves its last message on the screen and shows no new ones.
 */
export function AppToaster() {
  const isAnnotating = useRouterState({ select: (state) => state.location.pathname === '/annotation' })
  if (isAnnotating) return null
  return (
    <Toaster
      // Top right is where the pages keep their main action; a toast there swallowed the click.
      position="top-center"
      toastOptions={{
        duration: 2500,
        style: {
          background: 'hsl(var(--background))',
          border: '1px solid var(--edge, var(--color-gray-200))',
          boxShadow: '0 8px 24px hsl(var(--shadow) / 0.14)',
          color: 'var(--text-1, var(--color-gray-900))',
          fontSize: '0.875rem',
          fontWeight: 500,
          maxWidth: '32rem',
          padding: '10px 14px',
          borderRadius: 'var(--kept-xl, 2px)',
        },
        success: { iconTheme: { primary: 'var(--color-success-600)', secondary: 'white' } },
        // Long enough to read a reason.
        error: { duration: 6000, iconTheme: { primary: '#d8000b', secondary: 'white' } },
      }}
    />
  )
}
