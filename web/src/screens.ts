// How screens work: testing companies against filters, describing filters in words, and turning a screen into a link.
import { useEffect, useMemo, useState } from "react";
import { METRIC, SECTORS, SERIES, type MetricKind } from "../../shared/metrics.ts";
import type { Filter, Screen, ScreenerData, SeriesHistory, Value } from "../../shared/types.ts";
import { getJson } from "./data.ts";
import { fixed, percent, short } from "./format.ts";

export type YearsFilter = Extract<Filter, { type: "years" }>;
export type RangeFilter = Extract<Filter, { type: "range" }>;
export type TextFilter = Extract<Filter, { type: "text" }>;
export type Histories = Record<string, SeriesHistory | undefined>;
export type Sort = { id: string; desc: boolean };

export const TEXT = { sector: "Sector", industry: "Industry", country: "Country", exchange: "Exchange" } as const;
export const isText = (id: string): id is TextFilter["id"] => Object.hasOwn(TEXT, id);
const SERIES_BY_ID: Record<string, { id: string; name: string; kind: MetricKind } | undefined> = Object.fromEntries(SERIES.map((s) => [s.id, s]));
export const seriesOf = (id: string) => SERIES_BY_ID[id];
/** Whole-number measures read "9 or more" and include 9. The rest read "over 15%" and don't include 15% itself. */
export const inclusive = (id: string) => { const k = METRIC[id]?.kind; return k === "count" || k === "score" || k === "year"; };

/** Filters this version can use. Links and saved screens may mention measures that no longer exist. */
export function isKnown(f: Filter): boolean {
  if (f.type === "range") return !!METRIC[f.id] && (f.min !== null || f.max !== null);
  if (f.type === "text") return isText(f.id) && f.any.length > 0;
  return !!seriesOf(f.id) && !Number.isNaN(f.than) && f.of > 0 && f.atLeast > 0 && f.atLeast <= f.of;
}

// ---- Testing companies

/**
 * One answer per year, newest first: passed, didn't pass, or null when a figure is missing.
 * "Grew" compares each year with the one before, so 10 answers need 11 years. A rise from zero or from a loss has no meaningful
 * percentage and isn't counted as growth. Percentages such as margins are compared in points, so they can grow from below zero.
 */
export function yearMarks(values: Value[] | undefined, f: Pick<YearsFilter, "id" | "test" | "than" | "of">): (boolean | null)[] {
  const points = seriesOf(f.id)?.kind === "percent";
  return Array.from({ length: f.of }, (_, i) => {
    const now = values?.[i] ?? null;
    if (now === null) return null;
    if (f.test === "above") return now > (f.than ?? 0);
    if (f.test === "below") return now < (f.than ?? 0);
    const was = values?.[i + 1] ?? null;
    if (was === null) return null;
    if (f.test === "fell") return f.than === null ? now < was : points ? was - now >= f.than - 1e-12 : was > 0 && 1 - now / was >= f.than - 1e-12;
    if (!points && was <= 0) return false;
    const change = points ? now - was : now / was - 1;
    return f.than === null ? change > 0 : change >= f.than - 1e-12;
  });
}
export const passedYears = (marks: (boolean | null)[]) => marks.reduce((n, m) => n + (m ? 1 : 0), 0);

export const FAIL = 0, PASS = 1, MISSING = 2;
/** Too few years only counts as missing when the unknown years could still change the answer. */
export function testYears(values: Value[] | undefined, f: YearsFilter): number {
  let passed = 0, unknown = 0;
  for (const m of yearMarks(values, f)) if (m === null) unknown++; else if (m) passed++;
  return passed >= f.atLeast ? PASS : passed + unknown < f.atLeast ? FAIL : MISSING;
}

