// What several stock tabs share: price history, dollar figures, address settings and sector medians.
import { useMemo } from "react";
import { METRIC } from "../../../shared/metrics.ts";
import type { Chart, Company, ScreenerData, Value } from "../../../shared/types.ts";
import { useJson } from "../data.ts";
import { replace, useUrl } from "../nav.tsx";
import { indexOf, useScreener } from "../screenerData.ts";
import { dividendRecord, inDollars, knownFigures, median, multipleHistory, regularOnly, summarise, withShares, type Multiple, type Summary } from "./calc.ts";

const HOUR = 3600_000;
/** Everything that depends on the company but not on the live price, so price updates stay cheap. */
export function useBasics(company: Company) {
  const { data: chart, error, retry } = useJson<Chart>(`/api/chart/${company.symbol}?range=MAX`, HOUR);
  const basics = useMemo(() => {
    const { company: c, estimated } = withShares(inDollars(company), chart?.dividends ?? []);
    const price = chart?.points.at(-1)?.[1] ?? null;
    return { c, estimated, known: knownFigures(c), regular: regularOnly(chart?.dividends ?? [], price), dividends: chart ? dividendRecord(chart.dividends, chart.points[0]?.[0] ?? Date.now() / 1000, Date.now(), price) : null };
  }, [company, chart]);
  return { ...basics, chart, error, retry };
}
export type Basics = ReturnType<typeof useBasics>;

const USUAL = ["pe", "ps", "pb", "pfcf", "evEbitda", "dividendYield"] as const satisfies Multiple[];
export function useUsual({ c, chart, known, regular }: Basics): Partial<Record<Multiple, Summary>> {
  return useMemo(() => {
    if (!chart) return {};
    const points = chart.points.slice(-122);
    // Past years count one class of shares only and today's value counts them all, so ratios built on it can't be compared.
    const fair = c.mixedShares ? (["pe", "dividendYield"] as const) : USUAL;
    return Object.fromEntries(fair.map((k) => [k, summarise(multipleHistory(k, points, known, regular), 10, null)]));
  }, [c, chart, known, regular]);
}
/** The middle of the last ten yearly figures, once there are at least five. */
export const usualOf = (row: Value[] | undefined): Value => { const v = (row ?? []).slice(-10).filter((x) => x !== null); return v.length >= 5 ? median(v) : null; };

const medians = new WeakMap<ScreenerData, Map<string, Value>>();
export function sectorMedian(data: ScreenerData, sector: string, metric: string): Value {
  let map = medians.get(data);
  if (!map) medians.set(data, map = new Map());
  const key = `${sector}|${metric}`;
  if (!map.has(key)) {
    const v = (data.values[metric] ?? []).filter((x, i) => x !== null && data.sector[i] === sector);
    map.set(key, v.length >= 5 ? median(v) : null);
  }
  return map.get(key)!;
}
export function useSector(company: Company) {
  const { data } = useScreener();
  return useMemo(() => {
    const row = data ? indexOf(data, company.symbol) : -1, sector = company.sector ?? (data && row >= 0 ? data.sector[row] : undefined);
    return { data, row, sector, of: (metric: string): Value => (data && sector ? sectorMedian(data, sector, metric) : null) };
  }, [data, company]);
}

/** Keeps a choice in the address, so Back, refresh and links bring it back. */
export function useParam<T extends string>(name: string, options: readonly T[], fallback: T): [T, (v: T) => void] {
  const { query } = useUrl(), asked = query.get(name) as T;
  return [options.includes(asked) ? asked : fallback, (v) => {
    const q = new URLSearchParams(location.search);
    if (v === fallback) q.delete(name); else q.set(name, v);
    replace(location.pathname + (q.size ? `?${q}` : ""));
  }];
}
export const helpFor = (id: string) => METRIC[id]?.help ?? "";

/** Says how a foreign company's numbers were turned into dollars, or why they couldn't be. */
export function ForeignNote({ company }: { company: Company }) {
  if (!company.currency && company.adrRatio !== null) return null;
  return (
    <p className="stk-note">
      {company.currency && <>{company.name} reports in {company.currency}. {company.usdRate ? <>Dollar figures here use today's rate (1 {company.currency} = ${company.usdRate.toPrecision(3)}) for every year.</> : "No exchange rate is available, so dollar figures are blank."} </>}
      {company.adrRatio === null ? "We don't know how many of its ordinary shares one US-listed share stands for, so market cap and price ratios are left blank."
        : company.adrRatio !== undefined && company.adrRatio !== 1 && <>One US-listed share stands for {company.adrRatio} ordinary {company.adrRatio === 1 ? "share" : "shares"}; per-share figures are for the US-listed share.</>}
    </p>
  );
}
