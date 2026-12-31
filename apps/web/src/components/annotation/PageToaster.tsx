import { Toaster } from 'react-hot-toast'

/** In the corner of the element around it, so that messages do not cover the controls beside the canvas. They look like those of `AppToaster`. */
export const PageToaster = () => (
  <Toaster
    position="bottom-right"
    containerStyle={{ position: 'absolute' }}
    toastOptions={{
      duration: 3000,
      style: {
        background: 'hsl(var(--background))',
        border: '1px solid var(--edge)',
        boxShadow: '0 8px 24px hsl(var(--shadow) / 0.14)',
        color: 'var(--text-1, var(--color-gray-900))',
        fontSize: '0.875rem',
        fontWeight: 500,
        maxWidth: '28rem',
        padding: '10px 14px',
        borderRadius: '2px',
      },
      success: { iconTheme: { primary: 'var(--color-success-600)', secondary: 'white' } },
      error: { iconTheme: { primary: '#d8000b', secondary: 'white' } },
    }}
  />
)