const answers = new WeakMap<object, Map<string, Uint8Array>>();
/** The answer for every company, or null when the filter can't be used (unknown measure, or its history hasn't loaded). */
export function testAll(data: ScreenerData, f: Filter, histories: Histories = {}): Uint8Array | null {
  if (!isKnown(f)) return null;
  const n = data.symbol.length, history = f.type === "years" ? histories[f.id] : undefined;
  if (f.type === "years" && history?.length !== n) return null;
  if (f.type === "range" && !data.values[f.id]) return null;
  const owner = history ?? data, key = JSON.stringify(f);
  let known = answers.get(owner);
  if (!known || known.size > 300) answers.set(owner, known = new Map());
  const done = known.get(key);
  if (done) return done;
  const out = new Uint8Array(n);
  if (f.type === "range") {
    const v = data.values[f.id], { min, max } = f, edges = inclusive(f.id) || (min !== null && max !== null);
    for (let i = 0; i < n; i++) {
      const x = v[i];
      if (x == null) out[i] = MISSING;
      else if (edges) out[i] = (min === null || x >= min) && (max === null || x <= max) ? PASS : FAIL;
      else out[i] = (min === null || x > min) && (max === null || x < max) ? PASS : FAIL;
    }
  } else if (f.type === "text") {
    const v = data[f.id], any = new Set(f.any);
    for (let i = 0; i < n; i++) out[i] = any.has(v[i]) ? PASS : v[i] ? FAIL : MISSING;
  } else for (let i = 0; i < n; i++) out[i] = testYears(history![i], f);
  known.set(key, out);
  return out;
}

export type FilterEffect = {
  filter: Filter;
  /** False while its history loads, or when nothing here can answer it. */
  used: boolean;
  /** Companies that pass this filter on its own. */
  alone: number;
  /** How many the screen would find without this filter. */
  without: number;
};
export type ScreenResult = {
  /** Positions of the matching companies, largest company first. */
  rows: number[];
  /** Companies that fail nothing but lack a figure for at least one filter. They're only in `rows` when asked for. */
  missing: number;
  perFilter: FilterEffect[];
  /** Histories that must load before this result is final. */
  waiting: string[];
};

/** Runs every filter; a company must pass all of them. */
export function runScreen(data: ScreenerData, filters: Filter[], histories: Histories = {}, includeMissing = false): ScreenResult {
  const n = data.symbol.length, tests = filters.map((f) => testAll(data, f, histories));
  const alone = filters.map(() => 0), onlyBlocker = filters.map(() => 0), rows: number[] = [];
  let missing = 0;
  for (let i = 0; i < n; i++) {
    let blocked = 0, blocker = -1, gaps = 0;
    for (let k = 0; k < tests.length; k++) {
      const t = tests[k];
      if (!t) continue;
      const a = t[i];
      if (a === PASS) { alone[k]++; continue; }
      if (a === MISSING) gaps++;
      if (a === FAIL || !includeMissing) { blocked++; blocker = k; }
    }
    if (!blocked) rows.push(i); else if (blocked === 1) onlyBlocker[blocker]++;
    if (gaps && (includeMissing ? !blocked : blocked === gaps)) missing++;
  }
  return {
    rows, missing,
    perFilter: filters.map((filter, k) => ({ filter, used: !!tests[k], alone: tests[k] ? alone[k] : n, without: rows.length + onlyBlocker[k] })),
    waiting: seriesNeeded(filters).filter((id) => histories[id]?.length !== n),
  };
}

/** Yearly histories these filters read, each once. */
export const seriesNeeded = (filters: Filter[]): string[] => [...new Set(filters.filter((f) => f.type === "years" && isKnown(f)).map((f) => f.id))];

/** Sorts positions by a column. Blanks always go last, and ties stay in the order they came. */
export function sortRows(data: ScreenerData, rows: number[], sort: Sort | undefined, extra?: (row: number) => Value | undefined): number[] {
  if (!sort) return rows;
  const words = sort.id === "symbol" ? data.symbol : sort.id === "name" ? data.name : isText(sort.id) ? data[sort.id] : null, way = sort.desc ? -1 : 1;
  if (words) return [...rows].sort((a, b) => (!words[a] || !words[b] ? Number(!words[a]) - Number(!words[b]) : way * words[a].localeCompare(words[b])));
  const values = extra ? new Map(rows.map((r) => [r, extra(r) ?? null])) : null, column = data.values[sort.id];
  if (!values && !column) return rows;
  const at = (r: number) => (values ? values.get(r) : column[r]) ?? null;
  return [...rows].sort((a, b) => { const x = at(a), y = at(b); return x === null || y === null ? Number(x === null) - Number(y === null) : way * (x - y); });
}

// ---- Loading yearly histories, only when a filter or column needs them

