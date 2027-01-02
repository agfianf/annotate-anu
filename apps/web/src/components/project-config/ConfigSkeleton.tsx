export function RowsSkeleton({ label, rows, className }: { label: string; rows: number; className: string }) {
  return (
    <div role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className={`flex items-center gap-4 border-b border-rule px-4 sm:px-6 ${className}`}>
          <span className="skeleton size-6 shrink-0 @max-[520px]:hidden" />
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
      <div className="flex h-10 items-center gap-5 border-b border-rule px-4 sm:px-6 lg:h-auto lg:w-54 lg:shrink-0 lg:flex-col lg:items-stretch lg:gap-0 lg:border-b-0 lg:border-r lg:pt-1.5">
        {[0, 1, 2, 3].map((index) => (
          <span key={index} className="skeleton h-5 w-20 lg:my-2.5" />
        ))}
      </div>
      <div className="@container min-w-0 flex-1">
        <div className="flex h-[52px] items-center border-b border-rule px-4 sm:px-6">
          <span className="skeleton h-9 w-60" />
        </div>
        <div className="h-10 border-b border-rule bg-band @max-[520px]:hidden" />
        <RowsSkeleton label="Loading the configuration" rows={5} className="h-[50px]" />
      </div>
    </div>
  )
}
