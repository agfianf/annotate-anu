// What the browser tests share to run at the same time: browsers of their own, and a session that starts without the sign-in page.

export const PASSWORD = 'Bench-pass-2026!'

/** Ask the API for a session, as the sign-in page does. */
export async function newSession(api, username, password = PASSWORD) {
  const form = new FormData()
  form.append('username', username)
  form.append('password', password)
  const response = await fetch(`${api}/api/v1/auth/login`, { method: 'POST', body: form })
  if (!response.ok) throw new Error(`login answered ${response.status}`)
  return (await response.json()).data
}

/** Put a session, and other things the app remembers, where the app looks for them. Every page gets a session of its own, because signing out ends it. */
export async function remember(page, base, session, more = {}) {
  // A picture has the same origin and starts nothing of the app
  await page.goto(`${base}/favicon.ico`)
  await page.evaluate(items => { for (const [key, value] of Object.entries(items)) localStorage.setItem(key, value) }, {
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    user: JSON.stringify(session.user),
    token_expiry: `${Date.now() + session.expires_in * 1000}`,
    ...more,
  })
}

/**
 * Run the tests, a few at a time, and those marked `alone` one by one after all others.
 *
 * Every worker has a browser of its own: within one browser the pages share the clipboard, and only one of them has the focus.
 */
export async function runAll(tests, { workers, launch, run }) {
  const parts = [tests.filter(t => !t.alone), tests.filter(t => t.alone)]
  let failed = 0
  for (const [part, size] of [[parts[0], workers], [parts[1], 1]]) {
    const queue = [...part]
    await Promise.all(Array.from({ length: Math.min(size, queue.length) }, async () => {
      const browser = await launch()
      try {
        for (let test = queue.shift(); test; test = queue.shift()) if (!await run(test, browser)) failed++
      } finally {
        await browser.close()
      }
    }))
  }
  return failed
}
