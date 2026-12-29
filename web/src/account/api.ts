// Talking to the server about logins and accounts.
import { useCallback, useEffect, useState } from "react";
import { startOver } from "../kept.ts";

export type Device = { id: string; name: string; device: string; place: string; created: number; used: number; current: boolean };
export type Person = { id: string; username: string; label: string; created: number; seen: number | null; blocked: boolean; owner: boolean; /** How many devices may be logged in at once. The owner has no limit. */ allowed: number | null; devices: Device[] };
export type Waiting = { id: string; label: string; created: number; expires: number; reset: boolean };
export type NewLink = { id: string; token: string; label: string; expires: number };

export async function call<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, { method, cache: "no-store", ...(body !== undefined && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) })
    .catch(() => { throw new Error("Couldn't reach Deep Screener. Check your connection and try again."); });
  if (res.status === 401) { void startOver(); throw new Error("Logged out"); }
  const answer = await res.json().catch(() => null);
  if (!res.ok || answer === null) throw new Error(answer?.error ?? "That didn't work. Try again.");
  return answer;
}

/** Always asks the server: a list of logins from a few minutes ago would be misleading. */
export function useList<T>(path: string) {
  const [data, set] = useState<T>(), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const load = useCallback(() => call<T>("GET", path).then((d) => { set(d); setError(""); }, (e: Error) => setError(e.message)), [path]);
  useEffect(() => { void load(); }, [load]);
  /** Makes a change, then shows how things stand. Gives back the answer, or undefined if it failed. */
  const act = async <R,>(method: string, to: string, body?: unknown): Promise<R | undefined> => {
    setBusy(true); setError("");
    try { const answer = await call<R>(method, to, body); await load(); return answer; }
    catch (e) { setError((e as Error).message); return undefined; }
    finally { setBusy(false); }
  };
  return { data, error, busy, act, load };
}

export const day = (t: number) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: new Date(t).getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
export function ago(t: number, now = Date.now()): string {
  const minutes = Math.floor((now - t) / 60_000), hours = Math.floor(minutes / 60), days = Math.floor(hours / 24);
  const say = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"} ago`;
  // The server notes the last use every few minutes, so anything finer would be made up.
  return minutes < 10 ? "Just now" : hours < 1 ? say(minutes, "minute") : days < 1 ? say(hours, "hour") : days < 7 ? say(days, "day") : day(t);
}
