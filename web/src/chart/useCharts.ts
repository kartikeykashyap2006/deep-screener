import { useEffect, useRef, useState } from "react";
import type { Chart, Range } from "../../../shared/types.ts";
import { getJson } from "../data.ts";

const kept = new Map<string, { until: number; chart: Promise<Chart> }>();
function load(symbol: string, range: Range, fresh: boolean): Promise<Chart> {
  const key = `${symbol}:${range}`, hit = kept.get(key);
  if (hit && hit.until > Date.now() && !fresh) return hit.chart;
  const chart = getJson<Chart>(`/api/chart/${symbol}?range=${range}`);
  kept.set(key, { until: Date.now() + (range === "1D" ? 50_000 : 600_000), chart });
  chart.catch(() => kept.delete(key));
  return chart;
}

/** Price history for several tickers over one range. Each arrives on its own, and `failed` lists the ones that didn't. */
export function useCharts(symbols: string[], range: Range, tick = 0) {
  const [state, set] = useState<{ range: Range; charts: Record<string, Chart>; failed: string[] }>({ range, charts: {}, failed: [] });
  const key = symbols.join(), before = useRef(tick), [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    const fresh = before.current !== tick && range === "1D";
    before.current = tick;
    set((s) => (s.range === range ? { ...s, failed: [] } : { range, charts: {}, failed: [] }));
    for (const symbol of key ? key.split(",") : []) load(symbol, range, fresh).then(
      (chart) => { if (live) set((s) => ({ ...s, charts: { ...s.charts, [symbol]: chart } })); },
      () => { if (live) set((s) => ({ ...s, failed: [...s.failed, symbol] })); },
    );
    return () => { live = false; };
  }, [key, range, range === "1D" ? tick : 0, tries]);
  return { ...state, retry: () => setTries((n) => n + 1) };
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
