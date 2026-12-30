// Combines changes made on two devices. `base` is what both had when they last agreed, so something missing
// from one side but present in `base` was deleted there, and something only one side has was added there.
import type { UserData } from "../../shared/types.ts";

/** Same content, whatever order the keys are in. */
export const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => same(x[k], y[k]));
};

/** Picks one value when both sides may have changed it. */
type Both<T> = (base: T | undefined, mine: T, theirs: T) => T;
function pick<T>(base: T | undefined, mine: T | undefined, theirs: T | undefined, both: Both<T>): T | undefined {
  if (same(mine, theirs) || same(theirs, base)) return mine;
  if (same(mine, base)) return theirs;
  // Changed on one side and deleted on the other: keep the change, so nothing is lost.
  if (mine === undefined || theirs === undefined) return mine ?? theirs;
  return both(base, mine, theirs);
}
function items<T>(base: T[], mine: T[], theirs: T[], id: (x: T) => string, both: Both<T>): T[] {
  if (same(mine, theirs) || same(theirs, base)) return mine;
  if (same(mine, base)) return theirs;
  const by = (list: T[]) => new Map(list.map((x) => [id(x), x])), b = by(base), m = by(mine), t = by(theirs);
  return [...new Set([...m.keys(), ...t.keys()])].flatMap((k) => { const v = pick(b.get(k), m.get(k), t.get(k), both); return v === undefined ? [] : [v]; });
}
function record(base: Record<string, any>, mine: Record<string, any>, theirs: Record<string, any>, both: Both<any>): Record<string, any> {
  return Object.fromEntries([...new Set([...Object.keys(mine), ...Object.keys(theirs)])].flatMap((k) => { const v = pick(base[k], mine[k], theirs[k], both); return v === undefined ? [] : [[k, v]]; }));
}

export function mergeUser(base: UserData | null, mine: UserData, theirs: UserData): UserData {
  const b: Partial<UserData> = base ?? {}, newer = mine.updatedAt >= theirs.updatedAt, latest = <T>(_: T | undefined, m: T, t: T) => (newer ? m : t);
  const self = (s: string) => s, byId = (x: { id: string }) => x.id;
  // Parts added to UserData later that this version doesn't know about are kept too.
  const rest = record(b, mine, theirs, latest) as UserData;
  return {
    ...rest, version: 1, updatedAt: Math.max(mine.updatedAt, theirs.updatedAt),
    watchlists: items(b.watchlists ?? [], mine.watchlists, theirs.watchlists, byId, (o, m, t) =>
      ({ ...record(o ?? {}, m, t, latest), symbols: items(o?.symbols ?? [], m.symbols, t.symbols, self, latest) }) as typeof m),
    screens: items(b.screens ?? [], mine.screens, theirs.screens, byId, latest),
    holdings: items(b.holdings ?? [], mine.holdings, theirs.holdings, byId, latest),
    alerts: items(b.alerts ?? [], mine.alerts, theirs.alerts, byId, latest),
    recent: items(b.recent ?? [], mine.recent, theirs.recent, self, latest).slice(0, 12),
    // Two versions of a note: keep both texts, unless one already contains the other.
    notes: record(b.notes ?? {}, mine.notes, theirs.notes, (_, m: string, t: string) => (m.includes(t) ? m : t.includes(m) ? t : newer ? `${m}\n\n${t}` : `${t}\n\n${m}`)),
    settings: record(b.settings ?? {}, mine.settings, theirs.settings, latest) as UserData["settings"],
  };
}
/** Whether the server holds exactly what this device last sent. */
export const landed = (sent: UserData | null, server: UserData) => !!sent && same({ ...sent, updatedAt: 0 }, { ...server, updatedAt: 0 });
