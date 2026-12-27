// Reading the worker's answers. A source that is missing, switched off or failing all look the same to a page: no data, and a reason.
import type { Maybe } from "../../../shared/types.ts";
import { useEffect, useState } from "react";
import { getJson, useJson } from "../data.ts";

const isMaybe = (x: unknown): x is Maybe<unknown> => typeof x === "object" && x !== null && "available" in x;
export function unwrap<T>(answer: unknown): { data?: T; source?: string; reason?: string } {
  if (answer == null) return {};
  if (!isMaybe(answer)) return { data: answer as T };
  return answer.available ? { data: answer.data as T, source: answer.source } : { reason: answer.reason };
}
export function useSource<T>(url: string | null, maxAge?: number) {
  const { data, error, loading, retry } = useJson<unknown>(url, maxAge);
  return { ...unwrap<T>(error ? undefined : data), error, loading: !!url && loading, retry };
}
/** Only ordinary web links from feeds are followed. */
export const safeUrl = (url: string | undefined) => (url && /^https?:\/\//i.test(url) ? url : undefined);
/** Loads now and again every `every` ms while the page is visible. Keeps the last answer if a refresh fails. */
export function usePolled<T>(url: string | null, every: number): { data?: T; failed: boolean } {
  const [state, set] = useState<{ url: string; data?: T; failed: boolean }>();
  useEffect(() => {
    if (!url) return;
    let live = true;
    const load = () => { if (!document.hidden) getJson<T>(url).then((data) => { if (live) set({ url, data, failed: false }); }, () => { if (live) set((s) => ({ url, data: s?.url === url ? s.data : undefined, failed: true })); }); };
    load();
    const timer = setInterval(load, every);
    document.addEventListener("visibilitychange", load);
    return () => { live = false; clearInterval(timer); document.removeEventListener("visibilitychange", load); };
  }, [url, every]);
  return state && state.url === url ? state : { failed: false };
}
