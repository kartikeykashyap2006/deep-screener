// What the person saves: watchlists, screens, notes and settings. Kept on this device first, then
// shared with their other devices in the background.
import { useSyncExternalStore } from "react";
import type { UserData } from "../../shared/types.ts";
import { landed, mergeUser, same } from "./storeMerge.ts";
import { startOver } from "./kept.ts";
import { mine, who } from "./who.ts";

const KEY = mine("deep-screener");
const empty = (): UserData => ({ version: 1, updatedAt: 0, watchlists: [{ id: "main", name: "Watchlist", symbols: [] }], screens: [], notes: {}, holdings: [], alerts: [], recent: [], settings: { theme: "system" } });

function read(): UserData {
  try { return { ...empty(), ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }; } catch { return empty(); }
}
let data = read(), onDisk = true;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((f) => f());
function put(next: UserData) {
  data = next;
  try { localStorage.setItem(KEY, JSON.stringify(data)); onDisk = true; } catch { onDisk = false; /* private browsing: keep it for this visit */ }
  tell();
}

export const getUser = () => data;
/** Changes saved data. Pass a function that returns the parts to replace. */
export function saveUser(change: (d: UserData) => Partial<UserData>) {
  put({ ...data, ...change(data), updatedAt: Date.now() });
  // Not saved everywhere until it has been sent.
  if (status.state === "synced") report({ ...status, state: "syncing" });
  soon(1500);
}
export function useUser(): UserData {
  return useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f); }, getUser);
}
addEventListener("storage", (e) => { if (e.key === KEY) { data = read(); tell(); } });

export const newId = () => crypto.randomUUID().slice(0, 8);
export const isWatched = (d: UserData, symbol: string, list = d.watchlists[0]?.id) => d.watchlists.find((w) => w.id === list)?.symbols.includes(symbol) ?? false;
export const toggleWatched = (symbol: string, list = getUser().watchlists[0]?.id) =>
  saveUser((d) => ({ watchlists: d.watchlists.map((w) => w.id !== list ? w : { ...w, symbols: w.symbols.includes(symbol) ? w.symbols.filter((s) => s !== symbol) : [...w.symbols, symbol] }) }));
/** Takes a company off a list. Its alerts go too when no other list and no holding has it; a note is kept and is back when the company is. Hands back a way to undo it. */
export function unfollow(symbol: string, list: string): { alerts: number; undo: () => void } {
  const was = getUser(), at = was.watchlists.find((w) => w.id === list)?.symbols.indexOf(symbol) ?? -1;
  if (at < 0) return { alerts: 0, undo: () => {} };
  const kept = was.watchlists.some((w) => w.id !== list && w.symbols.includes(symbol)) || was.holdings.some((h) => h.symbol === symbol);
  const gone = kept ? [] : was.alerts.filter((a) => a.symbol === symbol), ids = new Set(gone.map((a) => a.id));
  saveUser((d) => ({ watchlists: d.watchlists.map((w) => (w.id === list ? { ...w, symbols: w.symbols.filter((s) => s !== symbol) } : w)), alerts: d.alerts.filter((a) => !ids.has(a.id)) }));
  return { alerts: gone.length, undo: () => saveUser((d) => ({
    watchlists: d.watchlists.map((w) => (w.id === list && !w.symbols.includes(symbol) ? { ...w, symbols: [...w.symbols.slice(0, at), symbol, ...w.symbols.slice(at)] } : w)),
    alerts: [...d.alerts, ...gone.filter((a) => !d.alerts.some((x) => x.id === a.id))],
  })) };
}
export const addRecent = (symbol: string) => { if (data.recent[0] !== symbol) saveUser((d) => ({ recent: [symbol, ...d.recent.filter((s) => s !== symbol)].slice(0, 12) })); };

// ---- Sharing with the person's other devices
/** local: kept on this device only. offline: will be sent when the connection is back. */
export type SyncStatus = { state: "local" | "syncing" | "synced" | "offline" | "failed"; at?: number; message?: string };
type Agreed = { updatedAt: number; data: UserData | null };
const AGREED = mine("deep-screener-synced"), SENT = mine("deep-screener-sent"), NEVER: Agreed = { updatedAt: 0, data: null };
let status: SyncStatus = { state: "local" }, agreed = NEVER, timer = 0, running = false, again = false, off = false, looked = 0;
const watchers = new Set<() => void>();
const report = (next: SyncStatus) => { if (!same(next, status)) { status = next; watchers.forEach((f) => f()); } };
/** Whether saved data has reached the other devices. */
export const useSyncStatus = (): SyncStatus => useSyncExternalStore((f) => { watchers.add(f); return () => watchers.delete(f); }, () => status);

