// Works out every number in shared/metrics.ts for one company. Pure functions: no files, no clock.
import type { Recent, Table, Value } from "../shared/types.ts";

export type Bar = { date: string; close: number };
export type DayBar = Bar & { high: number; low: number; volume: number };
export type Dividend = { date: string; amount: number };
export type Input = {
  annual: Table; quarterly: Table; ttm: Table; shares: Value; sector: string; isBank?: boolean; rebased?: number;
  /** Growth of the last 12 months over the 12 before, for companies without quarters. */
  grew?: Record<string, number>;
  /** Newer quarters than the statements have, for the price ratios. */
  recent?: Recent;
  /** A merger since the latest report moved the share count, so its sales, profit and equity belong to fewer shares. */
  merged?: boolean;
  /** Shares were issued since the latest report: today's count is higher for a reason. */
  issued?: boolean;
  /** Dollars for one unit of the statements' currency. Null when the rate isn't known. */
  usdRate?: Value;
  /** Ordinary shares behind one US-listed share. Null when unknown, which blanks every price ratio. */
  adrRatio?: Value;
  monthly: Bar[] | null; daily: DayBar[] | null; dividends: Dividend[] | null; market: Bar[] | null;
  /** The latest trading day across the market. */
  today: string;
};
/** `worked`: latest figures worked out here rather than filed, in the company's currency, for its own page. */
export type Output = { values: Record<string, Value>; series: Record<string, Value[]>; notes: string[]; worked?: { totalDebt: Value; ebit: Value; ebitda: Value } };

const DAY = 86400e3;
/** Profit per share and sales over the latest four quarters. */
export function lastFour(r: Recent): { end: string; eps: number; revenue: Value } {
  const sum = (l: Value[]) => l.slice(-4).reduce<number>((a, b) => a + b!, 0);
  return { end: r.ends.at(-1)!, eps: sum(r.eps), revenue: r.revenue ? sum(r.revenue) : null };
}
const days = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / DAY;
const known = (v: Value | undefined): v is number => v != null && Number.isFinite(v);
export const divide = (a: Value | undefined, b: Value | undefined): Value => (known(a) && known(b) && b > 0 ? a / b : null);
const add = (a: Value, b: Value): Value => (known(a) && known(b) ? a + b : null);
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
export const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Same day, some months earlier. The 31st becomes the last day of a shorter month. */
export function monthsBefore(date: string, months: number): string {
  const [y, m, d] = date.split("-").map(Number), last = new Date(Date.UTC(y, m - months, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 - months, Math.min(d, last))).toISOString().slice(0, 10);
}

/** Which column holds each fiscal year, newest first. A missing or irregular year is null, never skipped. */
export function yearColumns(ends: string[]): (number | null)[] {
  if (!ends.length) return [];
  const out: (number | null)[] = [ends.length - 1];
  for (let i = ends.length - 2, last = ends.length - 1; i >= 0; i--) {
    const years = days(ends[i], ends[last]) / 365.25, whole = Math.round(years);
    if (whole < 1) continue;
    // A changed year end (say June to December) leaves a gap, so nothing is compared across it.
    const steps = Math.abs(years - whole) < 0.08 ? whole : Math.ceil(years) + 1;
    for (let n = 1; n < steps; n++) out.push(null);
    out.push(i);
    last = i;
  }
  return out;
}

/** Average yearly growth over exactly n years. Needs a positive figure at both ends. */
export function cagr(v: Value[], n: number): Value {
  const now = v[0], then = v[n];
  return known(now) && known(then) && now > 0 && then > 0 ? (now / then) ** (1 / n) - 1 : null;
}
/** How many of the last n yearly changes went the wanted way. Needs n + 1 years. A rise from zero or
 *  from a loss is not growth: that year counts as one that did not grow. */
export function changes(v: Value[], n: number, up = true): Value {
  if (v.length < n + 1 || !v.slice(0, n + 1).every(known)) return null;
  let hits = 0;
  for (let i = 0; i < n; i++) if (up ? grew(v[i]!, v[i + 1]!) : v[i]! < v[i + 1]!) hits++;
  return hits;
}
/** How many of the last n years pass. Needs all n years. */
export function passes(v: Value[], n: number, test: (x: number) => boolean): Value {
  return v.length >= n && v.slice(0, n).every(known) ? v.slice(0, n).filter((x) => test(x!)).length : null;
}
/** Years in a row, from the latest back. Stops at the first miss or gap. */
export function streak(v: Value[], ok: (now: number, before: Value) => boolean): Value {
  if (!known(v[0])) return null;
  let n = 0;
  while (n < v.length && known(v[n]) && ok(v[n]!, v[n + 1] ?? null)) n++;
  return n;
}
const grew = (now: number, before: Value) => known(before) && before > 0 && now > before;
// Next to nothing a year ago (under a cent a share) gives a huge percentage that says nothing.
const growth = (now: Value, before: Value): Value => (known(now) && known(before) && before >= 0.01 ? now / before - 1 : null);

/** RSI with Wilder's smoothing. */
export function rsi(closes: number[], n = 14): Value {
  if (closes.length < n * 2) return null;
  let up = 0, down = 0;
  for (let i = 1; i < closes.length; i++) {
    const c = closes[i] - closes[i - 1], u = Math.max(c, 0), d = Math.max(-c, 0);
    if (i <= n) { up += u / n; down += d / n; }
    else { up = (up * (n - 1) + u) / n; down = (down * (n - 1) + d) / n; }
  }
  return up + down === 0 ? null : 100 * up / (up + down);
}

