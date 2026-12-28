// Remembers what each saved screen found, to say what's new the next time. Kept on this device only.
import { mine } from "../who.ts";
const KEY = mine("deep-screener-seen");
type Found = { day: string; symbols: string[] };
type Seen = Record<string, { now: Found; before?: Found }>;
const read = (): Seen => { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {}; } catch { return {}; } };
const write = (s: Seen) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* full or private: only the comparison is lost */ } };
export const today = () => new Date().toLocaleDateString("sv");

/** Notes today's results. The comparison is with the last earlier day the screen was opened, so it lasts all day. */
export function remember(id: string, symbols: string[], fresh = false) {
  const all = read(), old = all[id], day = today();
  all[id] = { now: { day, symbols }, before: fresh || !old ? undefined : old.now.day === day ? old.before : old.now };
  write(all);
}
export function forget(id: string) { const all = read(); delete all[id]; write(all); }
/** Companies that joined or left since the last earlier visit, or null when there's nothing to compare with. */
export function changes(id: string, symbols: string[]): { since: string; added: string[]; gone: string[] } | null {
  const seen = read()[id], base = seen && (seen.now.day === today() ? seen.before : seen.now);
  if (!base) return null;
  const was = new Set(base.symbols), is = new Set(symbols);
  return { since: base.day, added: symbols.filter((s) => !was.has(s)), gone: base.symbols.filter((s) => !is.has(s)) };
}
