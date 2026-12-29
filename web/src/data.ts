import { useEffect, useState } from "react";
import type { Quote } from "../../shared/types.ts";
import { onChanged, startOver } from "./kept.ts";

const saved = new Map<string, { at: number; data: unknown }>();

// Several parts of a page often ask for the same thing at once, so they share one request.
const underway = new Map<string, Promise<unknown>>();
export function getJson<T>(url: string): Promise<T> {
  const same = underway.get(url);
  if (same) return same as Promise<T>;
  const request = load<T>(url).finally(() => underway.delete(url));
  underway.set(url, request);
  return request;
}

async function load<T>(url: string): Promise<T> {
  const res = await fetch(url).catch(() => { throw new Error("Couldn't reach Deep Screener. Check your connection and try again."); });
  if (res.status === 401) { void startOver(); throw new Error("Logged out"); }
  const body = await res.json().catch(() => null);
  if (!res.ok || body === null) throw new Error(body?.error ?? "Couldn't load this. Check your connection and try again.");
  return body;
}

const watching = new Set<(url: string, data: unknown) => void>();
/** An answer from before if it's recent enough, or a new one. */
export async function keptJson<T>(url: string, maxAge: number): Promise<T> {
  const hit = saved.get(url);
  if (hit && Date.now() - hit.at < maxAge) return hit.data as T;
  const data = await getJson<T>(url);
  saved.set(url, { at: Date.now(), data });
  return data;
}
/** Loads a file before anyone asks for it. */
export const preload = async (url: string) => { if (!saved.has(url)) { const data = await getJson(url); saved.set(url, { at: Date.now(), data }); } };
// The copy on this device was shown first, and newer figures have arrived since.
onChanged(async (url) => {
  await underway.get(url)?.catch(() => {});
  const data = await getJson(url).catch(() => null);
  if (data === null) return;
  saved.set(url, { at: Date.now(), data });
  watching.forEach((f) => f(url, data));
});

/** Loads JSON and keeps showing the previous answer while a new one is on its way. */
export function useJson<T>(url: string | null, maxAge = 300_000) {
  const fresh = () => { const hit = url ? saved.get(url) : undefined; return hit && Date.now() - hit.at < maxAge ? hit : undefined; };
  // Something already loaded shows at once, so going back doesn't flash an empty page.
  const [state, set] = useState<{ url: string | null; data?: T; error?: string }>(() => { const hit = fresh(); return hit ? { url, data: hit.data as T } : { url: null }; });
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!url) return;
    let live = true;
    const hit = fresh();
    if (hit) { set((s) => (s.url === url && s.data === hit.data ? s : { url, data: hit.data as T })); return; }
    getJson<T>(url).then(
      (data) => { saved.set(url, { at: Date.now(), data }); if (live) set({ url, data }); },
      (e: Error) => { if (live) set({ url, error: e.message }); },
    );
    return () => { live = false; };
  }, [url, tries]);
  useEffect(() => {
    const swap = (changed: string, data: unknown) => { if (changed === url) set({ url, data: data as T }); };
    watching.add(swap);
    return () => { watching.delete(swap); };
  }, [url]);
  return { data: state.data, error: state.url === url ? state.error : undefined, loading: state.url !== url, retry: () => { set({ url: null }); setTries((n) => n + 1); } };
}

/** Live price: every 5 seconds while trading, once a minute when the price has stopped moving. */
export function useQuote(symbol: string | undefined) {
  const [state, set] = useState<{ symbol?: string; quote?: Quote; error?: string }>({});
  useEffect(() => {
    if (!symbol) return;
    let live = true, timer = 0;
    const tick = async () => {
      let wait = 5000;
      if (!document.hidden) {
        try {
          const quote = await getJson<Quote>(`/api/quote/${symbol}`);
          if (!live) return;
          set({ symbol, quote });
          if (quote.checkedAt - quote.time > 20 * 60_000) wait = 60_000;
        } catch (e) {
          if (!live) return;
          set((s) => ({ symbol, quote: s.symbol === symbol ? s.quote : undefined, error: (e as Error).message }));
          wait = 15_000;
        }
      }
      if (live) timer = window.setTimeout(tick, wait);
    };
    const wake = () => { if (!document.hidden) { clearTimeout(timer); void tick(); } };
    void tick();
    document.addEventListener("visibilitychange", wake);
    return () => { live = false; clearTimeout(timer); document.removeEventListener("visibilitychange", wake); };
  }, [symbol]);
  return state.symbol === symbol ? state : {};
}
