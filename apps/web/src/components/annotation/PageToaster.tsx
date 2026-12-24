import { Toaster } from 'react-hot-toast'

const glass = (border: string) => ({
  background: 'hsl(var(--background) / 0.9)',
  backdropFilter: 'blur(12px)',
  WebkitBackdropFilter: 'blur(12px)',
  color: 'var(--text-1, #111827)',
  border: `1px solid ${border}`,
  boxShadow: '0 8px 32px 0 rgba(0, 0, 0, 0.1)',
})

/** In the corner of the element around it, so that messages do not cover the controls beside the canvas. */
export const PageToaster = () => (
  <Toaster
    position="bottom-right"
    containerStyle={{ position: 'absolute' }}
    toastOptions={{
      duration: 3000,
      style: glass('rgba(59, 130, 246, 0.3)'),
      success: { style: glass('color-mix(in srgb, var(--color-success-500) 30%, transparent)'), iconTheme: { primary: 'var(--color-success-600)', secondary: '#fff' } },
      error: { style: glass('rgba(239, 68, 68, 0.3)'), iconTheme: { primary: '#ef4444', secondary: '#fff' } },
    }}
  />
)