/** Another tab may have changed either part, so always look at both together. */
function refresh() {
  if (!onDisk) return;
  try { agreed = JSON.parse(localStorage.getItem(AGREED) ?? "null") ?? NEVER; } catch { /* keep the one in memory */ }
  const now = read();
  if (!same(now, data)) { data = now; tell(); }
}
function agree(next: Agreed) {
  agreed = next;
  try { localStorage.setItem(AGREED, JSON.stringify(next)); localStorage.removeItem(SENT); } catch { /* in memory is enough for this visit */ }
}
/** Combines what the server has with changes made here. Saved before `agree`, so a second tab never mistakes additions for deletions. */
function absorb(server: Agreed) {
  refresh();
  // What the server has is what this device sent, but its answer never arrived. Then nothing changed elsewhere, and merging
  // would take a company added back in the meantime for one deleted on another device.
  let sent: UserData | null = null;
  try { sent = JSON.parse(localStorage.getItem(SENT) ?? "null"); } catch { /* merge as usual */ }
  if (server.data && server.updatedAt !== agreed.updatedAt && !landed(sent, server.data)) {
    const merged = mergeUser(agreed.data ?? empty(), data, server.data);
    if (!same(merged, data)) put(merged);
  }
  agree(server);
}
const pending = () => !same({ ...data, updatedAt: 0 }, { ...(agreed.data ?? empty()), updatedAt: 0 });
/** Says whose lists these are. If someone else has logged in here meanwhile, the server refuses instead of mixing them. */
const AS = { "X-Person": who };
const send = (keepalive = false) => {
  try { localStorage.setItem(SENT, JSON.stringify(data)); } catch { /* only helps after a lost answer */ }
  return fetch("/api/user", { method: "PUT", headers: { ...AS, "Content-Type": "application/json" }, body: JSON.stringify({ base: agreed.updatedAt, data }), keepalive });
};

/** The session ended. Changes are safe on this device, and the login page leads back here. */
const locked = (res: Response) => { if (res.status === 401) void startOver(); return res; };

async function sync(look: boolean) {
  if (off) return;
  if (running) { again = true; return; }
  running = true;
  clearTimeout(timer);
  try {
    refresh();
    if (look || pending()) report({ ...status, state: "syncing" });
    if (look) {
      const res = locked(await fetch("/api/user", { headers: AS }));
      if (res.status === 404) { off = true; report({ state: "local" }); return; }
      if (!res.ok) throw new Error(String(res.status));
      looked = Date.now();
      absorb(await res.json());
    }
    for (let tries = 0; pending() && tries < 5; tries++) {
      const sent = data, res = locked(await send());
      if (res.status === 404) { off = true; report({ state: "local" }); return; }
      if (res.status === 409) { absorb(await res.json()); continue; }
      if (res.status === 400 || res.status === 413) { report({ state: "failed", message: (await res.json().catch(() => null))?.error ?? "This couldn't be shared with your other devices." }); return; }
      if (!res.ok) throw new Error(String(res.status));
      agree({ updatedAt: (await res.json()).updatedAt, data: sent });
    }
    report({ state: "synced", at: Date.now() });
  } catch {
    report({ state: "offline", at: status.at });
    timer = window.setTimeout(() => void sync(true), 30_000);
  } finally {
    running = false;
    if (again) { again = false; soon(300); }
  }
}
function soon(ms: number) {
  if (off) return;
  clearTimeout(timer);
  timer = window.setTimeout(() => void sync(false), ms);
}
const look = () => { if (!document.hidden && Date.now() - looked > 10_000) void sync(true); };
addEventListener("focus", look);
addEventListener("online", () => void sync(true));
// "Back" can bring this page up from the browser's memory after a logout. Asking the server leads to the login page then.
addEventListener("pageshow", (e) => { if (e.persisted) void sync(true); });
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) { look(); return; }
  // A phone may close the page right after this, so don't wait. Larger data goes on the next visit.
  refresh();
  if (!off && !running && pending() && JSON.stringify(data).length < 60_000) { clearTimeout(timer); void send(true).then(() => soon(300), () => {}); }
});
timer = window.setTimeout(() => void sync(true), 0);
