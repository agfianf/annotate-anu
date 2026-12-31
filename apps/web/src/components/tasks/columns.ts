/** The columns of the list of tasks. The strip with their names and every row use the same ones, so that they stand in line across the splits. Below 760 px a row puts them under the name. */
export const TASK_COLUMNS =
  'grid items-center gap-x-4 px-4 sm:px-6 grid-cols-[minmax(0,1fr)_auto] @min-[760px]:grid-cols-[minmax(0,1fr)_112px_160px_116px] @min-[1000px]:grid-cols-[minmax(0,1fr)_120px_260px_116px] @min-[1000px]:gap-x-6'
