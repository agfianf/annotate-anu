/** The columns of the lists of models, files and buckets: name, what it is, status, what can be done. On a narrow page the middle two stand below the name. */
export const columns = 'grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_152px_128px] md:gap-x-6'

/** A cell of the middle two. */
export const middleCell = 'min-w-0 max-md:col-span-2'

/** The last cell: the button and the menu, whose dots end at the edge of the page. */
export const lastCell = 'flex items-center justify-end gap-1 max-md:col-start-2 max-md:row-start-1 [&>[aria-haspopup=menu]]:-mr-2.5'
