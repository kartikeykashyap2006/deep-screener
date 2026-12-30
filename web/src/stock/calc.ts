// The sums behind the stock page. No React in here, so every rule can be tested.
import { cagr, dividendYears, lastFour, regularDividends, streak, usualPayout } from "../../../pipeline/metrics.ts";
import type { Company, Recent, Table, Value } from "../../../shared/types.ts";

export const DAY = 86400e3;
export type Points = [number, number][];
export const cellOf = (t: Table, key: string, i: number): Value => t.rows[key]?.[i] ?? null;
export const lastOf = (t: Table, key: string): Value => t.rows[key]?.at(-1) ?? null;
export const ratio = (a: Value | undefined, b: Value | undefined): Value => (a == null || b == null || b <= 0 ? null : a / b);

export function quantile(values: Value[], q: number): Value {
  const v = values.filter((x): x is number => x !== null && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const at = (v.length - 1) * q, low = Math.floor(at);
  return v[low] + (v[Math.min(low + 1, v.length - 1)] - v[low]) * (at - low);
}
export const median = (values: Value[]) => quantile(values, 0.5);

/** Position of the period that closed `years` before period i, or -1. Never matches across a gap. */
export function yearsBefore(t: Table, i: number, years: number): number {
  const want = Date.parse(t.ends[i]) - years * 365.25 * DAY;
  return t.ends.findIndex((e) => Math.abs(Date.parse(e) - want) < 20 * DAY);
}
/** Growth a year up to the newest yearly figure. Blank when either end is zero or negative. */
export function yearlyGrowth(t: Table, key: string, years: number): Value {
  const i = t.ends.length - 1, j = i < 0 ? -1 : yearsBefore(t, i, years);
  const now = cellOf(t, key, i), was = j < 0 ? null : cellOf(t, key, j);
  return now === null || was === null || now <= 0 || was <= 0 ? null : (now / was) ** (1 / years) - 1;
}
export function priceGrowth(points: Points, years: number, now = points.at(-1)?.[1]): Value {
  const end = points.at(-1);
  if (!end || !now) return null;
  const want = end[0] - years * 365.25 * 86400;
  const start = points.reduce((a, b) => (Math.abs(b[0] - want) < Math.abs(a[0] - want) ? b : a));
  return Math.abs(want - start[0]) > 20 * 86400 ? null : (now / start[1]) ** (1 / years) - 1;
}

/** The month-end price nearest to the end of a reporting period, by the same rule as the screener. */
export function closeNear(points: Points): (iso: string) => Value {
  return (iso) => {
    const want = Date.parse(iso) / 1000 + 21 * 3600;
    let best: Value = null, gap = 21 * 86400;
    for (const [t, price] of points) { const d = Math.abs(t - want); if (d < gap) { gap = d; best = price; } }
    return best;
  };
}

/** Banks, insurers and property trusts work differently, so some ratios don't suit them. */
export type Special = "bank" | "insurer" | "reit" | null;
export function special(c: Pick<Company, "industry" | "annual"> & { sector?: string }): Special {
  const is = (r: RegExp) => r.test(c.industry);
  if (is(/real estate investment trust|\breits?\b/i)) return "reit";
  if (is(/insurance|diversified holdings/i) && !is(/agents|brokers/i)) return "insurer";
  if (is(/\bbanks?\b|savings inst|credit inst|security brokers|mortgage|lending/i)) return "bank";
  // American Express and State Street live off interest too. AMD also files such a line, but as a side note.
  const interest = lastOf(c.annual, "netInterestIncome"), sales = lastOf(c.annual, "revenue");
  if (c.sector === "Financials" && interest !== null && sales !== null && interest > 0.2 * sales) return "bank";
  return null;
}

const PER_SHARE = new Set(["epsBasic", "epsDiluted", "dividendPerShare"]), SHARES = new Set(["sharesBasic", "sharesDiluted"]);
/** Puts a foreign company's figures in dollars and per US-listed share, so they fit the US price. */
export function inDollars(c: Company): Company {
  if (!c.currency && c.adrRatio === undefined) return c;
  const rate = c.currency ? c.usdRate ?? null : 1, adr = c.adrRatio === undefined ? 1 : c.adrRatio;
  const times = (v: Value, by: Value) => (v === null || by === null ? null : v * by);
  const table = (t: Table): Table => ({
    ...t, rows: Object.fromEntries(Object.entries(t.rows).map(([k, row]) => [k, row.map((v) =>
      SHARES.has(k) ? times(v, adr ? 1 / adr : null) : times(v, PER_SHARE.has(k) ? times(rate, adr) : rate))])),
  });
  const money = (row: Value[]) => row.map((v) => times(v, rate));
  const parts = c.parts && Object.fromEntries(Object.entries(c.parts).map(([k, p]) => [k, { ends: p.ends, rows: p.rows.map((r) => ({ name: r.name, values: money(r.values), ...(r.profit && { profit: money(r.profit) }) })), ...(p.rest && { rest: money(p.rest) }) }]));
  const recent = c.recent && rate !== null && adr !== null ? { ...c.recent, netIncome: c.recent.netIncome.map((v) => v * rate), eps: c.recent.eps.map((v) => v * rate * adr), ...(c.recent.revenue && { revenue: money(c.recent.revenue) }) } : undefined;
  return { ...c, ...(parts && { parts }), recent, currency: undefined, usdRate: undefined, adrRatio: undefined, shares: times(c.shares, adr ? 1 / adr : null), annual: table(c.annual), quarterly: table(c.quarterly), ttm: table(c.ttm) };
}

/** No debt lines and no interest means no debt. Some interest, or a large company deep in liabilities (Paccar), means we don't know. Same rule as the screener. */
function noDebt(t: Table): Table {
  const none = t.ends.map((_, i) => cellOf(t, "totalDebt", i) === null && cellOf(t, "shortDebt", i) === null && !cellOf(t, "interestExpense", i) && cellOf(t, "totalAssets", i) !== null
    && !(cellOf(t, "interestExpense", i) === null && cellOf(t, "totalAssets", i)! > 8e9 && (cellOf(t, "totalLiabilities", i) ?? 0) > 0.5 * cellOf(t, "totalAssets", i)!));
  if (!none.some(Boolean)) return t;
  const fill = (key: string, with_: (i: number) => Value) => t.ends.map((_, i) => (none[i] ? with_(i) : cellOf(t, key, i)));
  return { ...t, rows: { ...t.rows, totalDebt: fill("totalDebt", () => 0), longDebt: fill("longDebt", () => 0), netCash: fill("netCash", (i) => cellOf(t, "cashAndInvestments", i)) } };
}

/** Some companies list debt only once a year. That figure stands in until the next yearly report, as in the screener. */
function yearlyDebt(c: Company): Table {
  const t = c.ttm, i = c.annual.ends.length - 1, last = (key: string) => cellOf(c.annual, key, i);
  if (!t.ends.length || i < 0 || cellOf(t, "totalDebt", 0) !== null || (cellOf(t, "shortDebt", 0) ?? 0) >= 0.6 * (last("totalDebt") ?? 0) && cellOf(t, "shortDebt", 0) !== null) return t;
  if ((Date.parse(t.ends[0]) - Date.parse(c.annual.ends[i])) / 864e5 >= 400) return t;
  const rows: Table["rows"] = { ...t.rows, interestExpense: [cellOf(t, "interestExpense", 0) ?? last("interestExpense")] }, debt = last("totalDebt"), cash = cellOf(t, "cashAndInvestments", 0);
  if (debt !== null && debt > 0) Object.assign(rows, { totalDebt: [debt], shortDebt: [last("shortDebt")], longDebt: [last("longDebt")], netCash: [cash === null ? null : cash - debt] });
  return { ...t, rows };
}

/**
 * Fills in share counts and earnings per share where a company doesn't report them for all its classes.
 * Counts in another class (Berkshire's A shares) are dropped. Where dividends are known, the count is
 * estimated as dividends paid divided by the dividend on one share.
 */
export function withShares(c: Company, dividends: Points = []): { company: Company; estimated: boolean } {
  let estimated = false;
  const fix = (t: Table, days: number): Table => {
    const shares: Value[] = [], eps: Value[] = [];
    t.ends.forEach((end, i) => {
      const wrong = (n: Value) => n !== null && c.shares !== null && (n / c.shares > 30 || c.shares / n > 30);
      const own = cellOf(t, "sharesDiluted", i) ?? cellOf(t, "sharesBasic", i);
      let n = own !== null && own > 0 && !wrong(own) ? own : null, e = wrong(own) ? null : cellOf(t, "epsDiluted", i);
      if (n === null) {
        const to = Date.parse(end) / 1000, each = dividends.reduce((s, [at, a]) => (at > to - days * 86400 && at <= to ? s + a : s), 0);
        const guess = each > 0 ? ratio(cellOf(t, "dividendsPaid", i), each) : null;
        // Paid and declared dates drift apart, so only believe a count close to today's.
        if (guess !== null && c.shares !== null && guess / c.shares > 0.5 && guess / c.shares < 3) { n = guess; estimated = true; }
      }
      e ??= ratio(cellOf(t, "netIncome", i), n);
      shares.push(n); eps.push(e);
    });
    return { ...t, rows: { ...t.rows, sharesDiluted: shares, epsDiluted: eps } };
  };
  const annual = fix(c.annual, 365), quarterly = fix(c.quarterly, 91), bank = special(c) === "bank";
  // A quarter that skips its debt lines only means "none" when the yearly reports never list any either.
  const never = !c.annual.rows.totalDebt?.some((v) => v !== null);
  const company = bank ? { ...c, annual, quarterly } : { ...c, annual: noDebt(annual), quarterly: never ? noDebt(quarterly) : quarterly, ttm: noDebt(yearlyDebt(c)) };
  return { company, estimated };
}

/** Quarters named by the month they end in, because fiscal years differ. */
export function quartersOf(r: Recent): Table {
  const quarter = (iso: string) => { const m = Number(iso.slice(5, 7)) - (Number(iso.slice(8)) < 15 ? 1 : 0); return `Q${Math.max(1, Math.ceil(m / 3))} ${iso.slice(0, 4)}`; };
  return { labels: r.ends.map(quarter), ends: r.ends, rows: { revenue: r.revenue ?? r.ends.map(() => null), epsDiluted: r.eps, netIncome: r.netIncome } };
}

// ---- Valuation over time
export const MULTIPLES = ["pe", "ps", "pfcf", "pb", "evEbitda", "dividendYield"] as const;
export type Multiple = (typeof MULTIPLES)[number];
const FLOWS = ["epsDiluted", "revenue", "freeCashFlow", "ebitda", "netIncome"] as const;
const BALANCES = ["equity", "totalDebt", "cashAndInvestments", "sharesDiluted"] as const;
export type Known = { known: number; end: number; values: Record<string, Value> };

/** Twelve-month figures with the date they became public: about 45 days after a quarter, 75 after a year. */
export function knownFigures(c: Company): Known[] {
  const found = new Map<string, Known>();
  c.annual.ends.forEach((end, i) => {
    const e = Date.parse(end);
    found.set(end, { end: e, known: e + 75 * DAY, values: Object.fromEntries([...FLOWS, ...BALANCES].map((k) => [k, cellOf(c.annual, k, i)])) });
  });
  const q = c.quarterly;
  q.ends.forEach((end, i) => {
    const e = Date.parse(end), whole = i >= 3 && Math.abs(e - Date.parse(q.ends[i - 3]) - 273 * DAY) < 20 * DAY;
    const sum = (k: string): Value => {
      if (!whole) return null;
      let s = 0;
      for (let j = i - 3; j <= i; j++) { const v = cellOf(q, k, j); if (v === null) return null; s += v; }
      return s;
    };
    const mine: Record<string, Value> = Object.fromEntries([...FLOWS.map((k) => [k, sum(k)]), ...BALANCES.map((k) => [k, cellOf(q, k, i)])]);
    const year = found.get(end);
    if (year) for (const k of Object.keys(mine)) year.values[k] ??= mine[k];
    else found.set(end, { end: e, known: e + 45 * DAY, values: mine });
  });
  if (c.recent) { const n = lastFour(c.recent), e = Date.parse(n.end); found.set(n.end, { end: e, known: e + 45 * DAY, values: { epsDiluted: n.eps, revenue: n.revenue } }); }
  return [...found.values()].sort((a, b) => a.known - b.known);
}

const MAX_AGE = 460 * DAY; // a yearly figure stays the newest one until the next annual report
export function figureAt(list: Known[], key: string, when: number): Value {
  for (let i = list.length - 1; i >= 0; i--) {
    const k = list[i];
    if (k.known > when) continue;
    if (when - k.end > MAX_AGE) return null;
    if (k.values[key] != null) return k.values[key];
  }
  return null;
}

/** One multiple at one price. Blank when the figure under the line is zero or negative. */
export function multipleAt(kind: Multiple, price: number, get: (key: string) => Value, paid: Value): Value {
  if (kind === "dividendYield") return paid ? paid / price : null;
  if (kind === "pe") return ratio(price, get("epsDiluted"));
  const shares = get("sharesDiluted"), cap = shares === null ? null : price * shares;
  if (kind === "ps") return ratio(cap, get("revenue"));
  if (kind === "pfcf") return ratio(cap, get("freeCashFlow"));
  if (kind === "pb") return ratio(cap, get("equity"));
  const debt = get("totalDebt"), cash = get("cashAndInvestments");
  const ev = cap === null || debt === null || cash === null ? null : cap + debt - cash;
  return ev === null || ev <= 0 ? null : ratio(ev, get("ebitda"));
}

export type Moment = { time: number; price: number; value: Value };
/** A multiple for every month. */
export function multipleHistory(kind: Multiple, points: Points, list: Known[], dividends: Points, now = Date.now()): Moment[] {
  const ends = points.map(([t]) => { const d = new Date(t * 1000); return Math.min(now, Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) - 1); });
  const year = kind === "dividendYield" ? ends.map((end) => dividends.reduce((s, [at, a]) => (at * 1000 > end - 365 * DAY && at * 1000 <= end ? s + a : s), 0)) : [];
  // A payment a few days early or late leaves 3 or 5 in one month's window. The middle of three months hides that, not real changes.
  const steady = (i: number) => (i && i < year.length - 1 ? median(year.slice(i - 1, i + 2)) : year[i] ?? null);
  return points.map(([, price], i) => ({ time: ends[i], price, value: multipleAt(kind, price, (k) => figureAt(list, k, ends[i]), steady(i)) }));
}

