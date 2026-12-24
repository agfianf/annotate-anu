import type { ReactNode } from 'react'

const icon = (paths: ReactNode) => function ToolIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths}
    </svg>
  )
}

/** Lines of text with sparkles. */
export const TextPromptIcon = icon(<>
  <path d="M3 12h8M3 8h8M3 16h8" />
  <path d="M15 4l1.5 3.5L20 9l-3.5 1.5L15 14l-1.5-3.5L10 9l3.5-1.5L15 4z" />
  <path d="M19 16l0.75 1.75L21.5 18.5l-1.75 0.75L19 21l-0.75-1.75L16.5 18.5l1.75-0.75L19 16z" />
</>)

/** A box with sparkles. */
export const BboxPromptIcon = icon(<>
  <rect x="3" y="3" width="12" height="12" />
  <path d="M18 6l0.75 1.5L20.25 8.25l-1.5 0.75L18 10.5l-0.75-1.5L15.75 8.25l1.5-0.75L18 6z" />
  <path d="M20 16l0.5 1L21.5 17.5l-1 0.5L20 19l-0.5-1L18.5 17.5l1-0.5L20 16z" />
</>)

/** A crosshair. */
export const AutoDetectIcon = icon(<>
  <circle cx="12" cy="12" r="10" />
  <circle cx="12" cy="12" r="6" />
  <circle cx="12" cy="12" r="2" />
  <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
</>)

/** Stacked layers. */
export const ClassifyIcon = icon(<>
  <path d="M12 2L2 7l10 5 10-5-10-5z" />
  <path d="M2 17l10 5 10-5" />
  <path d="M2 12l10 5 10-5" />
</>)