const loaded = new Map<string, { at: number; history: SeriesHistory }>(), loading = new Map<string, Promise<SeriesHistory>>();
function loadSeries(id: string): Promise<SeriesHistory> {
  const now = loading.get(id);
  if (now) return now;
  const job = getJson<SeriesHistory>(`/data/history/${id}.json`).then((history) => { loaded.set(id, { at: Date.now(), history }); return history; }).finally(() => loading.delete(id));
  loading.set(id, job);
  return job;
}
/** Yearly histories by series id, filled in as they arrive. `failed` lists the ones that couldn't be loaded. */
export function useHistories(ids: string[]): { histories: Histories; failed: string[]; retry: () => void } {
  const [turn, setTurn] = useState(0), [failed, setFailed] = useState<string[]>([]), [tries, setTries] = useState(0), key = [...new Set(ids)].sort().join();
  useEffect(() => {
    let live = true;
    for (const id of key ? key.split(",") : []) {
      const have = loaded.get(id);
      if (have && Date.now() - have.at < 3600_000) continue;
      loadSeries(id).then(
        () => { if (live) { setFailed((f) => (f.includes(id) ? f.filter((x) => x !== id) : f)); setTurn((t) => t + 1); } },
        () => { if (live) setFailed((f) => (f.includes(id) ? f : [...f, id])); },
      );
    }
    return () => { live = false; };
  }, [key, tries]);
  const histories = useMemo(() => Object.fromEntries((key ? key.split(",") : []).map((id) => [id, loaded.get(id)?.history])), [key, turn]);
  return { histories, failed: failed.filter((id) => ids.includes(id)), retry: () => setTries((t) => t + 1) };
}

// ---- Filters in words

