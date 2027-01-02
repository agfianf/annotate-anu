/** Backend puts every error reason in `message`; `detail` is never present. */
export function getApiErrorMessage(error: unknown, fallback: string): string {
  const message = (error as { response?: { data?: { message?: string } } })?.response?.data?.message;
  if (typeof message === 'string' && message.trim()) return message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

/** The reason in words: an unreachable server has no message of its own worth showing. */
export function describeError(error: unknown): string {
  const response = (error as { response?: { status?: number } } | undefined)?.response;
  if (error && !response && (error as { code?: string }).code === 'ERR_NETWORK') {
    return navigator.onLine
      ? 'The server did not answer. It may be restarting.'
      : 'This device is offline.';
  }
  return getApiErrorMessage(error, 'The server gave no reason.');
}

type Failure = { response?: { status: number; data?: { message?: unknown; detail?: unknown } }; isAxiosError?: boolean; cause?: unknown };

/** Whether a model takes no more requests, because of a rate limit (429) or because no credit is left (402), so that asking on would only fail again. */
export function takesNoMoreRequests(error: unknown): boolean {
  const { response, cause } = (error ?? {}) as Failure;
  const status = (response ?? (cause as Failure | undefined)?.response)?.status;
  return status === 429 || status === 402;
}

/** What went wrong at a service such as a model, with its name and its reason if it gave one. Without a name it is the app's own server. Never the wording of the HTTP client. */
export function describeServiceError(error: unknown, service?: string): string {
  // A model is asked through the app's server, whose client wraps the failed request
  const cause = (error as Failure | undefined)?.cause as Failure | undefined;
  const isProxied = !!cause?.isAxiosError;
  const { response, isAxiosError } = isProxied ? cause : ((error ?? {}) as Failure);
  const name = service ?? 'The server';
  if (response) {
    const reason = [response.data?.message, response.data?.detail].find((text): text is string => typeof text === 'string' && !!text.trim());
    if (reason) return service && !reason.includes(service) ? `${service}: ${reason}` : reason;
    return `${name} answered with an error (${response.status}) and gave no reason.`;
  }
  const isUnanswered = isAxiosError || (error instanceof TypeError && /fetch|network/i.test(error.message));
  if (isUnanswered) return navigator.onLine ? `${isProxied ? 'The server' : name} did not answer. It may be restarting.` : 'This device is offline.';
  return error instanceof Error && error.message ? error.message : `${name} could not be asked.`;
}

/** Somebody who is limited to some tasks or jobs may not see what covers the whole project. That is no failure, and another try would not help. */
export const isRefused = (error: unknown) => (error as { response?: { status?: number } } | null)?.response?.status === 403
