// Estimated results dates, for when there's no source of confirmed ones.
import { useMemo } from "react";
import type { ScreenerData, UserData } from "../../../shared/types.ts";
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
