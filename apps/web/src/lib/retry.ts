const PAUSES_MS = [400, 1600]

/** HTTP status of a failed request, whether it came from axios or from image-fetch. */
const statusOf = (error: unknown): number | undefined => {
  const { status, response } = (error ?? {}) as { status?: number; response?: { status?: number } }
  return response?.status ?? status
}

/** Try a read again when the connection dropped or the server stumbled. A refusal (4xx) is final. */
export async function retried<T>(read: () => Promise<T>, signal?: AbortSignal, pauses: readonly number[] = PAUSES_MS): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await read()
    } catch (error) {
      const status = statusOf(error)
      if (signal?.aborted || attempt >= pauses.length || (status !== undefined && status >= 400 && status < 500)) throw error
      await new Promise(resolve => setTimeout(resolve, pauses[attempt]))
      if (signal?.aborted) throw error
    }
  }
}