/** Five years of monthly returns against the market. Needs at least two years. */
export function beta(stock: Bar[], market: Bar[]): Value {
  const byMonth = (b: Bar[]) => new Map(b.map((x) => [x.date.slice(0, 7), x.close]));
  const a = byMonth(stock), b = byMonth(market), months = [...a.keys()].filter((m) => b.has(m)).sort().slice(-61);
  const x: number[] = [], y: number[] = [];
  for (let i = 1; i < months.length; i++) {
    const [y0, m0] = months[i - 1].split("-").map(Number), [y1, m1] = months[i].split("-").map(Number);
    if ((y1 - y0) * 12 + m1 - m0 !== 1) continue;
    x.push(b.get(months[i])! / b.get(months[i - 1])! - 1);
    y.push(a.get(months[i])! / a.get(months[i - 1])! - 1);
  }
  if (x.length < 24) return null;
  const mx = mean(x), my = mean(y), spread = x.reduce((s, v) => s + (v - mx) ** 2, 0);
  const b1 = spread ? x.reduce((s, v, i) => s + (v - mx) * (y[i] - my), 0) / spread : null;
  // One month in which the price rose a hundredfold decides everything, and says nothing about the market.
  return b1 !== null && Math.abs(b1) <= 10 ? b1 : null;
}

/** Month-end close nearest to a date. Bars are dated at the start of their month. */
export function priceNear(bars: Bar[], date: string): Value {
  let best: Bar | null = null, gap = 21;
  for (const b of bars) {
    const [y, m] = b.date.split("-").map(Number), end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    const d = Math.abs(days(end, date));
    if (d < gap) { gap = d; best = b; }
  }
  return best?.close ?? null;
}

/** Dividends paid in 12 months. A payment a few days early or late puts five of them, or three, in the same 12 months (Coca-Cola in 2026).
 *  When neither the year before nor today's dividend on all shares comes near it, the latter is the better figure. */
export function usualPayout(paid: Value, yearBefore: Value, perShare: Value | undefined, shares: Value): Value {
  if (paid === null || paid <= 0 || !yearBefore || !perShare || !shares) return paid;
  const usual = perShare * shares, off = (a: number, b: number) => a / b > 1.17 || a / b < 0.83;
  return off(paid, usual) && off(paid, yearBefore) && !off(usual, yearBefore) ? usual : paid;
}

/** Drops one-off specials: payments well above both neighbours, or squeezed in between two normal
 *  ones. Larger payments that come back in the same month nearly every year are regular. The first few
 *  payments of a company say little, so only what is plainly no start of a habit goes: several times the
 *  others, or alone and over a tenth of the share price, when that is given (Supernus: $8.13 on $34). */
export function regularDividends(all: Dividend[], price?: Value): Dividend[] {
  const paid = all.filter((d) => d.amount > 0).sort((a, b) => a.date.localeCompare(b.date));
  if (paid.length === 1) return known(price) && paid[0].amount > 0.1 * price ? [] : paid;
  if (paid.length < 4) return paid.filter((d) => d.amount <= 4 * Math.max(...paid.filter((o) => o !== d).map((o) => o.amount)));
  const usualGap = median(paid.slice(1).map((d, i) => days(paid[i].date, d.date)));
  const special = paid.map((d, i) => {
    const a = paid[i - 1], b = paid[i + 1];
    if (!a || !b) return d.amount > 3 * (a ?? b).amount;
    const most = Math.max(a.amount, b.amount);
    return d.amount > 2 * most || (d.amount > 1.25 * most && days(a.date, b.date) < 1.25 * usualGap);
  });
  const everyYear = (month: string) => {
    const years = [...new Set(paid.filter((d, i) => special[i] && d.date.slice(5, 7) === month).map((d) => Number(d.date.slice(0, 4))))];
    return years.length >= 3 && years.length / (years.at(-1)! - years[0] + 1) > 0.6;
  };
  // In old lists a single payment is sometimes a half or a tenth of the ones around it: a slip in adjusting for splits.
  const slip = (d: Dividend, i: number) => d.date < "2000" && paid[i - 1] && paid[i + 1]?.amount >= paid[i - 1].amount && d.amount < 0.6 * paid[i - 1].amount;
  return paid.map((d, i) => (slip(d, i) ? { ...d, amount: paid[i - 1].amount } : d)).filter((d, i) => !special[i] || everyYear(d.date.slice(5, 7)));
}

/** Dividends per calendar year, newest full year first, back to the first year of prices. */
export function dividendYears(regular: Dividend[], firstPrice: string, today: string): number[] {
  const last = Number(today.slice(0, 4)) - 1, start = Number(firstPrice.slice(0, 4)) + (firstPrice.slice(5, 7) === "01" ? 0 : 1);
  const lists: number[][] = [];
  for (let y = last; y >= start; y--) lists.push(regular.filter((d) => d.date.startsWith(String(y))).map((d) => d.amount));
  const usual = [1, 2, 4, 12];
  return lists.map((list, i) => {
    const total = list.reduce((a, b) => a + b, 0), n = list.length;
    // A payment slipping past New Year gives 3 one year and 5 the next, or 5 with 4 on both sides. Put them on
    // the usual count. Lists from before 2000 also miss a payment here and there.
    const near = [lists[i - 1], lists[i + 1]].filter((x) => x?.length), alike = Math.max(...list) < 1.5 * Math.min(...list);
    for (const u of usual) {
      if (Math.abs(n - u) !== 1 || u < 4) continue;
      if (near.some((x) => x.length === 2 * u - n) || (near.length === 2 && alike && near.every((x) => (n > u ? x.length === u : last - i < 2000 && x.length >= u)))) return (total / n) * u;
    }
    return total;
  });
}