/** A limit the way people write it: $2B, 15%, 20. */
export function amount(v: number, kind: MetricKind): string {
  const neat = (s: string) => s.replace(/(\.\d*?)0+(?=\D*$)/, "$1").replace(/\.(?=\D*$)/, "");
  if (kind === "percent") return neat(percent(v, 2));
  if (kind === "money" || (kind === "price" && Math.abs(v) >= 1e4)) return neat(short(v, "$"));
  if (kind === "price") return `${v < 0 ? "-" : ""}$${neat(fixed(Math.abs(v), 4))}`;
  if (kind === "volume") return neat(short(v));
  return neat(fixed(v, 4));
}
const list = (words: string[]) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`);
const span = (f: YearsFilter) =>
  f.of === 1 ? "in the latest year" : f.atLeast === f.of ? `in every one of the last ${f.of} years` : `in at least ${f.atLeast} of the last ${f.of} years`;

/** Measures that already say "above" or "below" need their own wording. */
function relative(id: string, min: Value, max: Value): string | null {
  if (min !== null && max !== null) return null;
  const v = (min ?? max)!, over = min !== null, size = amount(Math.abs(v), "percent");
  const against = (what: string, base: string) => (v === 0 ? `${what} ${over ? "above" : "below"} ${base}` : over === v > 0 ? `${what} more than ${size} ${over ? "above" : "below"} ${base}` : `${what} no more than ${size} ${over ? "below" : "above"} ${base}`);
  switch (id) {
    case "fromHigh52": return v < 0 ? (over ? `Within ${size} of its 52-week high` : `More than ${size} below its 52-week high`) : null;
    case "fromLow52": return v > 0 ? (over ? `More than ${size} above its 52-week low` : `Within ${size} of its 52-week low`) : null;
    case "peVs10y": return against("P/E", "its 10-year median");
    case "psVs10y": return against("P/S", "its 10-year median");
    case "vsSma50": return against("Price", "its 50-day average");
    case "vsSma200": return against("Price", "its 200-day average");
    case "sharesChange10": return v <= 0 && !over ? (v ? `Share count down more than ${size} in 10 years` : "Share count lower than 10 years ago") : null;
    case "operatingMarginChange5": return v >= 0 && over ? `Operating margin ${v ? `more than ${amount(v * 100, "ratio")} points ` : ""}wider than 5 years ago` : null;
    case "magicRank": return over ? null : `Price and quality rank: top ${v}`;
    case "netDebtToEbitda": return v === 0 && !over ? "More cash than debt" : null;
    default: return null;
  }
}
/** The sectors a filter leaves out, when that's the shorter way to say it. */
function leftOut(f: TextFilter): string[] | null {
  if (f.id !== "sector" || !f.any.every((s) => (SECTORS as readonly string[]).includes(s))) return null;
  const out = SECTORS.filter((s) => !f.any.includes(s));
  return out.length && out.length <= 3 ? out : null;
}

export function describeFilter(f: Filter): string {
  const out = f.type === "text" && leftOut(f);
  if (out) return `Sector: not ${list(out)}`;
  if (f.type === "text") return `${TEXT[f.id] ?? f.id}: ${f.any.length > 3 ? `${f.any.slice(0, 2).join(", ")} and ${f.any.length - 2} more` : list(f.any)}`;
  if (f.type === "range") {
    const m = METRIC[f.id];
    if (!m) return f.id;
    const { min, max } = f, say = (v: number) => amount(v, m.kind), special = relative(f.id, min, max);
    if (special) return special;
    if (min !== null && max !== null) return `${m.name} ${say(min)} to ${say(max)}`;
    if (inclusive(f.id)) return min !== null ? `${m.name}: ${say(min)} or more` : `${m.name}: ${say(max!)} or less`;
    return min !== null ? `${m.name} over ${say(min)}` : max !== null ? `${m.name} under ${say(max)}` : m.name;
  }
  const s = seriesOf(f.id);
  if (!s) return f.id;
  // Margins and returns change by points; everything else by per cent of the year before.
  const step = (v: number) => (s.kind === "percent" ? `${amount(v * 100, "ratio")} points` : amount(v, "percent"));
  const than = f.than;
  if (f.test === "above" || f.test === "below") {
    const what = f.test === "above" && !than && s.kind !== "percent" && s.kind !== "ratio" ? "was positive" : f.test === "below" && !than && s.kind === "money" ? "was negative" : `was ${f.test} ${amount(than ?? 0, s.kind)}`;
    return `${s.name} ${what} ${span(f)}`;
  }
  if (f.test === "grew" && than !== null && than <= 0) {
    const never = f.atLeast === f.of;
    return than === 0 ? `${s.name} ${never ? `never fell in the last ${f.of} years` : `held steady or grew ${span(f)}`}`
      : never ? `${s.name} never fell more than ${step(-than)} in a year, over the last ${f.of} years` : `${s.name} fell no more than ${step(-than)} ${span(f)}`;
  }
  return `${s.name} ${f.test}${than ? ` ${step(than)} or more` : ""} ${span(f)}`;
}

// ---- Screens as links: /screener?pe=..15&sector=Energy&revenue=grew_9of10&sort=-marketCap

const compact = (v: number) => {
  for (const [size, unit] of [[1e12, "T"], [1e9, "B"], [1e6, "M"]] as const) if (Math.abs(v) >= size) return `${Number((v / size).toPrecision(12))}${unit}`;
  return String(Number(v.toPrecision(12)));
};
const SIZE: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 };
const NUMBER = "-?(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:e[-+]?\\d+)?";
const expand = (s: string): Value => {
  const m = new RegExp(`^(${NUMBER})([KMBT]?)$`, "i").exec(s), v = m ? Number(m[1]) * (SIZE[m[2].toUpperCase()] ?? 1) : NaN;
  return Number.isFinite(v) ? v : null;
};

export function filterParam(f: Filter): [string, string][] {
  if (f.type === "text") return leftOut(f)?.map((v) => [f.id, `-${v}`]) ?? f.any.map((v) => [f.id, v]);
  if (f.type === "range") return [[f.id, `${f.min === null ? "" : compact(f.min)}..${f.max === null ? "" : compact(f.max)}`]];
  return [[f.id, `${f.test}${f.than === null ? "" : `_${compact(f.than)}`}_${f.atLeast}of${f.of}`]];
}
/** Reads filters from a link, dropping anything that isn't a filter we know. */
export function filtersFrom(query: URLSearchParams): Filter[] {
  const out: Filter[] = [], seen = new Set<string>(), not = query.getAll("sector").filter((v) => v.startsWith("-")).map((v) => v.slice(1));
  for (const [id, value] of query) {
    if (id === "sector" && not.length) {
      const any = SECTORS.filter((s) => !not.includes(s));
      if (any.length && any.length < SECTORS.length && !out.some((f) => f.id === "sector")) out.push({ type: "text", id, any });
      continue;
    }
    if (isText(id)) {
      const text = value.trim().slice(0, 120), have = out.find((f): f is TextFilter => f.type === "text" && f.id === id);
      if (!text) continue;
      if (!have) out.push({ type: "text", id, any: [text] }); else if (!have.any.includes(text) && have.any.length < 60) have.any.push(text);
      continue;
    }
    if (seen.has(`${id}=${value}`) || out.length >= 40) continue;
    seen.add(`${id}=${value}`);
    const years = /^(above|below|grew|fell)(?:_([^_]+))?_(\d{1,2})of(\d{1,2})$/.exec(value);
    if (years && seriesOf(id)) {
      const than = years[2] === undefined ? null : expand(years[2]), of = Number(years[4]), atLeast = Number(years[3]);
      if ((years[2] === undefined || than !== null) && of >= 1 && of <= 20 && atLeast >= 1 && atLeast <= of) out.push({ type: "years", id, test: years[1] as YearsFilter["test"], than, atLeast, of });
      continue;
    }
    const cut = value.indexOf("..");
    if (cut < 0 || !Object.hasOwn(METRIC, id)) continue;
    const low = value.slice(0, cut), high = value.slice(cut + 2), min = low ? expand(low) : null, max = high ? expand(high) : null;
    if ((low && min === null) || (high && max === null) || (min === null && max === null)) continue;
    out.push({ type: "range", id, min: min !== null && max !== null ? Math.min(min, max) : min, max: min !== null && max !== null ? Math.max(min, max) : max });
  }
  return out;
}
const NOT_FILTERS = new Set(["screen", "view", "cols", "sort", "gaps", "show", "chart", "page"]);
/** Parts of a link that aren't a filter we can use, so that the page can say it left them out. */
export const unknownIn = (query: URLSearchParams): string[] => [...new Set([...query].filter(([id, v]) => !NOT_FILTERS.has(id) && v.trim() && !(id === "sector" && v.startsWith("-")) && !filtersFrom(new URLSearchParams([[id, v]])).length).map(([id, v]) => `${id}=${v}`.slice(0, 60)))];
export type ScreenLink = Pick<Screen, "filters"> & Partial<Pick<Screen, "id" | "columns" | "sort">> & { view?: string; includeMissing?: boolean };
export function screenUrl(s: ScreenLink): string {
  const q = new URLSearchParams();
  if (s.id) q.set("screen", s.id);
  for (const f of s.filters) for (const [k, v] of filterParam(f)) q.append(k, v);
  if (s.includeMissing) q.set("gaps", "1");
  const view = s.view ?? (s.columns?.length ? "mine" : s.filters.length ? "filters" : "");
  if (view) q.set("view", view);
  if (s.columns?.length && view === "mine") q.set("cols", s.columns.join("."));
  if (s.sort) q.set("sort", `${s.sort.desc ? "-" : ""}${s.sort.id}`);
  const text = q.toString();
  return `/screener${text && `?${text}`}`;
}

// ---- Ready-made screens: starting points for research, not recommendations

export type ReadyScreen = Omit<Screen, "createdAt"> & { line: string; group: string };
const range = (id: string, min: Value, max: Value = null): Filter => ({ type: "range", id, min, max });
const years = (id: string, test: YearsFilter["test"], than: Value, atLeast: number, of = 10): Filter => ({ type: "years", id, test, than, atLeast, of });
const notIn = (...out: string[]): Filter => ({ type: "text", id: "sector", any: SECTORS.filter((s) => !out.includes(s)) });
/** The first of these measures that exists. */
const first = (...ids: string[]) => ids.find((id) => METRIC[id]) ?? ids[0];
const big = range("marketCap", 3e8);

const ALL: ReadyScreen[] = [
  { id: "steady-growers", group: "Long track record", name: "Steady growers", line: "Sales and profit rose in almost every year", filters: [years("revenue", "grew", null, 9), years("epsDiluted", "grew", null, 8), range("debtToEquity", null, 1), big] },
  { id: "high-returns", group: "Long track record", name: "High returns, every year", line: "Earned a high return on owners' money each year without heavy debt", filters: [years("roe", "above", 0.15, 10), range("debtToEquity", null, 1), big] },
  { id: "coffee-can", group: "Long track record", name: "Coffee-can style", line: "Fast sales growth and strong returns held for a decade", filters: [years("revenue", "grew", 0.1, 8), years("roic", "above", 0.15, 9), big] },
  { id: "cash-machines", group: "Long track record", name: "Cash machines", line: "Produced spare cash every year, and more over time", filters: [years("freeCashFlow", "above", 0, 10), range("fcfMargin", 0.1), range("fcfCagr10", 0.05), big] },
  { id: "held-up", group: "Long track record", name: "Held up in bad years", line: "Sales never dropped much in any of the last 14 years, and every year made a profit", filters: [years("revenue", "grew", -0.05, 14, 14), years("epsDiluted", "above", 0, 14, 14), big] },
  { id: "shrinking-shares", group: "Long track record", name: "Shrinking share count", line: "Each share owns a bigger slice of the company than ten years ago", filters: [years("sharesDiluted", "fell", null, 8), (METRIC.sharesChange10 ? range("sharesChange10", null, -0.15) : range("sharesCagr5", null, -0.015)), years("freeCashFlow", "above", 0, 9), big] },
  { id: "below-usual-price", group: "Price against profit", name: "Below its own usual price", line: "Priced lower against profit than it usually has been", filters: [range("peVs10y", null, -0.2), years("epsDiluted", "above", 0, 10), range("revenueCagr5", 0), big] },
  { id: "ten-year-earnings", group: "Price against profit", name: "Low price on 10-year earnings", line: "Uses ten years of profit, so one odd year matters less", filters: [range("pe10", null, 15), years("epsDiluted", "above", 0, 9), big] },
  { id: "returns-and-price", group: "Price against profit", name: "High returns, lower price", line: "Strong returns on the money in the business, at a lower price than most", filters: [range("earningsYield", 0.06), range("roicAvg10", 0.12), range("marketCap", 1e9), notIn("Financials", "Utilities")] },
  { id: "price-quality-rank", group: "Price against profit", name: "Quality plus price rank", line: "Combines a low price with high returns, known as the magic formula idea", filters: [range("magicRank", null, 50)], sort: { id: "magicRank", desc: false } },
  { id: "dividend-raisers", group: "Dividends", name: "Dividend raisers", line: "Raised its dividend each year and earns enough to cover it", filters: [years("dividendPerShare", "grew", null, 10), range(first("fcfPayoutRatio", "payoutRatio"), null, 0.75), range("dividendYield", 0.015), big] },
  { id: "covered-yield", group: "Dividends", name: "Higher yield, covered", line: "Larger payouts that current profit covers, with no cut in ten years", filters: [range("dividendYield", 0.04), range("payoutRatio", null, 0.75), ...(METRIC.fcfPayoutRatio ? [range("fcfPayoutRatio", null, 0.9)] : []), years("dividendPerShare", "grew", 0, 10), big] },
  { id: "strong-balance-sheet", group: "Financial strength", name: "Strong balance sheet", line: "More cash than debt, with cash still coming in", filters: [range("netDebtToEbitda", null, 0), range("currentRatio", 1.5), years("freeCashFlow", "above", 0, 8), notIn("Financials"), big] },
  { id: "improving", group: "Financial strength", name: "Fundamentals improving", line: "Passes at least 8 of 9 yes-or-no checks on profit, debt and efficiency", filters: [range("piotroski", 8), big] },
  { id: "widening-margins", group: "Growth", name: "Widening margins", line: "Keeps more of every dollar sold than it did before", filters: [years("operatingMargin", "grew", null, 4, 5), ...(METRIC.operatingMarginChange5 ? [range("operatingMarginChange5", 0.03)] : []), range("revenueCagr5", 0.05), big] },
  { id: "turned-profitable", group: "Growth", name: "Turned profitable", line: "Recently moved from a loss to a profit, with sales growing", filters: [range("netMargin", 0), years("netIncome", "below", 0, 1, 2), range("revenueGrowth", 0), big] },
  { id: "small-fast", group: "Growth", name: "Small and growing fast", line: "Smaller companies with quick sales growth that already bring in cash", filters: [range("marketCap", 3e8, 2e9), range("revenueCagr5", 0.15), range("fcfMargin", 0)] },
  { id: "near-high", group: "Share price", name: "Near its high, sales growing", line: "The price is close to its highest point in a year and sales are up", filters: [range("fromHigh52", -0.05), range("revenueGrowth", 0.1), range("marketCap", 2e9)] },
  { id: "fallen-profitable", group: "Share price", name: "Price down, profits steady", line: "The price fell a lot within a year, yet the company has made a profit every year for ten", filters: [range("fromHigh52", null, -0.3), years("netIncome", "above", 0, 10), big] },
  { id: "big-buying", group: "Share price", name: "Big investors adding", line: "Large investors raised their combined holding by 5% or more in the latest quarter", filters: [range("bigChange", 0.05, 1), range("bigCount", 100), big], sort: { id: "bigChange", desc: true } },
  { id: "insiders-buying", group: "Share price", name: "Insiders buying", line: "At least three of its own leaders or directors bought shares with their own money in six months", filters: [range("insiderBuyers", 3), range("insiderBuys", 1e5), big], sort: { id: "insiderBuyers", desc: true } },
  { id: "bet-against", group: "Share price", name: "Many bets against it", line: "More than 15% of the shares are sold short by people who expect a fall", filters: [range("shortShare", 0.15), big], sort: { id: "shortShare", desc: true } },
];
/** Only the ones whose measures all exist. */
export const READY_SCREENS: ReadyScreen[] = ALL.filter((s) => s.filters.every(isKnown));
