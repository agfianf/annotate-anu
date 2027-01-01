import type { ReactNode } from 'react'

const icon = (paths: ReactNode) => function ExploreIcon({ className = 'size-4' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths}
    </svg>
  )
}

/** A picture with a tick at its corner: looked at. */
export const ReviewIcon = icon(<>
  <path d="M20.5 11V3.5h-17v14H11" />
  <path d="M3.5 14l4.5-4.5 4 4 2.5-2.5 2 2" />
  <path strokeWidth="2" d="M13.5 18.2l2.6 2.6 5.4-5.6" />
</>)

/** Three pictures of a row, one of them swept over. */
export const SweepIcon = icon(<>
  <path d="M2.5 5.5h5v6h-5zM16.5 5.5h5v6h-5z" />
  <path fill="currentColor" fillOpacity="0.18" d="M9.5 5.5h5v6h-5z" />
  <path d="M4 17.5c4 2.5 9 2.5 14 0M15.2 16.2l3.2 1-1 3.3" />
</>)

/** A large picture over the row it is from. */
export const FilmstripIcon = icon(<>
  <path d="M3.5 3.5h17v11h-17z" />
  <path d="M3.5 18h4.5v3H3.5zM16 18h4.5v3H16z" />
  <path fill="currentColor" stroke="none" d="M9.5 17.3h5v4.4h-5z" />
</>)

/** A tick, thick enough for a small square. */
export const GoodIcon = icon(<path strokeWidth="2.6" d="M5 12.8l4.6 4.7L19 7.5" />)

/** A box whose edge is off: something about the labels is wrong. */
export const NeedsFixIcon = icon(<>
  <path strokeWidth="2.6" d="M12 5v8.5" />
  <path strokeWidth="3.4" d="M12 18.6v.1" />
</>)

/** A box and an outline with their names: what is drawn on the images. */
export const DrawnIcon = icon(<>
  <path d="M3.5 7.5h8v9h-8z" />
  <path fill="currentColor" stroke="none" d="M3 4h6v2H3z" />
  <path fill="currentColor" fillOpacity="0.14" d="M14.5 11l3-3.5 3.5 2-.5 7-4.5 2z" />
</>)
