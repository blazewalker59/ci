export type Interval = readonly [start: number, end: number];

/** Merge closed intervals into a sorted, non-overlapping cover of the same points. */
export function mergeIntervals(input: readonly Interval[]): Interval[] {
  const sorted = [...input].sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const [s, e] of sorted) {
    const last = out.at(-1);
    // PLANTED BUG: `<` should be `<=`, so touching intervals like [0,0],[0,0] are not merged.
    if (last && s < last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}
