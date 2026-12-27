// Splits a rectangle into boxes whose areas match their values, keeping the boxes close to square.
export type Box = { x: number; y: number; w: number; h: number };

export function squarify(values: number[], { x, y, w, h }: Box): Box[] {
  const out: Box[] = values.map(() => ({ x, y, w: 0, h: 0 }));
  const order = values.map((_, i) => i).filter((i) => values[i] > 0).sort((a, b) => values[b] - values[a]);
  const total = order.reduce((s, i) => s + values[i], 0);
  if (!total || w <= 0 || h <= 0) return out;
  const scale = (w * h) / total;
  const worst = (sum: number, big: number, small: number, side: number) => Math.max((side * side * big) / (sum * sum), (sum * sum) / (side * side * small));
  for (let at = 0; at < order.length;) {
    // Fill one row along the shorter side, for as long as that keeps its boxes squarer.
    const side = Math.min(w, h), big = values[order[at]] * scale;
    let end = at + 1, sum = big;
    while (end < order.length) {
      const next = values[order[end]] * scale;
      if (worst(sum + next, big, next, side) > worst(sum, big, values[order[end - 1]] * scale, side)) break;
      sum += next; end++;
    }
    const deep = end === order.length ? Math.max(w, h) : sum / side;
    let along = 0;
    for (; at < end; at++) {
      const len = (values[order[at]] * scale) / (sum / side);
      out[order[at]] = w >= h ? { x, y: y + along, w: deep, h: len } : { x: x + along, y, w: len, h: deep };
      along += len;
    }
    if (w >= h) { x += deep; w -= deep; } else { y += deep; h -= deep; }
  }
  return out;
}

export type Leaf<T> = Box & { item: T };
export type Branch<T> = Box & { name: string; value: number; header: number; children: Branch<T>[]; leaves: Leaf<T>[] };
const inset = (b: Box, gap: number, header = 0): Box => ({ x: b.x + gap, y: b.y + gap + header, w: Math.max(0, b.w - gap * 2), h: Math.max(0, b.h - gap * 2 - header) });

/** Groups items by each level in turn (sector, then industry) and lays the groups out inside each other. */
export function nest<T>(items: T[], size: (t: T) => number, levels: { by: (t: T) => string; gap: number; header: (b: Box, name: string) => number }[], box: Box): { branches: Branch<T>[]; leaves: Leaf<T>[] } {
  const [level, ...rest] = levels;
  if (!level) return { branches: [], leaves: squarify(items.map(size), box).map((b, i) => ({ ...b, item: items[i] })).filter((b) => b.w > 0 && b.h > 0) };
  const lists = new Map<string, T[]>();
  for (const t of items) { const key = level.by(t), list = lists.get(key); if (list) list.push(t); else lists.set(key, [t]); }
  const groups = [...lists].map(([name, list]) => ({ name, list, value: list.reduce((s, t) => s + size(t), 0) }));
  const boxes = squarify(groups.map((g) => g.value), box);
  const branches = groups.map((g, i): Branch<T> => {
    const header = level.header(boxes[i], g.name), inner = nest(g.list, size, rest, inset(boxes[i], level.gap, header));
    return { ...boxes[i], name: g.name, value: g.value, header, children: inner.branches, leaves: inner.leaves };
  }).filter((b) => b.w > 0 && b.h > 0);
  return { branches, leaves: [] };
}
