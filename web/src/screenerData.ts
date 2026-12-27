// The one table behind the screener, heat map, watchlist and peers. Loaded once and shared.
import { useMemo } from "react";
import type { ScreenerData, Value } from "../../shared/types.ts";
import { useJson } from "./data.ts";

const positions = new WeakMap<ScreenerData, Map<string, number>>();
export const indexOf = (data: ScreenerData, symbol: string): number => {
  let map = positions.get(data);
  if (!map) positions.set(data, map = new Map(data.symbol.map((s, i) => [s, i])));
  return map.get(symbol) ?? -1;
};
export const valueOf = (data: ScreenerData, metric: string, row: number): Value => data.values[metric]?.[row] ?? null;
export function useScreener() {
  const { data, error, retry } = useJson<ScreenerData>("/data/screener.json", 3600_000);
  return useMemo(() => ({ data, error, retry }), [data, error]);
}
