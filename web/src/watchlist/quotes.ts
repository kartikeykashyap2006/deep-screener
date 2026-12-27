import { useEffect, useState } from "react";
import type { MiniQuote } from "../../../shared/types.ts";
import { getJson } from "../data.ts";

export type Quotes = Record<string, MiniQuote>;
const PER_CALL = 50, STALE = 20 * 60_000;
// Shared, so moving between tabs shows the last prices at once.
const latest: Quotes = {};

/** Live prices for many tickers: every 15 seconds while trading, once a minute when prices have stopped, never in the background. */
export function useQuotes(symbols: string[]) {
  const key = [...new Set(symbols)].sort().join();
  const [state, set] = useState<{ quotes: Quotes; error?: string; checked?: number }>({ quotes: latest });
  useEffect(() => {
    if (!key) return;
    const all = key.split(",");
    let live = true, timer = 0;
    const tick = async () => {
      let wait = 15_000;
      if (!document.hidden) {
        const groups = Array.from({ length: Math.ceil(all.length / PER_CALL) }, (_, i) => all.slice(i * PER_CALL, (i + 1) * PER_CALL));
        const answers = await Promise.allSettled(groups.map((g) => getJson<Quotes>(`/api/quotes?symbols=${g.map(encodeURIComponent).join(",")}`)));
        for (const a of answers) if (a.status === "fulfilled") Object.assign(latest, a.value);
        const failed = answers.find((a) => a.status === "rejected");
        if (!live) return;
        set({ quotes: { ...latest }, error: failed ? "Live prices aren't available right now." : undefined, checked: Date.now() });
        if (failed || all.every((s) => !latest[s] || Date.now() - latest[s].time > STALE)) wait = 60_000;
      }
      if (live) timer = window.setTimeout(tick, wait);
    };
    const wake = () => { if (!document.hidden) { clearTimeout(timer); void tick(); } };
    void tick();
    document.addEventListener("visibilitychange", wake);
    return () => { live = false; clearTimeout(timer); document.removeEventListener("visibilitychange", wake); };
  }, [key]);
  return state;
}
export const dayChange = (q: MiniQuote | undefined) => (q && q.previousClose ? q.price / q.previousClose - 1 : null);
/** "Live" or the time of the last trade, for a note under the prices. */
export function asOf(quotes: Quotes, symbols: string[]): string {
  const time = Math.max(0, ...symbols.map((s) => quotes[s]?.time ?? 0));
  if (!time) return "";
  const when = new Date(time).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return Date.now() - time > STALE ? `Prices at ${when}, the last trade` : `Live prices, ${when}`;
}
