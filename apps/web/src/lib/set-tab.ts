/** A set has a tab of its own, so that Explore stays as it is beside it. */

const isAtSet = ({ pathname, search }: Location, setId: string) => pathname === '/annotation' && new URLSearchParams(search).get('setId') === setId

/** Opens the set in its tab, or goes to that tab when it is open. False when the browser does not allow a new tab. */
export function openSetTab(setId: string): boolean {
  const tab = window.open('', `annotate-${setId}`)
  if (!tab) return false
  // Going to the address again would load the page again, with what is not saved yet
  if (!isAtSet(tab.location, setId)) tab.location.href = `/annotation?${new URLSearchParams({ setId })}`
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
