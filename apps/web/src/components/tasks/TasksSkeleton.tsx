export function TasksSkeleton() {
  return (
    <div role="status" aria-label="Loading the tasks" className="space-y-2.5 px-4 pb-6">
      {[0, 1, 2, 3].map((index) => (
        <div key={index} className="flex h-[110px] items-center gap-5 rounded-xl border border-gray-200 bg-white p-4">
          <span className="skeleton h-14 w-20 shrink-0 rounded-lg @min-[760px]:h-[76px] @min-[760px]:w-32" />
          <span className="flex-1 space-y-2">
            <span className="skeleton block h-4 w-36" />
            <span className="skeleton block h-3 w-44" />
          </span>
          <span className="skeleton hidden h-4 w-72 @min-[760px]:block" />
          <span className="skeleton h-9 w-[70px] rounded-lg" />
        </div>
      ))}
    </div>
  )
}
