import type { ComponentType, ReactNode } from 'react'
import type { ModelKind } from '@/lib/vision-models'

const icon = (paths: ReactNode) => function ModelIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths}
    </svg>
  )
}

/** One drawing for each kind of model, of what comes out of it. All in the colour of the text, because only labels have colours. */
export const MODEL_ICONS: Record<ModelKind, ComponentType<{ className?: string }>> = {
  /** An object under a mask, found by a click. */
  sam3: icon(<>
    <path fill="currentColor" fillOpacity="0.14" d="M9.2 3.4c3-1.2 5 .9 7.3 1.9 2.7 1.2 4.7 2.9 4.5 6.2-.2 2.9-2.3 3.9-3.3 6.1-1.1 2.3-3 3.6-5.9 3.2-2.6-.3-3.5-2.2-5.5-3.5C4.1 15.9 2.7 14.3 3 11.5c.3-2.4 2-3.3 3-5.1.8-1.4 1.7-2.4 3.2-3z" />
    <path fill="currentColor" stroke="none" d="M12 7.2l1.3 3.5 3.5 1.3-3.5 1.3-1.3 3.5-1.3-3.5-3.5-1.3 3.5-1.3z" />
  </>),
  /** An outline with its points. */
  segmentation: icon(<>
    <path fill="currentColor" fillOpacity="0.14" d="M4.5 7L13.5 4.5 19.5 9.5 13.5 13 18 19.5 6.5 18z" />
    <g fill="currentColor" stroke="none"><circle cx="4.5" cy="7" r="1.7" /><circle cx="13.5" cy="4.5" r="1.7" /><circle cx="19.5" cy="9.5" r="1.7" /><circle cx="13.5" cy="13" r="1.7" /><circle cx="18" cy="19.5" r="1.7" /><circle cx="6.5" cy="18" r="1.7" /></g>
  </>),
  /** A box with its corners, like the one around the name of a project. */
  detection: icon(<>
    <path d="M5 5h14v14H5z" />
    <path fill="currentColor" stroke="none" d="M3 3h4v4H3zM17 3h4v4h-4zM3 17h4v4H3zM17 17h4v4h-4z" />
  </>),
  /** A whole picture with one label below it. */
  classification: icon(<>
    <path d="M3.5 3.5h17v11h-17zM3.5 12l4.5-4 3.5 3 2.5-2 6.5 4.5" />
    <path fill="currentColor" stroke="none" d="M3 17.5h4v4H3z" />
    <path d="M10 19.5h10.5" />
  </>),
  /** An eye that answers. */
  'vision-llm': icon(<>
    <path d="M3.5 3.5h17v14H12L7.5 21.5v-4h-4z" />
    <path d="M6.5 10.5c1.5-2.2 3.3-3.3 5.5-3.3s4 1.1 5.5 3.3c-1.5 2.2-3.3 3.3-5.5 3.3s-4-1.1-5.5-3.3z" />
    <circle cx="12" cy="10.5" r="1.5" fill="currentColor" stroke="none" />
  </>),
}
