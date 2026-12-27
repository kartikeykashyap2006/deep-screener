// The whole page state lives in the address, so Back, refresh and shared links always show the same thing.
import { useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { METRIC, SERIES } from "../../../shared/metrics.ts";
import type { Filter, Screen } from "../../../shared/types.ts";
import { replace, useUrl } from "../nav.tsx";
import { filterParam, filtersFrom, isText, READY_SCREENS, screenUrl, type ReadyScreen, type Sort, type YearsFilter } from "../screens.ts";

/** Saved screens also remember the open view and whether companies with missing figures were let in. */
export type SavedScreen = Screen & { view?: string; includeMissing?: boolean };
export type Show = "" | "table" | "charts";
export type PageState = { screen: string; filters: Filter[]; gaps: boolean; view: string; cols: string[]; sort: Sort; page: number; show: Show; chart: string };

export const yearsKey = (f: YearsFilter) => `y.${f.id}.${filterParam(f)[0][1]}`;
/** Each view's columns. Year-by-year strips and the filters' own columns are added by the page. */
export const VIEWS: { id: string; name: string; columns: string[] }[] = [
  { id: "general", name: "General", columns: ["price", "change1D", "marketCap", "sector", "pe", "dividendYield", "revenueCagr5", "return1Y"] },
  { id: "filters", name: "Filters", columns: [] },
  { id: "record", name: "Track record", columns: ["yearsOfData"] },
  { id: "valuation", name: "Valuation", columns: ["marketCap", "pe", "peVs10y", "pe10", "peg", "ps", "pb", "pfcf", "evEbitda", "earningsYield", "fcfYield"] },
  { id: "growth", name: "Growth", columns: ["revenueGrowth", "revenueCagr3", "revenueCagr5", "revenueCagr10", "epsGrowth", "epsCagr5", "epsCagr10", "fcfCagr5", "sharesCagr5", "sharesChange10"] },
  { id: "profit", name: "Profitability", columns: ["grossMargin", "operatingMargin", "netMargin", "fcfMargin", "roe", "roic", "roa", "roeAvg10", "operatingMarginChange5"] },
  { id: "health", name: "Health", columns: ["debtToEquity", "netDebtToEbitda", "interestCover", "currentRatio", "piotroski", "altmanZ", "cashAndInvestments", "totalDebt"] },
  { id: "dividends", name: "Dividends", columns: ["dividendYield", "payoutRatio", "fcfPayoutRatio", "dividendCagr5", "dividendCagr10", "dividendYearsPaid", "dividendYearsGrown", "buybackYield"] },
  { id: "performance", name: "Performance", columns: ["price", "change1D", "return1M", "return6M", "returnYTD", "return1Y", "return5Y", "return10Y", "fromHigh52", "vsSma200", "beta"] },
  { id: "mine", name: "My columns", columns: [] },
];
export const MY_START = ["price", "marketCap", "sector", "pe", "revenueCagr10", "roe", "debtToEquity", "return1Y"];
export const DEFAULT_SORT: Sort = { id: "marketCap", desc: true };
export const isColumn = (id: string) => Object.hasOwn(METRIC, id) || isText(id);
const canSort = (id: string) => isColumn(id) || id === "symbol" || /^y\.\w+\.[\w.-]+$/.test(id);

export function readState(q: URLSearchParams): PageState {
  const sort = q.get("sort") ?? "", id = sort.replace(/^-/, ""), view = q.get("view") ?? "", show = q.get("show"), chart = q.get("chart") ?? "", page = Number(q.get("page"));
  return {
    screen: (q.get("screen") ?? "").slice(0, 60), filters: filtersFrom(q), gaps: q.get("gaps") === "1",
    view: VIEWS.some((v) => v.id === view) ? view : "general",
    cols: [...new Set((q.get("cols") ?? "").split(".").filter(isColumn))].slice(0, 40),
    sort: canSort(id) ? { id, desc: sort.startsWith("-") } : DEFAULT_SORT,
    page: Number.isInteger(page) && page > 1 ? Math.min(page, 999) : 1,
    show: show === "table" || show === "charts" ? show : "", chart: SERIES.some((s) => s.id === chart) ? chart : "revenue",
  };
}
export function stateUrl(s: PageState): string {
  const plain = s.sort.id === DEFAULT_SORT.id && s.sort.desc;
  const url = screenUrl({ id: s.screen || undefined, filters: s.filters, includeMissing: s.gaps, view: s.view === "general" ? "" : s.view, columns: s.cols, sort: plain ? undefined : s.sort });
  const more = new URLSearchParams();
  if (s.show) more.set("show", s.show);
  if (s.show === "charts" && s.chart !== "revenue") more.set("chart", s.chart);
  if (s.page > 1) more.set("page", String(s.page));
  const text = more.toString();
  return text ? `${url}${url.includes("?") ? "&" : "?"}${text}` : url;
}
/** Moves to a new address without jumping to the top of the page. */
export function push(to: string) {
  if (to === location.pathname + location.search) return;
  history.pushState(null, "", to);
  dispatchEvent(new PopStateEvent("popstate"));
}
export function usePageState() {
  const { query } = useUrl(), key = query.toString();
  const state = useMemo(() => readState(new URLSearchParams(key)), [key]);
  return useMemo(() => ({
    state,
    /** A change worth a step on the Back button, such as a filter. */
    move: (part: Partial<PageState>) => push(stateUrl({ ...state, page: 1, ...part })),
    /** A change of appearance: updates the address only. */
    adjust: (part: Partial<PageState>) => replace(stateUrl({ ...state, ...part })),
  }), [state]);
}

export const readyById = (id: string): ReadyScreen | undefined => READY_SCREENS.find((s) => s.id === id);
export const linkTo = (s: SavedScreen | ReadyScreen) => screenUrl({ ...s, view: (s as SavedScreen).view });
export const sameFilters = (a: Filter[], b: Filter[]) => { const key = (f: Filter[]) => f.map((x) => JSON.stringify(filterParam(x))).sort().join(); return key(a) === key(b); };

/** Remembers how far down the page was, per step of the browser's history, and goes back there. */
export function useScrollMemory(ready: boolean) {
  useLayoutEffect(() => {
    if (!ready) return;
    const y = history.state?.scrY;
    if (y > 0) { const frame = requestAnimationFrame(() => scrollTo(0, y)); return () => cancelAnimationFrame(frame); }
  }, [ready]);
  useEffect(() => {
    let timer = 0;
    const note = () => { if (location.pathname === "/screener") history.replaceState({ ...history.state, scrY: Math.round(scrollY) }, ""); };
    const later = () => { clearTimeout(timer); timer = window.setTimeout(note, 250); };
    // Capture runs before a link changes the page.
    addEventListener("scroll", later, { passive: true }); addEventListener("click", note, true);
    return () => { clearTimeout(timer); removeEventListener("scroll", later); removeEventListener("click", note, true); };
  }, []);
}

export function usePhone() {
  return useSyncExternalStore((f) => { const m = matchMedia("(max-width: 640px)"); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, () => matchMedia("(max-width: 640px)").matches);
}
