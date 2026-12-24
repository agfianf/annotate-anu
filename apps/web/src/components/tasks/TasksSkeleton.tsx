export function TasksSkeleton() {
  return (
    <div role="status" aria-label="Loading the tasks">
      {[3, 2].map((rows, group) => (
        <div key={group}>
          <div className="-mt-px flex h-8 items-center border-y border-gray-200 bg-gray-100 px-4">
            <span className="skeleton h-3 w-24" />
          </div>
          {Array.from({ length: rows }, (_, index) => (
            <div key={index} className="flex h-[58px] items-center gap-3 border-b border-gray-200 px-4">
              <span className="skeleton h-[42px] w-[111px] shrink-0 rounded-[3px] @4xl:w-[225px]" />
              <span className="skeleton h-4 w-36" />
              <span className="skeleton ml-auto hidden h-5 w-20 rounded-full @min-[600px]:block" />
              <span className="skeleton hidden h-5 w-36 @4xl:block" />
              <span className="skeleton hidden h-4 w-32 @min-[600px]:block" />
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}