export type Summary = { median: Value; low: Value; high: Value; count: number; blank: number; years: number; below: Value };
/** The usual range over the last `years`, and the share of months that were higher than `current`. */
export function summarise(history: Moment[], years: number, current: Value, now = Date.now()): Summary {
  const first = history.findIndex((m) => m.value !== null), from = now - years * 365.25 * DAY;
  const part = first < 0 ? [] : history.slice(first).filter((m) => m.time >= from), values = part.map((m) => m.value), known = values.filter((v) => v !== null);
  return {
    median: median(values), low: quantile(values, 0.25), high: quantile(values, 0.75), count: known.length, blank: values.length - known.length,
    years: part.length / 12, below: current === null || !known.length ? null : known.filter((v) => v > current).length / known.length,
  };
}

// ---- Today
export type Now = Record<"cap" | "ev" | "pe" | "ps" | "pb" | "pfcf" | "evEbitda" | "fcfYield" | "operatingMargin" | "netMargin" | "roe" | "debtToEquity" | "netDebtToEbitda" | "interestCover" | "currentRatio" | "dividendYield" | "payout" | "fcfPayout" | "eps", Value>;
/** Today's ratios from the last 12 months. Expects a company already in dollars. */
export function today(c: Company, price?: number, paid: Value = null): Now {
  const t = (k: string) => c.ttm.rows[k]?.[0] ?? null;
  const cap = price && c.shares ? price * c.shares : null, debt = t("totalDebt"), cash = t("cashAndInvestments");
  const ev = cap === null || debt === null || cash === null ? null : cap + debt - cash;
  const each = t("sharesDiluted") ?? t("sharesBasic") ?? (t("epsDiluted") ? t("netIncome") !== null ? t("netIncome")! / t("epsDiluted")! : null : null);
  const odd = c.shares !== null && each !== null && (c.shares / each > 30 || each / c.shares > 30);
  // Earnings per share far from profit divided by shares: the count moved too much within the year. Same rule as the screener.
  const filed = odd ? null : t("epsDiluted"), profit = t("netIncome"), own = profit === null || !c.shares ? null : profit / c.shares;
  const apart = filed !== null && own !== null && !(filed < 0 && own > 0) && (own > 0 && filed / own > 6 || filed > 0.02 && own < -0.02);
  const eps = apart ? own : filed, equity = t("equity"), end = Date.parse(c.ttm.ends[0]);
  const old = [c.quarterly, c.annual].map((x) => cellOf(x, "equity", x.ends.findIndex((e) => Math.abs(end - Date.parse(e) - 365 * DAY) < 20 * DAY))).find((v) => v !== null) ?? null;
  // The same limits as the screener: figures this far off are a wrong share count or unit, clients' money in the cash flow of a bank or broker,
  // or the shares of a merged company over the sales of one half.
  const upTo = (v: Value, max: number): Value => (v !== null && v <= max && !c.merged ? v : null), newer = c.recent && !apart ? lastFour(c.recent) : null,
    pe = newer ? ratio(price ?? null, newer.eps) : profit !== null && profit < 0 ? null : eps === null ? ratio(cap, profit) : ratio(price ?? null, eps);
  const fcf = c.sector === "Financials" && (t("freeCashFlow") ?? 0) > (t("revenue") ?? Infinity) || c.merged ? null : t("freeCashFlow");
  return {
    cap, ev, eps, pe: pe !== null && pe > 0 && (pe < 0.2 || pe > 1e4) ? null : pe, ps: upTo(ratio(cap, newer?.revenue ?? t("revenue")), 5000), pb: upTo(ratio(cap, equity), 1000), pfcf: ratio(cap, fcf),
    evEbitda: ev === null || ev <= 0 || c.merged ? null : ratio(ev, t("ebitda")), fcfYield: ratio(fcf, cap),
    operatingMargin: ratio(t("operatingIncome"), t("revenue")), netMargin: ratio(t("netIncome"), t("revenue")),
    roe: equity === null || equity <= 0 || (old !== null && old <= 0) ? null : ratio(t("netIncome"), old === null ? equity : (equity + old) / 2),
    debtToEquity: ratio(debt, equity), netDebtToEbitda: debt === null || cash === null ? null : ratio(debt - cash, t("ebitda")),
    interestCover: ratio(t("ebit") ?? t("operatingIncome"), t("interestExpense")), currentRatio: ratio(t("currentAssets"), t("currentLiabilities")),
    dividendYield: price && paid ? paid / price : null, payout: paid ? ratio(paid, newer?.eps ?? eps ?? ratio(t("netIncome"), c.shares)) : null, fcfPayout: ratio(usualPayout(t("dividendsPaid"), c.annual.rows.dividendsPaid?.at(-1) ?? null, c.adrRatio === undefined ? paid : null, c.shares), t("freeCashFlow")),
  };
}