/** Nine yes-or-no checks, latest year against the one before. Null when fewer than eight can be made. */
export function piotroski(now: (k: string) => Value, was: (k: string) => Value): Value {
  const debt = (get: (k: string) => Value) => divide(get("longDebt") ?? (known(get("totalAssets")) && !known(get("totalDebt")) && !known(get("interestExpense")) ? 0 : null), get("totalAssets"));
  const roa = (get: (k: string) => Value) => divide(get("netIncome"), get("totalAssets"));
  const over = (a: Value, b: Value) => (known(a) && known(b) ? a > b : null);
  const atMost = (a: Value, b: Value) => (known(a) && known(b) ? a <= b : null);
  const checks = [
    over(now("netIncome"), 0), over(now("operatingCashFlow"), 0), over(roa(now), roa(was)), over(now("operatingCashFlow"), now("netIncome")),
    atMost(debt(now), debt(was)), over(divide(now("currentAssets"), now("currentLiabilities")), divide(was("currentAssets"), was("currentLiabilities"))),
    atMost(now("sharesDiluted"), was("sharesDiluted")), over(divide(now("grossProfit"), now("revenue")), divide(was("grossProfit"), was("revenue"))),
    over(divide(now("revenue"), now("totalAssets")), divide(was("revenue"), was("totalAssets"))),
  ].filter((c) => c !== null);
  return checks.length >= 8 ? checks.filter(Boolean).length : null;
}

/** The share count most sources agree on. The first one wins unless nothing else backs it up. */
export function agreeOnShares(candidates: Value[]): Value {
  const list = candidates.filter((c): c is number => known(c) && c > 0);
  if (list.length < 2) return list[0] ?? null;
  const backing = (c: number) => list.filter((o) => Math.max(o / c, c / o) < 1.6).length;
  const most = Math.max(...list.map(backing));
  return backing(list[0]) > 1 || most === 1 ? list[0] : list.find((c) => backing(c) === most)!;
}

// Preferred dividends can move EPS a lot, even below zero. A factor of 20 can only be a unit slip.
export const MIXED_SHARES = "past share counts leave out a class";
export const ODD_VALUE = "market value does not fit the accounts";
const mismatch = (eps: number, own: number) => Math.abs(eps) > 0.02 && Math.abs(own) > 0.02 && (eps / own > 20 || (eps / own > 0 && eps / own < 0.05) || eps / own < -3);
const MONEY = new Set(["revenue", "netIncome", "freeCashFlow"]);

