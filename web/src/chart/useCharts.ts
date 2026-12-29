import { useEffect, useRef, useState } from "react";
import type { Chart, Range, Step } from "../../../shared/types.ts";
import { keptJson } from "../data.ts";
import { stepFor } from "./math.ts";

export const chartUrl = (symbol: string, range: Range, step?: Step) => `/api/chart/${symbol}?range=${range}${step ? `&step=${step}` : ""}`;
const EMPTY: string[] = [];

/** Price history for several tickers over one range. Each arrives on its own, and `failed` lists the ones that didn't. */
export function useCharts(symbols: string[], range: Range, tick = 0, step?: Step) {
  const [state, set] = useState<{ range: Range; step?: Step; charts: Record<string, Chart>; failed: string[] }>({ range, charts: {}, failed: [] });
  const key = symbols.join(), before = useRef(tick), [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    const fresh = before.current !== tick && range === "1D";
    before.current = tick;
    set((s) => (s.range === range && s.step === step ? { ...s, failed: [] } : { range, step, charts: {}, failed: [] }));
    for (const symbol of key ? key.split(",") : []) keptJson<Chart>(chartUrl(symbol, range, step), fresh ? 0 : range === "1D" ? 50_000 : 600_000).then(
      (chart) => { if (live) set((s) => ({ ...s, charts: { ...s.charts, [symbol]: chart } })); },
      () => { if (live) set((s) => ({ ...s, failed: [...s.failed, symbol] })); },
    );
    return () => { live = false; };
  }, [key, range, step, range === "1D" ? tick : 0, tries]);
  return { ...state, retry: () => setTries((n) => n + 1) };
}

/** The same, in steps small enough for the newest of them. Until those are here it gives the usual ones. */
export function useFitted(symbols: string[], range: Range, tick = 0) {
  const usual = useCharts(symbols, range, tick), here = usual.range === range && symbols.every((s) => usual.charts[s] || usual.failed.includes(s));
  const step = here ? stepFor(range, symbols.map((s) => usual.charts[s])) : undefined, fine = useCharts(step ? symbols : EMPTY, range, tick, step);
  return step && fine.range === range && fine.step === step && symbols.every((s) => fine.charts[s] || usual.failed.includes(s)) ? { ...fine, failed: usual.failed, settled: true } : { ...usual, step: undefined, settled: here && (!step || fine.failed.length > 0) };
}

/** Gives each ticker a colour number from 1 up and keeps it while the ticker stays, so removing one never repaints the rest. */
export function useSlots(symbols: string[]): Record<string, number> {
  const held = useRef<Record<string, number>>({});
  const next: Record<string, number> = {};
  for (const s of symbols) if (held.current[s]) next[s] = held.current[s];
  for (const s of symbols) if (!next[s]) { const used = Object.values(next); let n = 1; while (used.includes(n)) n++; next[s] = n; }
  if (JSON.stringify(next) !== JSON.stringify(held.current)) held.current = next;
  return held.current;
}