// ---- Dividends. The streaks come from the same functions as the screener, so both pages agree.
/** Dividends without one-off specials. */
export function regularOnly(dividends: Points, price?: Value): Points {
  const keep = new Set(regularDividends(dividends.map(([t, amount]) => ({ date: new Date(t * 1000).toISOString(), amount })), price).map((d) => d.date));
  return dividends.filter(([t]) => keep.has(new Date(t * 1000).toISOString()));
}
export type DividendYear = { year: number; total: number; payments: number };
export function byYear(dividends: Points): DividendYear[] {
  if (!dividends.length) return [];
  const at = (t: number) => new Date(t * 1000).getUTCFullYear(), first = at(dividends[0][0]);
  return Array.from({ length: at(dividends.at(-1)![0]) - first + 1 }, (_, i) => {
    const all = dividends.filter(([t]) => at(t) === first + i);
    return { year: first + i, total: all.reduce((s, [, a]) => s + a, 0), payments: all.length };
  });
}
export type DividendRecord = {
  years: DividendYear[]; last: [number, number] | null; payments12: number;
  /** One year of regular dividends, and any one-off specials in the same 12 months. */
  paid12: number; special12: number;
  raised: number; inARow: number;
  /** Lower years among the last ten, and how many years could be compared. */
  cuts10: number; compared: number; growth: Record<1 | 5 | 10, Value>;
};
export function dividendRecord(dividends: Points, firstPrice: number, now = Date.now(), price?: Value): DividendRecord {
  const iso = (t: number) => new Date(t).toISOString().slice(0, 10), from = iso(now - 365 * DAY), today = iso(now);
  const all = dividends.map(([t, amount]) => ({ date: iso(t * 1000), amount })), regular = regularDividends(all, price);
  const recent = (list: typeof all) => list.filter((d) => d.date > from && d.date <= today), sum = (list: typeof all) => list.reduce((s, d) => s + d.amount, 0);
  const totals = dividendYears(regular, iso(firstPrice * 1000), today), paid12 = sum(recent(regular)), active = paid12 > 0;
  return {
    years: byYear(dividends), last: dividends.at(-1) ?? null, payments12: recent(all).length, paid12, special12: Math.max(0, sum(recent(all)) - paid12),
    raised: active ? streak(totals, (n, was) => was !== null && was > 0 && n > was * 1.002) ?? 0 : 0, inARow: active ? streak(totals, (n) => n > 0) ?? 0 : 0,
    cuts10: totals.slice(0, 10).filter((n, i) => totals[i + 1] !== undefined && n < totals[i + 1] * 0.998).length, compared: Math.min(10, Math.max(0, totals.length - 1)),
    growth: { 1: cagr(totals, 1), 5: cagr(totals, 5), 10: cagr(totals, 10) },
  };
}
