// Estimated results dates, for when there's no source of confirmed ones.
import { useEffect, useMemo, useState } from "react";
import type { Filing, ScreenerData, UserData } from "../../../shared/types.ts";
import { getJson } from "../data.ts";
import { valueOf } from "../screenerData.ts";
import { unwrap } from "./api.ts";
import { estimateReport, sameWeekLastYear, usualWait } from "./dates.ts";

export const LARGE = 1e10;
export type Expected = { symbol: string; name: string; cap: number | null; date: string; quarter?: string; /** Worked out from the company's own dates a year ago. */ past?: boolean };
export const watchedIn = (user: UserData) => [...new Set(user.watchlists.flatMap((w) => w.symbols))];

/** Results announcements among a company's filings, or its quarterly and yearly reports when it doesn't announce separately. */
export function resultDates(filings: Pick<Filing, "form" | "date" | "title">[]): string[] {
  const news = filings.filter((f) => f.form === "8-K" && /quarterly results/i.test(f.title));
  return (news.length >= 4 ? news : filings.filter((f) => /^(10-[QK]|20-F|40-F)$/.test(f.form))).map((f) => f.date);
}

const kept = new Map<string, string[]>();
/** The watched companies' own past dates, two requests at a time. Companies that don't answer keep the rough estimate. */
function usePastDates(symbols: string[]): Map<string, string[]> {
  const key = symbols.slice(0, 20).join(), [turn, setTurn] = useState(0);
  useEffect(() => {
    let live = true;
    const queue = key ? key.split(",").filter((s) => !kept.has(s)) : [];
    const work = async () => {
      for (let s = queue.shift(); s && live; s = queue.shift()) {
        try { const { data } = unwrap<Filing[]>(await getJson(`/api/filings/${encodeURIComponent(s)}`)); kept.set(s, Array.isArray(data) ? resultDates(data) : []); if (live) setTurn((n) => n + 1); } catch { /* rough estimate stays */ }
      }
    };
    void work(); void work();
    return () => { live = false; };
  }, [key]);
  return useMemo(() => new Map(kept), [key, turn]);
}

/** One estimate for every company whose last reported quarter is recent enough, largest first. */
export function useExpected(data: ScreenerData | undefined, now: string, watched: string[], active = true): Expected[] {
  const past = usePastDates(active ? watched : []);
  return useMemo(() => !data || !active ? [] : data.symbol.flatMap((symbol, i): Expected[] => {
    const cap = valueOf(data, "marketCap", i), own = sameWeekLastYear(past.get(symbol) ?? [], now);
    if (own) return [{ symbol, name: data.name[i], cap, date: own, past: true }];
    const guess = estimateReport(data.updated[i], now, usualWait(cap));
    return guess ? [{ symbol, name: data.name[i], cap, ...guess }] : [];
  }).sort((a, b) => (b.cap ?? 0) - (a.cap ?? 0)), [data, now, past, active]);
}
