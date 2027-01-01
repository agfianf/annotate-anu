interface Bucket {
  bucket: string;
  count: number;
}

/** What the longest bar of a chart says. `say` ends the sentence that starts with a share of the images. Undefined while there is nothing to say. */
export function bucketFinding(buckets: Bucket[], say: (share: string, bucket: string) => string): string | undefined {
  const total = buckets.reduce((sum, { count }) => sum + count, 0);
  if (total === 0) return undefined;
  const longest = buckets.reduce((most, each) => (each.count > most.count ? each : most));
  // Rounding must not hide the last image of another bar
  const share = longest.count === total ? 'All' : `${Math.min(99, Math.max(1, Math.round((100 * longest.count) / total)))}% of the`;
  return say(share, longest.bucket);
}

/** The first number that fits, in full or as 1.2K, or nothing. `room` is in characters. */
export function shortCount(count: number, room: number): string | undefined {
  return [count.toLocaleString(), count.toLocaleString(undefined, { notation: 'compact', maximumFractionDigits: 1 }), count.toLocaleString(undefined, { notation: 'compact', maximumFractionDigits: 0 })].find((text) => text.length <= room);
}
