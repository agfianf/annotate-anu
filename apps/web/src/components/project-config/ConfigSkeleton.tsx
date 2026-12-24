export function RowsSkeleton({ label, rows, className }: { label: string; rows: number; className: string }) {
  return (
    <div role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className={`flex items-center gap-4 border-b border-gray-200 px-[19px] ${className}`}>
          <span className="skeleton size-[22px] shrink-0 rounded-[5px] @max-[520px]:hidden" />
          <span className="skeleton h-6 w-28" />
          <span className="skeleton ml-auto h-4 w-40 @max-[520px]:w-16" />
        </div>
      ))}
    </div>
  )
}

/** The frame of the configuration, while the project loads. */
export function ConfigSkeleton() {
  return (
    <div className="flex flex-col bg-white max-lg:min-h-[calc(100dvh-105px)] lg:h-[calc(100dvh-69px)] lg:flex-row">
      <div className="flex gap-1 border-b border-gray-200 px-3 py-2 lg:w-[200px] lg:shrink-0 lg:flex-col lg:gap-0.5 lg:border-b-0 lg:border-r lg:px-2.5 lg:py-3">
        {[0, 1, 2].map((index) => (
          <span key={index} className="skeleton h-[38px] w-24 lg:w-full" />
        ))}
      </div>
      <div className="@container min-w-0 flex-1">
        <div className="flex h-[52px] items-center border-b border-gray-200 px-3">
          <span className="skeleton h-9 w-60" />
        </div>
        <div className="h-8 border-b border-gray-200 bg-gray-100 @max-[520px]:hidden" />
        <RowsSkeleton label="Loading the configuration" rows={5} className="h-[70px]" />
      </div>
    </div>
  )
}
