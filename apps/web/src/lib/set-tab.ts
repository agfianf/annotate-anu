/** A set has a tab of its own, so that Explore stays as it is beside it. */

/** Whether the tab shows this set, and this image if one is given. */
function isAtSet({ location }: Window, setId: string, imageId?: string): boolean {
  try {
    const search = new URLSearchParams(location.search)
    return location.pathname === '/annotation' && search.get('setId') === setId && (!imageId || search.get('imageId') === imageId)
  } catch {
    // It went to another site, whose address nobody here may read
    return false
  }
}

/** Opens the set in its tab, or goes to that tab when it is open, at this image if one is given. False when the browser does not allow a new tab. */
export function openSetTab(setId: string, imageId?: string): boolean {
  const tab = window.open('', `annotate-${setId}`)
  if (!tab) return false
  // Going to the address again would load the page again, with what is not saved yet
  if (!isAtSet(tab, setId, imageId)) tab.location.href = `/annotation?${new URLSearchParams({ setId, ...(imageId && { imageId }) })}`
  tab.focus()
  return true
}

/** From the tab of a set to the Explore that it was opened from. False when that is not there any more. */
export function closeSetTab(projectId: string): boolean {
  try {
    const from = window.opener as Window | null
    if (!from || from.closed || from.location.pathname !== `/dashboard/projects/${projectId}` || new URLSearchParams(from.location.search).get('tab') !== 'explore') return false
    from.focus()
    window.close()
    return true
  } catch {
    // It went to another site
    return false
  }
}
