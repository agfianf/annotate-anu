/** The overview while nobody knows yet what is on it. Its greeting is as high as the real one. */

/** The line with the greeting. Always as high, so that the board below it never moves. */
export const greetingClass = 'flex min-h-[113px] items-center justify-between gap-5 border-b border-rule bg-white px-4 py-5 sm:min-h-[93px] sm:px-6';
/** The lines between panels are the ground of the sheet. */
export const sheetClass = 'grid grid-cols-[minmax(0,1fr)] content-start gap-px border-b border-rule bg-rule lg:grid-cols-12';

export function BoardSkeleton() {
  return (
    <div role="status" aria-label="Loading the panels" className={sheetClass}>
      {['lg:col-span-8', 'lg:col-span-4', 'lg:col-span-12'].map((width) => (
        <div key={width} className={`bg-white ${width}`}>
          <div className="flex h-10 items-center border-b border-rule bg-band px-4 sm:px-6">
            <div className="skeleton h-3 w-24" />
          </div>
          <div className="h-[340px] p-4 sm:px-6 sm:py-5">
            <div className="skeleton h-5 w-64 max-w-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function OverviewSkeleton() {
  return (
    <>
      <div className={greetingClass}>
        <div>
          <div className="skeleton h-7 w-36" />
          <div className="skeleton mt-2 h-4 w-64 max-w-full" />
        </div>
      </div>
      <BoardSkeleton />
    </>
  );
}
