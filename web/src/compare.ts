/** Change from the earlier point to the later one, whichever way you dragged. */
export function compare(points: [number, number][], a: number, b: number) {
  const from = Math.min(a, b), to = Math.max(a, b), start = points[from][1], end = points[to][1];
  return { from, to, start, end, change: end - start, ratio: end / start - 1, days: Math.round((points[to][0] - points[from][0]) / 86400) };
}