export function computeMetrics(x: Input): Output {
  const v: Record<string, Value> = {}, series: Record<string, Value[]> = {}, notes: string[] = [];
  const rate = x.usdRate === undefined ? 1 : x.usdRate, adr = x.adrRatio === undefined ? 1 : x.adrRatio;
  const usd = (n: Value): Value => (known(n) && known(rate) ? n * rate : null);
  // Per-share figures in dollars for one US-listed share.
  const perListed = (n: Value): Value => (known(n) && known(rate) && known(adr) ? n * rate * adr : null);
  const financial = x.sector === "Financials";

  // ---- Price
  const daily = x.daily?.length && days(x.daily.at(-1)!.date, x.today) <= 10 ? x.daily : null;
  if (x.daily?.length && !daily) notes.push("stale price");
  const price = daily?.at(-1)!.close ?? null;
  if (daily && known(price)) {
    const closes = daily.map((d) => d.close), n = daily.length, date = daily[n - 1].date;
    const onOrBefore = (when: string): Value => { const hit = daily.findLast((d) => d.date <= when); return hit && days(hit.date, when) < 10 ? hit.close : null; };
    const month = (count: number): Value => (x.monthly ? priceNear(x.monthly.slice(0, -1), monthsBefore(date, count)) : null);
    const since = (was: Value): Value => (known(was) && was > 0 ? price / was - 1 : null);
    const yearly = (years: number): Value => { const r = since(month(years * 12)); return r === null ? null : (1 + r) ** (1 / years) - 1; };
    v.price = price;
    v.change1D = n > 1 ? since(closes[n - 2]) : null;
    v.return1W = since(onOrBefore(new Date(Date.parse(date) - 7 * DAY).toISOString().slice(0, 10)));
    v.return1M = since(onOrBefore(monthsBefore(date, 1)));
    v.return3M = since(onOrBefore(monthsBefore(date, 3)));
    v.return6M = since(onOrBefore(monthsBefore(date, 6)));
    v.returnYTD = since(onOrBefore(`${Number(date.slice(0, 4)) - 1}-12-31`));
    v.return1Y = since(onOrBefore(monthsBefore(date, 12)) ?? (n > 240 ? closes[0] : null));
    v.return3Y = yearly(3); v.return5Y = yearly(5); v.return10Y = yearly(10);
    if (n >= 20) { v.fromHigh52 = price / Math.max(...daily.map((d) => d.high)) - 1; v.fromLow52 = price / Math.min(...daily.map((d) => d.low)) - 1; }
    if (n >= 50) v.vsSma50 = price / mean(closes.slice(-50)) - 1;
    if (n >= 200) {
      v.vsSma200 = price / mean(closes.slice(-200)) - 1;
      const moves = closes.slice(1).map((c, i) => Math.log(c / closes[i])), m = mean(moves);
      v.volatility1Y = Math.sqrt(moves.reduce((s, r) => s + (r - m) ** 2, 0) / (moves.length - 1) * 252);
    }
    v.rsi14 = rsi(closes);
    const volumes = daily.map((d) => d.volume);
    if (n >= 20) { v.avgVolume = mean(volumes.slice(-63)); v.avgValueTraded = mean(daily.slice(-63).map((d) => d.volume * d.close)); }
    if (n >= 21) v.relVolume = divide(volumes[n - 1], mean(volumes.slice(-64, -1)));
    // Trading has been halted for a month: a price that can't move has no trend, and isn't "at its low".
    if (n >= 21 && !volumes.slice(-21).some((s) => s > 0)) for (const k of ["change1D", "return1W", "return1M", "fromHigh52", "fromLow52", "vsSma50", "vsSma200", "volatility1Y", "rsi14", "relVolume"]) v[k] = null;
    v.beta = x.monthly && x.market ? beta(x.monthly, x.market) : null;
  }

  // ---- Statements by fiscal year, newest first
  const at = yearColumns(x.annual.ends);
  const years = (k: string): Value[] => at.map((i) => (i === null ? null : x.annual.rows[k]?.[i] ?? null));
  const latest = [x.annual.ends.at(-1), x.quarterly.ends.at(-1), x.ttm.ends[0]].filter(Boolean).sort().at(-1) ?? "";
  v.yearsOfData = x.annual.ends.length;
  // No statements, or old ones only: the exchange's share count still gives the size.
  if ((!latest || days(latest, x.today) > 548) && known(price) && known(x.shares) && known(adr) && adr > 0) { v.sharesOutstanding = x.shares / adr; v.marketCap = price * v.sharesOutstanding; }
  if (!latest || days(latest, x.today) > 548) { notes.push("stale statements"); return { values: v, series, notes }; }

  const t = (k: string): Value => x.ttm.rows[k]?.[0] ?? null;
  const q = (k: string): Value[] => x.quarterly.rows[k] ?? [], qe = x.quarterly.ends, nq = qe.length;
  const atYearEnd = !nq || qe[nq - 1] <= x.annual.ends.at(-1)!;
  // Mizuho and Orix report half-years only, so their last 12 months can end six months after the last full year.
  const between = !nq && days(x.annual.ends.at(-1) ?? latest, latest) > 25;
  // The 12 months before the last 12: the year before, or quarters five to eight back.
  const before = (k: string): Value => {
    if (between) return null;
    if (atYearEnd) return years(k)[1] ?? null;
    if (nq < 8 || Math.abs(days(qe[nq - 8], qe[nq - 1]) - 638) > 25) return null;
    const four = q(k).slice(-8, -4);
    return four.length === 4 && four.every(known) ? four.reduce<number>((a, b) => a + b!, 0) : null;
  };
  // Balances a year before the latest ones.
  const yearAgo = (k: string): Value => {
    if (between) return null;
    if (atYearEnd) return years(k)[1] ?? null;
    const j = qe.findIndex((e) => Math.abs(days(e, qe[nq - 1]) - 365) < 25);
    return j >= 0 ? q(k)[j] ?? null : null;
  };
  // No debt lines and next to no interest means no debt. No debt lines but real interest means we
  // don't know. Short-term debt counts as all of it only when the interest bill is that small too.
  const debtFrom = (get: (k: string) => Value): Value => {
    const total = get("totalDebt"), short = get("shortDebt"), interest = Math.abs(get("interestExpense") ?? 0), assets = get("totalAssets");
    if (known(total) || x.isBank || !known(assets)) return total;
    // Paccar and Textron name neither debt nor interest, and Ameriprise is a lender: silence there proves nothing.
    if (!known(short) && !known(get("interestExpense")) && assets * (x.usdRate ?? 1) > 8e9 && (get("totalLiabilities") ?? 0) > 0.5 * assets) return null;
    return known(short) && short > 0 ? (interest <= 0.12 * short ? short : null) : interest <= 0.002 * assets ? 0 : null;
  };
  // Companies such as Johnson & Johnson report no operating income: use profit before interest and tax.
  const ebit = (get: (k: string) => Value): Value => {
    const p = get("pretaxIncome"), i = get("interestExpense");
    return get("operatingIncome") ?? get("ebit") ?? (financial || !known(p) ? null : known(i) ? p + i : debtFrom(get) === 0 ? p : null);
  };
  const taxRate = (get: (k: string) => Value) => { const p = get("pretaxIncome"), tax = get("incomeTax"); return !known(p) || !known(tax) ? 0.21 : p <= 0 ? 0 : Math.min(0.35, Math.max(0, tax / p)); };
  const invested = (get: (k: string) => Value): Value => { const e = get("equity"), d = debtFrom(get), c = get("cashAndInvestments"); return known(e) && known(d) && known(c) ? e + d - c : null; };
  const overAverage = (top: Value, now: Value, was: Value): Value => (!known(top) || !known(now) || now <= 0 || (known(was) && was <= 0) ? null : top / (known(was) ? (now + was) / 2 : now));
  const afterTax = (get: (k: string) => Value): Value => { const o = ebit(get); return known(o) ? o * (1 - taxRate(get)) : null; };

  const col = (k: number) => (name: string): Value => (at[k] == null ? null : x.annual.rows[name]?.[at[k]!] ?? null);
  const byYear = (f: (get: (k: string) => Value, was: (k: string) => Value) => Value): Value[] => at.map((i, k) => (i === null ? null : f(col(k), col(k + 1))));

  // Per-share figures must square with profit and share count. Berkshire reports for its class A
  // shares, and some filers slip on units; then profit divided by shares is the safer figure.
  const eps = byYear((g) => {
    const e = g("epsDiluted"), n = g("netIncome"), s = g("sharesDiluted"), own = known(n) && known(s) && s > 0 ? n / s : null;
    if (!known(e)) return own;
    return known(own) && mismatch(e, own) ? own : e;
  });
  const revenue = years("revenue"), profit = years("netIncome"), fcf = years("freeCashFlow"), shares = years("sharesDiluted"), equity = years("equity");
  const roe = byYear((g, w) => overAverage(g("netIncome"), g("equity"), w("equity")));
  const roic = byYear((g, w) => overAverage(afterTax(g), invested(g), invested(w)));
  // Operating profit at or above revenue comes from one-off gains or a mislabelled line: no useful margin.
  const marginOf = (get: (k: string) => Value): Value => { const m = divide(get("operatingIncome"), get("revenue")); return known(m) && m < 1 ? m : null; };
  const operatingMargin = byYear(marginOf);
  const yearEndPrice = at.map((i) => (i === null || !x.monthly ? null : priceNear(x.monthly, x.annual.ends[i])));
  const peYears = eps.map((e, k) => divide(yearEndPrice[k], perListed(e)));
  const psYears = revenue.map((r, k) => { const p = yearEndPrice[k], s = shares[k]; return known(p) && known(s) && known(adr) && adr > 0 ? divide(p * s / adr, usd(r)) : null; });

  // ---- Size
  let cap = known(price) && known(x.shares) && x.shares > 0 && known(adr) && adr > 0 ? price * x.shares / adr : null;
  // Worth under 3% of its equity: nearly always a share count or a unit that is wrong, so better no figure.
  const net = usd(t("equity"));
  if (known(cap) && known(net) && net > 0 && cap / net < 0.03) { cap = null; notes.push(ODD_VALUE); }
  // Some give full debt only once a year. That figure stands in until the next one.
  const lastDebt = (): Value => {
    const i = x.quarterly.rows.totalDebt?.findLastIndex(known) ?? -1;
    return i >= 0 && days(qe[i], latest) < 400 ? q("totalDebt")[i] : null;
  };
  // Caterpillar and GM leave the debt lines out of their quarterly reports. A yearly report under
  // 400 days old that shows debt, or real interest, beats reading that silence as "no debt".
  const debtNow = (): Value => {
    if (x.isBank) return t("totalDebt");
    const end = x.annual.ends.at(-1), recent = end !== undefined && days(end, latest) < 400;
    const yearly = (k: string): Value => (recent ? x.annual.rows[k]?.at(-1) ?? null : null);
    const guess = debtFrom((k) => t(k) ?? (k === "interestExpense" ? yearly(k) : null)), quarter = lastDebt();
    // Omega Healthcare's quarterly reports label a credit line and nothing else. Half the debt gone, while the company
    // owes about as much as before and pays interest that only fits the old amount: the rest is missing.
    const now = t("totalDebt") ?? guess ?? quarter, was = yearly("totalDebt"), owes = t("totalLiabilities"), owed = yearly("totalLiabilities"), pays = Math.abs(t("interestExpense") ?? 0);
    if (known(now) && now > 0 && known(was) && now < was / 2 && known(owes) && known(owed) && owed - owes < 0.6 * (was - now) && pays > 0.12 * now && pays < 0.08 * was) return was;
    if (known(t("totalDebt"))) return t("totalDebt");
    // T-Mobile gives only the part due soon in quarterly reports. Far below the year's total means the rest is missing.
    if (known(guess) && guess > 0 && !known(t("longDebt")) && (yearly("longDebt") ?? 0) > 0 && guess < 0.6 * (yearly("totalDebt") ?? 0)) return quarter ?? yearly("totalDebt");
    if (guess !== 0) return guess ?? quarter ?? yearly("totalDebt");
    // Tencent Music stopped labelling its notes but still pays interest on them.
    const paid = Math.abs(t("interestExpense") ?? yearly("interestExpense") ?? 0), size = t("totalAssets") ?? 0;
    if (!known(yearly("totalDebt")) && paid > 0.001 * size && (years("totalDebt").slice(0, 3).find(known) ?? 0) > 0.01 * size) return null;
    return (yearly("totalDebt") ?? 0) > 0 ? quarter ?? yearly("totalDebt") : 0;
  };
  const debt = debtNow(), ebitNow = ebit(t), cash = t("cashAndInvestments");
  const ev = !x.isBank && known(cap) && known(debt) && known(cash) ? cap + usd(debt)! - usd(cash)! : null;
  v.marketCap = cap; v.enterpriseValue = known(rate) ? ev : null;
  for (const k of ["revenue", "operatingIncome", "netIncome", "freeCashFlow", "totalAssets", "equity"]) v[k] = usd(t(k));
  const ebitda = t("ebitda") ?? (financial ? null : add(ebitNow, t("depreciation")));
  v.ebitda = usd(ebitda);
  v.cashAndInvestments = usd(cash); v.totalDebt = usd(debt); v.sharesOutstanding = known(x.shares) && known(adr) && adr > 0 ? x.shares / adr : x.shares; // counted in US shares, like the price
  v.netCash = known(cash) && known(debt) && !x.isBank ? usd(cash - debt) : null;

  // ---- Valuation
  const profitNow = t("netIncome");
  let epsNow = t("epsDiluted");
  const implied = known(profitNow) && known(x.shares) && x.shares > 0 ? profitNow / x.shares : null;
  // Beyond this the count moved too much in the year, or a loss was filed without its minus sign.
  // Vornado earned $9 million, but its preferred holders are paid first: a filed loss per share stands.
  if (known(epsNow) && known(implied) && !(epsNow < 0 && implied > 0) && (mismatch(epsNow, implied) || epsNow / implied > 6 || (epsNow > 0.02 && implied < -0.02))) { notes.push("EPS does not match profit"); epsNow = implied; }
  epsNow ??= implied;
  // Worked out from the profit before a merger and the shares after it, it would be too small.
  const mixed = x.merged && epsNow === implied;
  // The last four quarters when they are newer than the statements, unless the statements' own profit per share is in doubt.
  const newer = x.recent && !notes.includes("EPS does not match profit") ? lastFour(x.recent) : null;
  const epsUsd = perListed(newer?.eps ?? epsNow);
  v.pe = (newer ? newer.eps < 0 : known(profitNow) && profitNow < 0) || notes.includes(ODD_VALUE) ? null : divide(price, epsUsd);
  // Five years of profit for one share's price, or ten thousand years' worth: the inputs don't belong together.
  const unfit = mixed || notes.includes(ODD_VALUE) || (known(v.pe) && v.pe > 0 && (v.pe < 0.2 || v.pe > 1e4));
  if (unfit) v.pe = null;
  // Ratios this large only say that sales or equity are next to nothing, or filed in the wrong unit.
  const upTo = (n: Value, max: number): Value => (known(n) && n <= max ? n : null);
  v.ps = upTo(divide(cap, newer?.revenue ? usd(newer.revenue) : v.revenue), 5000); v.pb = upTo(divide(cap, v.equity), 1000); v.pfcf = divide(cap, v.freeCashFlow);
  v.evEbitda = known(ev) && ev > 0 ? divide(ev, v.ebitda) : null; v.evSales = known(ev) && ev > 0 ? divide(ev, v.revenue) : null;
  v.earningsYield = unfit ? null : known(epsUsd) && known(price) && price > 0 ? epsUsd / price : divide(v.netIncome, cap); v.fcfYield = divide(v.freeCashFlow, cap);
  const usual = (list: Value[], now: Value): Value => { const past = list.slice(0, 10).filter(known); return known(now) && past.length >= 6 ? now / median(past) - 1 : null; };
  v.peVs10y = usual(peYears, v.pe); v.psVs10y = usual(psYears, v.ps);
  // Clearway's past counts are its class A shares only, today's market cap has all classes: the two can't be compared.
  const counted = t("sharesDiluted") ?? (x.quarterly.rows.sharesDiluted ?? []).findLast(known) ?? shares.find(known) ?? null, wider = !x.issued && known(x.shares) && known(counted) && counted > 0 ? x.shares / counted : 1;
  if (v.psVs10y !== null && (wider > 1.25 || wider < 0.8)) { v.psVs10y = null; notes.push(MIXED_SHARES); }
  const tenEps = eps.slice(0, 10);
  v.pe10 = tenEps.length === 10 && tenEps.every(known) ? divide(price, perListed(mean(tenEps as number[]))) : null;

  // ---- Growth
  const quarterGrowth = (k: string) => growth(nq ? q(k)[nq - 1] ?? null : null, nq >= 5 && Math.abs(days(qe[nq - 5], qe[nq - 1]) - 365) < 25 ? q(k)[nq - 5] ?? null : null);
  v.revenueGrowth = x.rebased ?? (between ? x.grew?.revenue ?? growth(years("revenue")[0], years("revenue")[1]) : growth(t("revenue"), before("revenue"))); v.revenueGrowthQ = quarterGrowth("revenue");
  v.epsGrowth = notes.includes("EPS does not match profit") ? null : between ? x.grew?.epsDiluted ?? growth(years("epsDiluted")[0], years("epsDiluted")[1]) : growth(t("epsDiluted"), before("epsDiluted")); v.epsGrowthQ = quarterGrowth("epsDiluted");
  for (const n of [3, 5, 10, 15]) v[`revenueCagr${n}`] = cagr(revenue, n);
  for (const n of [3, 5, 10]) v[`epsCagr${n}`] = cagr(eps, n);
  for (const n of [5, 10]) v[`fcfCagr${n}`] = cagr(fcf, n);
  v.sharesCagr5 = cagr(shares, 5);
  v.sharesChange10 = growth(shares[0] ?? null, shares[10] ?? null);
  if (Math.abs(v.sharesChange10 ?? 0) > 100) v.sharesChange10 = null; // a shell that became another company
  v.peg = known(v.epsCagr5) && v.epsCagr5 > 0 ? divide(v.pe, v.epsCagr5 * 100) : null;

  // ---- Profitability
  v.grossMargin = divide(t("grossProfit"), t("revenue")); v.operatingMargin = marginOf(t);
  v.netMargin = divide(profitNow, t("revenue")); v.fcfMargin = divide(t("freeCashFlow"), t("revenue")); v.rndToRevenue = divide(t("rnd"), t("revenue"));
  // Honeywell's sales were restated without the business it split off, its profit and cash flow still include it.
  const four = q("revenue").slice(-4), sold = t("revenue");
  if (x.rebased !== undefined && known(sold) && sold > 0 && four.length === 4 && four.every(known) && Math.abs(four.reduce<number>((a, b) => a + b!, 0) / sold - 1) > 0.05) v.netMargin = v.fcfMargin = null;
  v.roe = overAverage(profitNow, t("equity"), yearAgo("equity")); v.roa = overAverage(profitNow, t("totalAssets"), yearAgo("totalAssets"));
  const own = t("equity"), investedNow = known(own) && known(debt) && known(cash) ? own + debt - cash : null;
  v.roic = x.isBank ? null : overAverage(afterTax(t), investedNow, invested(yearAgo));
  const tenYearMean = (list: Value[]): Value => { const good = list.slice(0, 10).filter(known); return list.length >= 10 && good.length >= 8 ? mean(good) : null; };
  v.roeAvg10 = tenYearMean(roe); v.roicAvg10 = x.isBank ? null : tenYearMean(roic); v.operatingMarginAvg10 = tenYearMean(operatingMargin);
  v.operatingMarginChange5 = known(operatingMargin[0]) && known(operatingMargin[5]) ? operatingMargin[0] - operatingMargin[5] : null;

  // ---- Financial health
  v.debtToEquity = divide(debt, t("equity"));
  v.netDebtToEbitda = known(debt) && known(cash) && !x.isBank ? divide(debt - cash, ebitda) : null;
  v.currentRatio = divide(t("currentAssets"), t("currentLiabilities"));
  v.quickRatio = known(t("currentAssets")) ? divide(t("currentAssets")! - (t("inventory") ?? 0), t("currentLiabilities")) : null;
  v.interestCover = x.isBank ? null : divide(ebitNow, t("interestExpense"));
  v.piotroski = at.length > 1 && at[1] !== null ? piotroski(col(0), col(1)) : null;
  const A = t("totalAssets"), L = usd(t("totalLiabilities")), working = add(t("currentAssets"), known(t("currentLiabilities")) ? -t("currentLiabilities")! : null);
  const parts = [divide(working, A), divide(t("retainedEarnings"), A), divide(ebitNow, A), divide(cap, L), divide(t("revenue"), A)];
  v.altmanZ = !financial && parts.every(known) ? 1.2 * parts[0]! + 1.4 * parts[1]! + 3.3 * parts[2]! + 0.6 * parts[3]! + parts[4]! : null;

  // ---- Track record
  v.revenueUpYears10 = changes(revenue, 10); v.epsUpYears10 = changes(eps, 10);
  v.revenueStreak = streak(revenue, grew); v.profitStreak = streak(profit, (n) => n > 0);
  v.profitYears10 = passes(profit, 10, (n) => n > 0); v.epsPositiveYears10 = passes(eps, 10, (n) => n > 0); v.fcfYears10 = passes(fcf, 10, (n) => n > 0);
  // Negative equity counts as a miss, but a year without the figures means no score at all.
  v.roe15Years10 = [profit, equity].every((l) => l.length >= 10 && l.slice(0, 10).every(known)) ? roe.slice(0, 10).filter((r) => known(r) && r > 0.15).length : null;
  v.sharesDownYears10 = changes(shares, 10, false);
  const moves = revenue.slice(0, -1).map((r, i) => growth(r, revenue[i + 1])).filter(known);
  v.revenueWorstYear = moves.length >= 5 ? Math.min(...moves) : null;
  const lastQuarters = q("netIncome").toReversed(), even = nq < 2 || days(qe[nq - 2], qe[nq - 1]) < 110;
  v.profitQuarters = even ? streak(lastQuarters, (n) => n > 0) : null;
  const profitBefore = before("netIncome");
  v.turnedProfitable = known(v.profitQuarters) && known(profitBefore) ? Number(v.profitQuarters >= 2 && profitBefore < 0) : null;

  // ---- Dividends
  let paidByYear: number[] | null = null, regular: Dividend[] = [];
  if (x.dividends && x.monthly?.length) {
    regular = regularDividends(x.dividends, price);
    const lastYear = regular.filter((d) => d.date > monthsBefore(x.today, 12) && d.date <= x.today).reduce((s, d) => s + d.amount, 0);
    const active = lastYear > 0;
    v.dividendPerShare = active ? lastYear : null;
    v.dividendYield = active ? divide(lastYear, price) : null;
    v.payoutRatio = active ? divide(lastYear, epsUsd) : null;
    // A hole in the price site's list, over three times the usual wait: the company's own total for the year is better (Gladstone Investment).
    const told = x.adrRatio === undefined ? t("dividendPerShare") : null, gaps = regular.slice(-14).map((d, i, all) => (i ? days(all[i - 1].date, d.date) : 0)).slice(1), wait = [...gaps].sort((a, b) => a - b)[gaps.length >> 1];
    if (known(told) && known(price) && lastYear < told / 2 && told < price * 0.3 && gaps.length > 5 && Math.max(...gaps.slice(-4)) > 3 * wait) { v.dividendPerShare = told; v.dividendYield = told / price; v.payoutRatio = divide(told, epsUsd); }
    // The dividend list can go back further than the prices. Its first year may be incomplete.
    const firstPaid = regular[0]?.date ?? "", since = firstPaid && firstPaid < x.monthly[0].date ? `${firstPaid.slice(0, 4)}-02` : x.monthly[0].date;
    paidByYear = dividendYears(regular, since, x.today);
    v.dividendYearsPaid = active ? streak(paidByYear, (n) => n > 0) ?? 0 : 0;
    // Old amounts are rounded after splits, so ignore changes too small to be real.
    const raised = (n: number, was: Value) => known(was) && was > 0 && n > was * 1.002;
    v.dividendYearsGrown = active ? streak(paidByYear, raised) ?? 0 : 0;
    v.dividendRaisedYears10 = paidByYear.length >= 11 ? paidByYear.slice(0, 10).filter((n, i) => raised(n, paidByYear![i + 1])).length : null;
    v.dividendCagr5 = active ? cagr(paidByYear, 5) : null; v.dividendCagr10 = active ? cagr(paidByYear, 10) : null;
  }
  const out = t("dividendsPaid");
  // Price sites often miss dividends on foreign listings. When the list holds under half of what the
  // company's own cash flow says it paid in the same 12 months, use the cash flow, and leave out the
  // streaks, which would be wrong. A loss maker whose complete list has nothing recent has stopped paying.
  const paidShare = x.adrRatio !== undefined && known(out) && out > 0 && known(cap) && known(price) ? usd(out)! / cap * price : null;
  const paidEnd = x.ttm.ends[0] ?? "", paidStart = paidEnd && monthsBefore(paidEnd, 12);
  const listed = (x.dividends ?? []).filter((d) => d.date > paidStart && d.date <= paidEnd).reduce((s, d) => s + d.amount, 0);
  if (known(cap) && known(price) && known(paidShare) && paidShare / price > 0.001 && (listed < paidShare / 2 || (profitNow ?? 0) > 0) && (v.dividendPerShare ?? 0) < paidShare / 2) {
    v.dividendYield = usd(out)! / cap; v.dividendPerShare = known(price) ? v.dividendYield * price : null; v.payoutRatio = divide(out, profitNow);
    for (const k of ["dividendYearsPaid", "dividendYearsGrown", "dividendRaisedYears10", "dividendCagr5", "dividendCagr10"]) v[k] = null;
    paidByYear = null;
  }
  const paidCash = usualPayout(out, x.annual.rows.dividendsPaid?.at(-1) ?? null, x.adrRatio === undefined ? v.dividendPerShare : null, x.shares);
  v.fcfPayoutRatio = known(paidCash) && paidCash > 0 ? divide(paidCash, t("freeCashFlow")) : null;
  v.buybackYield = divide(usd(t("buybacks")), cap);

  // ---- Yearly figures for custom filters
  const all: Record<string, Value[]> = {
    revenue, netIncome: profit, epsDiluted: eps, freeCashFlow: fcf,
    grossMargin: byYear((g) => divide(g("grossProfit"), g("revenue"))), operatingMargin, netMargin: byYear((g) => divide(g("netIncome"), g("revenue"))),
    roe, roic: x.isBank ? roic.map(() => null) : roic, debtToEquity: byYear((g) => divide(debtFrom(g), g("equity"))),
    // One source for the whole line: price history when it covers the company, else the reports.
    dividendPerShare: (regular.length || x.dividends) && (paidByYear || !known(v.dividendYield)) ? at.map((i) => {
      if (i === null) return null;
      const end = x.annual.ends[i], start = monthsBefore(end, 12);
      return x.monthly![0].date > start ? null : regular.filter((d) => d.date > start && d.date <= end).reduce((s, d) => s + d.amount, 0);
    }) : years("dividendPerShare").map(perListed),
    sharesDiluted: shares, pe: peYears,
  };
  for (const [k, list] of Object.entries(all)) {
    series[k] = MONEY.has(k) ? list.map(usd) : k === "epsDiluted" ? list.map(perListed) : list;
    while (series[k].length && series[k].at(-1) === null) series[k].pop();
  }
  v.ebit = usd(ebitNow); // for the joint rank only
  // Kimberly-Clark has the shares it paid for Kenvue with, but not yet a report with Kenvue's sales in it.
  if (x.merged) for (const k of ["ps", "pb", "pfcf", "evEbitda", "evSales", "fcfYield", "buybackYield", "psVs10y", "altmanZ", "ebit"]) v[k] = null;
  // More than 30% of the share price paid out in a year is a company handing back its money, not a yield.
  // More than the whole price dates from before a merger of shares that the price site didn't restate.
  if (known(v.dividendYield) && v.dividendYield > 1) v.dividendPerShare = v.payoutRatio = null;
  if (known(v.dividendYield) && v.dividendYield > 0.3) v.dividendYield = null;
  // Sales below zero are a bank's or fund's losses on what it holds, so there is no growth rate to speak of.
  for (const k of ["revenueGrowth", "revenueGrowthQ", "revenueWorstYear"]) if (known(v[k]) && v[k] < -1) v[k] = null;
  // These can't be negative. Below zero, two lines of the report don't belong together.
  for (const k of ["quickRatio", "buybackYield", "rndToRevenue"]) if (known(v[k]) && v[k] < 0) v[k] = v[k] > -0.001 ? 0 : null;
  // Ten years of profits per share grow without limit when each share stands for thousands of old ones, and can add up to almost nothing.
  if (known(v.pe10) && (v.pe10 < 0.5 || v.pe10 > 1000)) v.pe10 = null;
  // A hundredfold change starts from next to nothing, so the percentage says nothing either.
  for (const k of ["revenueGrowth", "revenueGrowthQ", "epsGrowth", "epsGrowthQ"]) if (known(v[k]) && Math.abs(v[k]) > 100) v[k] = null;
  // More cash than sales is money that clients of a broker or payment firm keep with it.
  if (financial && known(v.fcfMargin) && v.fcfMargin > 1) v.fcfMargin = v.pfcf = v.fcfYield = null;
  // A foreign listing with a yield this small and no payments in its own reports: the price site missed most of them.
  if (x.adrRatio !== undefined && !known(out) && known(v.dividendYield) && v.dividendYield < 0.001) for (const k of ["dividendYield", "dividendPerShare", "payoutRatio", "dividendYearsPaid", "dividendYearsGrown", "dividendRaisedYears10", "dividendCagr5", "dividendCagr10"]) v[k] = null;
  return { values: v, series, notes, worked: { totalDebt: debt, ebit: ebitNow, ebitda } };
}

/** Joint rank on cheapness (operating profit / enterprise value) and quality (ROIC). 1 is best. */
export function magicRanks(rows: { cap: Value; ev: Value; income: Value; roic: Value; sector: string }[]): Value[] {
  const fit = rows.map((r, i) => ({ r, i })).filter(({ r }) => known(r.cap) && r.cap >= 1e9 && known(r.ev) && r.ev > 0 && known(r.income) && r.income > 0 && known(r.roic) && !["Financials", "Utilities"].includes(r.sector));
  const place = (score: (r: (typeof rows)[number]) => number) => new Map([...fit].sort((a, b) => score(b.r) - score(a.r)).map(({ i }, n) => [i, n]));
  const cheap = place((r) => r.income! / r.ev!), good = place((r) => r.roic!), out: Value[] = rows.map(() => null);
  fit.sort((a, b) => cheap.get(a.i)! + good.get(a.i)! - cheap.get(b.i)! - good.get(b.i)! || good.get(a.i)! - good.get(b.i)!).forEach(({ i }, n) => { out[i] = n + 1; });
  return out;
}
