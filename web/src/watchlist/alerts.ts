// Price alerts: which ones have been reached. Checked only while the app is open.
import { useSyncExternalStore } from "react";
import type { UserData } from "../../../shared/types.ts";
import { mine } from "../who.ts";
import type { Quotes } from "./quotes.ts";

export type Alert = UserData["alerts"][number];
export type Hit = { price: number; at: number; seen?: boolean };
/** A level counts as reached at the price itself, not only past it. */
export const reached = (a: Alert, price: number) => (a.above !== null && price >= a.above) || (a.below !== null && price <= a.below);

// Kept on this device, apart from the synced data: it only says what this screen has already shown.
const KEY = mine("deep-screener-alerts");
const read = (): Record<string, Hit> => { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}"); } catch { return {}; } };
let hits = read();
const listeners = new Set<() => void>();
function save(next: Record<string, Hit>) {
  hits = next;
  try { localStorage.setItem(KEY, JSON.stringify(hits)); } catch { /* private browsing */ }
  listeners.forEach((f) => f());
}
if (typeof addEventListener === "function") addEventListener("storage", (e) => { if (e.key === KEY) { hits = read(); listeners.forEach((f) => f()); } });
export const useHits = () => useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f); }, () => hits);

/** Records newly reached alerts and forgets deleted ones. Each alert is reported once, until it's set again. */
export function check(alerts: Alert[], quotes: Quotes) {
  const next = Object.fromEntries(Object.entries(hits).filter(([id]) => alerts.some((a) => a.id === id)));
  for (const a of alerts) { const q = quotes[a.symbol]; if (q && !next[a.id] && reached(a, q.price)) next[a.id] = { price: q.price, at: q.time }; }
  const changed = Object.keys(next).join() !== Object.keys(hits).join();
  if (changed) save(next);
}
export const markSeen = (id: string) => { if (hits[id]) save({ ...hits, [id]: { ...hits[id], seen: true } }); };
