// Estimated results dates, for when there's no source of confirmed ones.
import { useMemo } from "react";
import type { EarningsEvent, ScreenerData, UserData } from "../../../shared/types.ts";
import { valueOf } from "../screenerData.ts";
import { estimateReport, nextExpected, usualWait } from "./dates.ts";

export const LARGE = 1e10;
export type Expected = { symbol: string; name: string; cap: number | null; date: string; quarter?: string; when?: "before" | "after" | ""; /** Worked out from the company's own dates a year ago. */ past?: boolean };
export const watchedIn = (user: UserData) => [...new Set(user.watchlists.flatMap((w) => w.symbols))];

/** One estimate for every company whose last reported quarter is recent enough, largest first. */
export function useExpected(data: ScreenerData | undefined, now: string, active = true): Expected[] {
  return useMemo(() => !data || !active ? [] : data.symbol.flatMap((symbol, i): Expected[] => {
    const cap = valueOf(data, "marketCap", i), own = nextExpected(data.results?.[i], now), about = { symbol, name: data.name[i], cap };
    if (own) return [{ ...about, ...own, past: true }];
    const guess = estimateReport(data.updated[i], now, usualWait(cap));
    return guess ? [{ ...about, ...guess }] : [];
  }).sort((a, b) => (b.cap ?? 0) - (a.cap ?? 0)), [data, now, active]);
}

/** Some listings give a foreign company's figures in its own money (Kaspi: $1.23 trillion). A quarter above a whole year's sales in dollars is one of those, so its amounts are left out. */
export function inDollars<T extends EarningsEvent>(e: T, yearly: number | null): T {
  const most = Math.max(e.revenueEstimate ?? 0, e.revenueActual ?? 0);
  return yearly !== null && most > 1e8 && most > yearly ? { ...e, revenueEstimate: null, revenueActual: null, epsEstimate: null, epsActual: null } : e;
}
