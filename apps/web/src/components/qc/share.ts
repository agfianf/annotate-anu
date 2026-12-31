/** The share of good ones in percent. It says 100 only when all of them are. */
export function goodShare(good: number, judged: number): number {
  const share = (100 * good) / judged
  return good < judged ? Math.min(99, Math.round(share)) : 100
}
