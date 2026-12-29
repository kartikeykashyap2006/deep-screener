// Turns one company's raw SEC facts into yearly and quarterly statements.
import { BALANCES, FLOWS, OWNERS_PROFIT, type Item } from "./concepts.ts";
import { agreeOnShares } from "./metrics.ts";

export type Fact = { start?: string; end: string; val: number; accn: string; fy: number | null; fp: string | null; form: string; filed: string };
export type Facts = Record<string, { units: Record<string, Fact[]> }>;
export type Split = { date: string; ratio: number };
type Value = number | null;
export type Table = { labels: string[]; ends: string[]; rows: Record<string, Value[]> };
type Year = { start: number; end: number; label: number; quarters: (number | null)[]; open: boolean; stub?: boolean };

const DAY = 86400000;
export const day = (iso: string) => Math.round(Date.parse(iso) / DAY);
export const iso = (d: number) => new Date(d * DAY).toISOString().slice(0, 10);
const near = (a: number, b: number, slack: number) => Math.abs(a - b) <= slack;
const FORMS = /^(10-K|10-Q|8-K)/;
const UNITS = { usd: "USD", perShare: "USD/shares", shares: "shares" } as const;

const SLIPS = [1e3, 1e6, 1e-3, 1e-6];
/** `past` holds every value filed for the period, oldest first. */
type Span = { start: number; end: number; val: number; filed: string; past?: Span[] };

// Keeps the most recently filed value for each period, so restatements win, and puts
// per-share figures filed before a stock split on today's share basis. The exception is a lone
// newest value a round thousand or million times off from two or more that agree: a unit slip.
function readTag(facts: Facts, tag: string, item: Item, splits: Split[]): Span[] {
  const unit = item.unit ?? "usd";
  const best = new Map<string, Span>(), all = new Map<string, Span[]>(), yearly = new Set<string>(), yearlyForm = new Set<string>();
  // The same amount on two different quarters of one report: one of the dates is wrong.
  const sameAmount = new Map<string, Set<string>>();
  for (const f of facts[tag]?.units[UNITS[unit]] ?? []) if (f.start && f.val && /^10-Q/.test(f.form)) {
    const key = `${f.accn}|${f.val}|${Math.round((day(f.end) - day(f.start)) / 30)}`;
    sameAmount.set(key, (sameAmount.get(key) ?? new Set()).add(f.end));
  }
  for (const f of facts[tag]?.units[UNITS[unit]] ?? []) {
    if (!FORMS.test(f.form) || f.end > f.filed) continue; // a day still to come is a typing mistake
    const key = `${f.start ?? ""}|${f.end}`;
    // A quarterly report never restates a full year: such a date is a filing mistake.
    if (f.start && /^10-Q/.test(f.form) && day(f.end) - day(f.start) > 340 && best.has(key)) continue;
    if (f.start && best.has(key) && (sameAmount.get(`${f.accn}|${f.val}|${Math.round((day(f.end) - day(f.start)) / 30)}`)?.size ?? 0) > 1) continue;
    const factor = unit === "usd" ? 1 : splits.reduce((n, s) => (s.date > f.filed ? n * s.ratio : n), 1);
    // Disney files its interest bill as a negative expense, Crown Castle its dividends as negative payments.
    const val = unit === "perShare" ? f.val / factor : /^(InterestExpense|PaymentsOf|Distribution)/.test(tag) ? Math.abs(f.val) : f.val * factor;
    const span = { start: f.start ? day(f.start) : NaN, end: day(f.end), val, filed: f.filed }, list = all.get(key), seen = best.get(key);
    // After a reverse merger the quarterly report shows the other company's year-end. Keep our own.
    if (!f.start && unit === "usd" && seen && yearly.has(key) && /^10-Q/.test(f.form) && !(val / seen.val > 0.6 && val / seen.val < 1.67)) continue;
    if (!f.start && /^10-K/.test(f.form)) yearly.add(key);
    if (f.start && /^10-K/.test(f.form)) yearlyForm.add(`${day(f.start)}|${day(f.end)}`);
    if (list) list.push(span); else all.set(key, [span]);
    if (!seen || seen.filed < f.filed) best.set(key, span);
  }
  for (const [key, list] of all) {
    const pick = best.get(key)!, rest = list.filter((s) => s.filed < pick.filed && s.val);
    const off = (s: Span) => SLIPS.some((f) => Math.abs(pick.val / s.val / f - 1) < 0.1);
    if (rest.length > 1 && rest.every(off)) best.set(key, rest.sort((a, b) => a.filed.localeCompare(b.filed)).at(-1)!);
  }
  // The newest report puts the figure of another year on this one's date (Nutanix), against two or more older ones.
  for (const [key, list] of all) {
    const pick = best.get(key)!, rest = list.filter((s) => s.filed < pick.filed).sort((a, b) => a.filed.localeCompare(b.filed)), told = rest.at(-1), length = pick.end - pick.start;
    if (!told || !pick.val || rest.length < 2 || alike(told.val, pick.val) || !rest.every((s) => alike(s.val, told.val))) continue;
    if ([...best].some(([k, s]) => k !== key && s.val === pick.val && [1, 2, 3].some((n) => near(Math.abs(s.end - pick.end), 365 * n, 12)) && (Number.isNaN(length) ? Number.isNaN(s.start) : near(s.end - s.start, length, 12)))) best.set(key, told);
  }
  const out = [...best.entries()].map(([key, span]) => ({ ...span, past: all.get(key)!.sort((a, b) => a.filed.localeCompare(b.filed)) }));
  // L3Harris dated a full year as its last quarter, and filed no full year. It fits when it is a bit more than the nine months before.
  if (!item.average && unit !== "perShare") for (const s of out) {
    if (!yearlyForm.has(`${s.start}|${s.end}`) || s.end - s.start > 105 || s.end - s.start < 75 || out.some((y) => near(y.end, s.end, 3) && y.end - y.start > 340)) continue;
    const nine = out.find((y) => near(y.end, s.start - 1, 3) && y.end - y.start > 255 && y.end - y.start < 290);
    if (nine && nine.val > 0 && s.val > 1.15 * nine.val && s.val < 1.6 * nine.val) s.start = nine.start;
  }
  // A full-year amount dated as the last quarter.
  return item.average || unit !== "usd" ? out : out.filter((s) => !(s.val && s.end - s.start < 105 && out.some((y) => near(y.end, s.end, 3) && y.end - y.start > 340 && near(y.val / s.val, 1, 0.001))));
}

const ANCHORS = ["NetIncomeLoss", "ProfitLoss", "EarningsPerShareDiluted", "EarningsPerShareBasic", "NetCashProvidedByUsedInOperatingActivities", "IncomeTaxExpenseBenefit", "Revenues", "SalesRevenueNet", "RevenueFromContractWithCustomerExcludingAssessedTax", "NetIncomeLossAvailableToCommonStockholdersBasic"];

export function findYears(facts: Facts): Year[] {
  const annual: Fact[] = [], interim: Fact[] = [], young: Fact[] = [];
  for (const tag of ANCHORS) {
    for (const list of Object.values(facts[tag]?.units ?? {})) {
      for (const f of list) {
        if (!f.start || f.end > f.filed) continue; // a report can't cover days still to come
        const length = day(f.end) - day(f.start);
        if (/^10-K/.test(f.form) && length > 340 && length < 385) annual.push(f);
        else if (/^10-K/.test(f.form) && length > 5 && length < 340) young.push(f);
        else if (/^10-Q/.test(f.form)) interim.push(f);
      }
    }
  }
  // A company in its first year has only a short one, or none yet.
  const short = annual.length ? young.filter((f) => day(f.end) - day(f.start!) > 60) : [];
  if (!annual.length) annual.push(...young);
  if (!annual.length) return firstYear(interim);

  // The newest period in each annual report is that report's own fiscal year.
  const own = new Map<string, Fact>();
  for (const f of annual) if (!own.has(f.accn) || f.end > own.get(f.accn)!.end) own.set(f.accn, f);
  const ownEnds = [...own.values()].map((f) => day(f.end));
  const found = new Map<number, { start: number; end: number; votes: number }>();
  for (const f of annual) {
    const start = day(f.start!), end = day(f.end);
    // Accept a report's own year, or an earlier comparison year that lines up with one.
    if (!ownEnds.some((o) => near((o - end) / 365.25, Math.round((o - end) / 365.25), 0.03))) continue;
    const hit = [...found.values()].find((y) => near(y.end, end, 6));
    if (hit) hit.votes++;
    else found.set(end, { start, end, votes: 1 });
  }
  const years = [...found.values()].sort((a, b) => a.end - b.end)
    .filter((y, i, all) => !all.some((o) => o !== y && Math.abs(o.end - y.end) < 330 && o.votes > y.votes));

  // Companies name fiscal years differently (a year ending January 2026 may be 2025 or
  // 2026), so follow whichever convention the company's own reports use most.
  const plain = (end: number) => new Date((end - 10) * DAY).getUTCFullYear();
  const tally = new Map<number, number>();
  for (const f of own.values()) {
    if (short.some((s) => s.accn === f.accn && s.end > f.end)) continue; // that report is named after its short year
    const offset = (f.fy ?? NaN) - plain(day(f.end));
    if (Math.abs(offset) <= 1) tally.set(offset, (tally.get(offset) ?? 0) + 1);
  }
  const offset = [...tally].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;

  const quarterEnds = new Set<number>();
  const newest = new Map<string, number>();
  for (const f of interim) newest.set(f.accn, Math.max(newest.get(f.accn) ?? 0, day(f.end)));
  for (const f of interim) {
    const end = day(f.end), top = newest.get(f.accn)!;
    if (end === top) quarterEnds.add(end);
  }
  // Last year's quarter, from this year's report. FedEx moved its year-end by a month, and then compares with months
  // it never reported as a quarter: the quarter it did report stays.
  for (const f of interim) {
    const end = day(f.end), top = newest.get(f.accn)!;
    if (near(top - end, 364, 8) && ![...quarterEnds].some((q) => q !== end && near(q, end, 45))) quarterEnds.add(end);
  }
  let last = years.at(-1)!;
  const spans = years.map((y) => ({ ...y, open: false, stub: false }));
  const latest = Math.max(...newest.values(), 0);
  // Ferguson moved its year-end from July to December, and Skydance began in the middle of a year. Such a short
  // year gets no yearly column, but the quarters after it need a place. The same when a yearly report is missing.
  const begun = Math.max(0, ...short.map((f) => day(f.start!)));
  const bridge = (end: number) => { last = { start: last.end + 1, end, votes: 0 }; spans.push({ ...last, open: false, stub: true }); };
  const shortEnd = Math.max(0, ...short.map((f) => day(f.end)));
  if (shortEnd > last.end + 60 && shortEnd < last.end + 385) {
    if (begun > last.end + 60 && begun < shortEnd - 60) bridge(begun - 1); // under the old owners
    bridge(shortEnd);
  }
  while (latest > last.end + 385) bridge(last.end + 365);
  if (latest > last.end + 40) spans.push({ start: last.end + 1, end: last.end + 365, votes: 0, open: true, stub: false });

  return spans.map(({ start, end, open, stub }) => {
    const quarters: (number | null)[] = [null, null, null];
    for (const q of quarterEnds) {
      if (q <= start + 40 || q >= end - (stub ? 30 : 40)) continue;
      quarters[Math.min(3, Math.max(1, Math.round((q - start) / 91.25))) - 1] = q;
    }
    return { start, end, open, stub, label: plain(end) + offset, quarters };
  });
}

// Newly listed, with quarterly reports only. They hold the quarters so far, the same quarters a year earlier,
// and the closing balances of the year before.
function firstYear(interim: Fact[]): Year[] {
  const newest = new Map<string, number>();
  for (const f of interim) newest.set(f.accn, Math.max(newest.get(f.accn) ?? 0, day(f.end)));
  // A report's last day is the one most of its amounts end on, not a later day it mentions in passing.
  for (const accn of newest.keys()) {
    const count = new Map<number, number>();
    for (const f of interim) if (f.accn === accn) count.set(day(f.end), (count.get(day(f.end)) ?? 0) + 1);
    const most = Math.max(...count.values());
    newest.set(accn, Math.max(...[...count].filter(([, n]) => n >= most / 3).map(([e]) => e)));
  }
  const latest = Math.max(0, ...newest.values()), longest = interim.filter((f) => day(f.end) === latest).sort((a, b) => a.start!.localeCompare(b.start!))[0];
  if (!longest) return [];
  const start = day(longest.start!), ends = new Set(newest.values());
  // The year before began on the day last year's figures up to the same quarter begin.
  const then = interim.filter((f) => near(day(f.end), latest - 364, 8) && near(day(f.start!), start - 364, 8)).map((f) => day(f.start!)), before = then.length ? Math.min(...then) : start - 365;
  const quarters = (from: number, isEnd: (d: number) => boolean) => {
    const out: (number | null)[] = [null, null, null];
    const add = (end: number) => { const q = Math.round((end - from) / 91.25); if (q >= 1 && q <= 3 && near(end - from, q * 91.25, 14) && isEnd(end)) out[q - 1] ??= end; };
    // Amounts since the year began, and amounts for three months: those also tell where the quarter before ended.
    for (const f of interim) if (near(day(f.start!), from, 5)) add(day(f.end));
    for (const f of interim) if (near(day(f.end) - day(f.start!), 91, 8)) { add(day(f.end)); add(day(f.start!) - 1); }
    return out;
  };
  const label = new Date((start - 10) * DAY).getUTCFullYear(), now = quarters(start, (d) => ends.has(d) || d < latest - 60);
  return [
    { start: before, end: start - 1, open: false, label, quarters: quarters(before, () => true) },
    { start, end: start + 364, open: true, label: label + 1, quarters: now },
  ];
}

/** `known`: the year-to-date figure as it stood when the full year was filed, before any later restatement. */
type Series = { year: Value[]; quarter: Value[][]; toDate: Value[][]; known: Value[][] };

/** The day a year before a quarter's end, where last year's quarter ended on another day because the year-end moved. */
function yearBefore(years: Year[], i: number, q: number): number | null {
  const now = years[i]?.quarters[q], then = years[i - 1]?.quarters[q];
  return now && then && years[i].open && !years[i - 1].stub && !near(now - then, 364, 20) && near(now - then, 364, 60) ? now - 365 : null;
}

function flowSeries(spans: Span[], years: Year[], average: boolean, asRestated?: Set<number>): Series {
  const find = (start: number, end: number) => spans.find((s) => near(s.end, end, 3) && near(s.start, start, 7));
  const at = (start: number, end: number) => find(start, end)?.val ?? null;
  const year: Value[] = [], quarter: Value[][] = [], sofar: Value[][] = [], known: Value[][] = [];
  for (const [n, y] of years.entries()) {
    const full = y.open ? null : at(y.start, y.end);
    const ends = [...y.quarters, y.open ? null : y.end];
    const toDate = ends.map((e) => (e === null ? null : at(y.start, e)));
    const filed = y.open ? undefined : find(y.start, y.end)?.filed;
    const then = ends.map((e, i) => (e === null ? null : find(y.start, e)?.past?.findLast((s) => filed !== undefined && !asRestated?.has(n) && s.filed <= filed)?.val ?? toDate[i]));
    const q: Value[] = ends.map((e, i) => {
      if (e === null) return null;
      // A nine-month year has only two quarters before its last one.
      const j = ends.findLastIndex((x, k) => k < i && x !== null), before = j < 0 ? y.start - 1 : ends[j]!;
      if (j !== i - 1 && (e - before < 75 || e - before > 105)) return null;
      // A quarter that comes with the leftover month of a moved year-end. Only its own three months belong here.
      const moved = j < 0 && e - before > 116 ? spans.find((s) => near(s.end, e, 3) && near(s.end - s.start, 91, 8)) : undefined;
      if (moved || (j < 0 && e - before > 120)) return moved?.val ?? null;
      const direct = at(before + 1, e);
      // U-Haul filed a loss without its minus sign. The year-to-date figures show which way it went.
      if (direct && !average && j >= 0 && toDate[i] !== null && toDate[j] !== null && alike(direct, toDate[j]! - toDate[i]!)) return -direct;
      if (direct !== null) return direct;
      if (average) return null;
      return j >= 0 && toDate[i] !== null && toDate[j] !== null ? toDate[i]! - (i === 3 ? then : toDate)[j]! : null;
    });
    year.push(full);
    quarter.push(q);
    sofar.push(toDate); known.push(then.map((v, i) => { const e = i < 3 ? yearBefore(years, n + 1, i) : null; return e === null ? v : at(y.start, e); }));
  }
  return { year, quarter, toDate: sofar, known };
}

function balanceSeries(spans: Span[], years: Year[]): Series {
  const at = (end: number | null) => (end === null ? null : spans.find((s) => Number.isNaN(s.start) && near(s.end, end, 3))?.val ?? null);
  const quarter = years.map((y) => [...y.quarters, y.open ? null : y.end].map(at));
  return { year: years.map((y) => (y.open ? null : at(y.end))), quarter, toDate: quarter, known: quarter };
}

const zip = (list: Series[], pick: (values: Value[]) => Value): Series => ({
  year: list[0].year.map((_, i) => pick(list.map((s) => s.year[i]))),
  quarter: list[0].quarter.map((q, i) => q.map((_, j) => pick(list.map((s) => s.quarter[i][j])))),
  toDate: list[0].toDate.map((q, i) => q.map((_, j) => pick(list.map((s) => s.toDate[i][j])))),
  known: list[0].known.map((q, i) => q.map((_, j) => pick(list.map((s) => s.known[i][j])))),
});
const alike = (a: Value, b: Value, slack = 0.005) => a !== null && b !== null && Math.abs(a - b) <= slack * Math.max(Math.abs(a), Math.abs(b));
const first = (v: Value[]) => v.find((x) => x !== null) ?? null;
// The same amount under two labels, one of them a thousand times too big, is a unit slip.
const largest = (v: Value[]) => {
  const n = v.filter((x) => x !== null).filter((x, _, all) => !all.some((o) => o > 0 && Math.abs(x / o / 1000 - 1) < 1e-6));
  return n.length ? Math.max(...n) : null;
};
const total = (v: Value[]) => (v.some((x) => x === null) ? null : v.reduce((a, b) => a! + b!, 0));
const partial = (v: Value[]) => { const n = v.filter((x) => x !== null); return n.length ? n.reduce((a, b) => a + b, 0) : null; };

function resolve(item: Item, read: (tag: string) => Series): Series {
  const options: Series[] = [];
  if (item.exact) options.push(...item.exact.map(read));
  if (item.max) {
    const parts = item.max.map(read), top = zip(parts, largest);
    // A year 20 times the years on both sides is a filing slip when another label gives a sane figure.
    top.year = top.year.map((v, i) => {
      const around = [top.year[i - 1], top.year[i + 1]].filter((n) => n != null && n > 0) as number[];
      if (v === null || around.length < 2 || v < 20 * Math.max(...around)) return v;
      return largest(parts.map((p) => p.year[i]).filter((n) => n !== null && n < v / 20)) || v;
    });
    options.push(top);
  }
  if (item.tags) options.push(...item.tags.map(read));
  if (item.sum) options.push(zip(item.sum.map((g) => zip(g.map(read), first)), total));
  if (item.any) {
    const groups = item.any.map((g) => zip(g.map(read), first)), sum = zip(groups, partial), kinds = groups.map((g) => g.year.filter((v) => v !== null).length);
    // Microsoft gives depreciation once a year and amortisation every quarter. A quarter with only one of them is left blank.
    sum.quarter = sum.quarter.map((q, i) => q.map((v, j) => {
      const full = groups.map((g) => g.year[i] ?? (i === sum.year.length - 1 ? g.year[i - 1] : null) ?? null);
      return groups.some((g, k) => kinds[k] && full[k] !== null && Math.abs(full[k]!) > 0.05 * Math.abs(partial(full)!) && g.quarter[i][j] === null) ? null : v;
    }));
    options.push(sum);
  }
  if (item.parts) {
    const whole = zip((item.exact ?? []).map(read), first), sum = zip(item.parts.map((g, k) => zip(g.map(read), k ? first : largest)), partial); // drilling, or the total with it
    // Dow files its total twice, once as machinery. Adding the other kinds to it would count something else on top.
    const total = zip(options, first), twice = zip(["PaymentsToAcquireProductiveAssets", "PaymentsToAcquireMachineryAndEquipment"].map(read), ([a, b]) => (a !== null && a > 0 && a === b ? a : null));
    return zip([whole, twice, zip([total, sum], largest)], first);
  }
  const main = zip(options, first);
  if (!item.partial) return main;
  // One choice for the whole company, from its latest year, so that periods can be compared and added.
  const part = zip(item.partial.map(read), largest), i = part.year.findLastIndex((v) => v !== null);
  const better = i >= 0 && (main.year[i] === null || part.year[i]! > main.year[i]! / 0.6);
  return zip(better ? [part, main] : [main, part], first);
}

/** Every label of a line on its own, so that a year and its quarters can be taken from the same one. */
function singles(item: Item, read: (tag: string) => Series): Series[] {
  const list = [...new Set([...(item.exact ?? []), ...(item.max ?? []), ...(item.tags ?? []), ...(item.partial ?? [])])].map(read);
  if (item.sum) list.push(zip(item.sum.map((g) => zip(g.map(read), first)), total));
  if (item.any) list.push(zip(item.any.map((g) => zip(g.map(read), first)), partial));
  return list.filter((s) => s.year.some((v) => v !== null));
}

const NEVER_NEGATIVE = new Set(["revenue", "capex", "depreciation", "costOfRevenue", "rnd", "sga", "dividendsPaid", "stockComp"]);
/** Four quarters add up to their year. Where they don't, the year and the quarters came from different labels. */
function steady(name: string, main: Series, list: Series[]): Series {
  const out = zip([main], first), plus = NEVER_NEGATIVE.has(name);
  // Restated sales are right to differ from the quarters before them. Camden's yearly spending of 2 million isn't.
  const spend = name === "capex";
  out.year.forEach((y, i) => {
    const q = out.quarter[i];
    if (y === null || !y) return;
    // A quarter filed in thousands or millions too many.
    if (plus && y > 0) for (const row of [q, out.toDate[i], out.known[i]]) row.forEach((v, k) => {
      const by = v !== null && v > 200 * y ? [1e3, 1e6].find((f) => v / f > 0.02 * y && v / f < 1.5 * y) : undefined;
      if (by) row[k] = v! / by;
    });
    if (q.some((v) => v === null)) return;
    const sum = (l: Value[]) => l.reduce((a, b) => a! + b!, 0)!, size = Math.max(Math.abs(y), ...q.map((v) => Math.abs(v!)));
    if (Math.abs(sum(q) - y) <= 0.02 * size) return;
    const whole = list.filter((s) => s.year[i] !== null && s.quarter[i].every((v) => v !== null) && Math.abs(sum(s.quarter[i]) - s.year[i]!) <= 0.005 * Math.max(Math.abs(s.year[i]!), ...s.quarter[i].map((v) => Math.abs(v!))));
    const pick = whole.find((s) => alike(s.year[i], y)) ?? (spend ? whole.find((s) => s.quarter[i].filter((v, k) => alike(v, q[k])).length >= 3 && !alike(s.year[i], y, 0.25)) : undefined);
    if (pick) { out.year[i] = pick.year[i]; out.quarter[i] = [...pick.quarter[i]]; out.toDate[i] = [...pick.toDate[i]]; out.known[i] = [...pick.known[i]]; return; }
    // Cisco's quarters hold amortisation only, far below its year. Better blank than a fraction.
    if (name === "depreciation" && sum(q) < 0.75 * y) { q.fill(null); return; }
    // Alliant Energy's last quarter carries a small part of the year's spending. It is what the first nine months leave over.
    const nine = out.toDate[i][2];
    if (nine !== null && alike(nine, sum(q.slice(0, 3))) && alike(nine, out.known[i][2]) && (!plus || y >= nine && y - nine < 3 * Math.max(...q.slice(0, 3).map((v) => v!)))) q[3] = y - nine;
  });
  return out;
}

/** Long-term debt from its kinds, and the largest of them. Notes and loans can be the same money under two names. */
function byKind(r: (k: string) => Value): { sum: number; top: number; parts: number[] } | null {
  const kinds = ["bonds", "secured", r("longLoans") ? "longLoans" : "loans", "convertibles", "otherDebt", "longLine"], parts: number[] = [], short = r("shortDebt");
  // Convertible notes are never a bank loan, even when the amounts happen to be close (Tempus).
  const add = (v: Value, k = "") => { if (v !== null && v > 0 && !parts.some((p) => (k === "convertibles" ? p === v : near(v / p, 1, 0.03)))) parts.push(v); }, sum = () => parts.reduce((a, b) => a + b, 0);
  kinds.forEach((k) => add(r(k), k));
  // Some file the size of a credit line, not what they have drawn. Next to larger debts a small one is believable.
  const line = r("creditLine");
  if (line !== null && line !== short && (!parts.length || line < 0.4 * sum())) add(line);
  // Only zeros, or a sliver next to large short-term debt (Deere), says nothing about the rest.
  return parts.length && !(parts.length === 1 && short !== null && short > 2 * parts[0] && r("dueSoon") === null) ? { sum: sum(), top: Math.max(...parts), parts } : null;
}

/** Merger papers (8-K) can hold another company's yearly figures under this one's number. Leaves those reports out. */
export function ownReports(facts: Facts): Facts {
  const strange = new Set<string>();
  for (const tag of ["NetIncomeLoss", "Assets", "StockholdersEquity"]) for (const list of Object.values(facts[tag]?.units ?? {})) {
    const own = new Map(list.filter((f) => /^10-[KQ]/.test(f.form)).map((f) => [`${f.start}|${f.end}`, f.val]));
    for (const f of list) { const v = own.get(`${f.start}|${f.end}`); if (/^8-K/.test(f.form) && v && f.val && !(f.val / v > 0.7 && f.val / v < 1.43)) strange.add(f.accn); }
  }
  if (!strange.size) return facts;
  return Object.fromEntries(Object.entries(facts).map(([tag, { units }]) => [tag, { units: Object.fromEntries(Object.entries(units).map(([u, list]) => [u, list.filter((f) => !strange.has(f.accn))])) }]));
}

/** Some file all their debt as "notes and loans payable" (Corpay, Public Storage). Next to a total of about that size it is no short-term loan. */
function withoutWholeDebt(facts: Facts): Facts {
  const notes = facts.NotesAndLoansPayable?.units.USD;
  if (!notes) return facts;
  const whole = new Map<string, number>();
  for (const tag of ["LongTermDebt", "LongTermDebtNoncurrent", "LongTermDebtAndCapitalLeaseObligations"]) for (const f of facts[tag]?.units.USD ?? []) whole.set(f.end, Math.max(whole.get(f.end) ?? 0, f.val));
  return { ...facts, NotesAndLoansPayable: { units: { USD: notes.filter((f) => !(f.val > 0.5 * (whole.get(f.end) ?? Infinity))) } } };
}

/** A newly listed company's last full years are only in the papers of its offering. They count until its first yearly report. */
function withOffering(facts: Facts): Facts {
  const offered = /^(S-1|S-11|10-12B)(\/A)?$/, core = ["NetIncomeLoss", "ProfitLoss", "Assets"].flatMap((t) => facts[t]?.units.USD ?? []);
  if (core.some((f) => /^10-K/.test(f.form)) || !core.some((f) => offered.test(f.form))) return facts;
  const full = (f: Fact) => !f.start || near(day(f.end) - day(f.start), 364, 20);
  return Object.fromEntries(Object.entries(facts).map(([tag, { units }]) => [tag, { units: Object.fromEntries(Object.entries(units).map(([u, list]) => [u, list.map((f) => (offered.test(f.form) && full(f) ? { ...f, form: "10-K", fy: null } : f))])) }]));
}

function withOwnersProfit(facts: Facts): Facts {
  const less = new Map((facts.NetIncomeLossAttributableToNoncontrollingInterest?.units.USD ?? []).map((f) => [`${f.accn}|${f.start}|${f.end}`, f.val]));
  if (!less.size || !facts.ProfitLoss?.units.USD) return facts;
  const per = (tag: string, unit: string) => new Map((facts[tag]?.units[unit] ?? []).map((f) => [`${f.accn}|${f.start}|${f.end}`, f.val]));
  const eps = per("EarningsPerShareBasic", "USD/shares"), shares = per("WeightedAverageNumberOfSharesOutstandingBasic", "shares");
  const list = facts.ProfitLoss.units.USD.flatMap((f) => {
    const key = `${f.accn}|${f.start}|${f.end}`, n = less.get(key), each = eps.get(key), count = shares.get(key);
    // Mastercard's "ProfitLoss" is already the owners' part. Profit per share times the shares shows which one is.
    if (n === undefined || n === f.val) return [];
    // Without figures per share (Hagerty gives them by class only) the subtraction is all there is.
    if (each === undefined || !count ? n <= 0 : Math.abs(f.val - n - each * count) >= Math.abs(f.val - each * count)) return [];
    return [{ ...f, val: f.val - n }];
  });
  return { ...facts, [OWNERS_PROFIT]: { units: { USD: list } } };
}

/** What the newest yearly report says about the years before it, by label and month. */
function comparatives(facts: Facts, tags: string[]): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>(), yearly = (f: { start?: string; end: string; form: string }) => /^10-K/.test(f.form) && !!f.start && Math.abs(day(f.end) - day(f.start) - 365) < 20;
  const all = tags.flatMap((tag) => (facts[tag]?.units.USD ?? []).filter(yearly).map((f) => ({ tag, f }))), end = all.reduce((m, { f }) => (f.end > m ? f.end : m), "");
  const filed = all.reduce((m, { f }) => (f.end === end && f.filed > m ? f.filed : m), "");
  for (const { tag, f } of all) if (f.filed === filed) out.set(tag, (out.get(tag) ?? new Map()).set(f.end.slice(0, 7), f.val));
  return out;
}

/**
 * A company that sold a large part restates the years before, sometimes under another label (Array Digital's towers
 * after its phone business). The label that gives the latest year then also decides the two before it.
 */
const RESTATED = ["revenue", "costOfRevenue", "grossProfit", "rnd", "sga", "operatingIncome", "operatingCashFlow", "capex"];
function asLastTold(main: Series, item: Item, years: Year[], facts: Facts, read: (tag: string) => Series, positive: boolean): Series {
  const told = comparatives(facts, [...(item.exact ?? []), ...(item.max ?? []), ...(item.tags ?? [])]), last = main.year.findLastIndex((v) => v !== null);
  const month = (i: number) => iso(years[i].end).slice(0, 7), latest = main.year[last];
  if (last < 1 || last < years.length - 2 || !latest || !Number.isFinite(years[last].end)) return main;
  // Two very different profits for one year: the report is another company's, from before a merger (Infleqtion).
  const merged = (j: number) => {
    const profits = (facts.NetIncomeLoss?.units.USD ?? []).filter((f) => f.start && f.val && f.end.slice(0, 7) === month(j) && Math.abs(day(f.end) - day(f.start) - 365) < 20).map((f) => Math.abs(f.val));
    return profits.length > 1 && Math.max(...profits) > 20 * Math.min(...profits);
  };
  const same = [...told].filter(([, m]) => m.get(month(last)) === latest), out = zip([main], first);
  for (const j of [last - 1, last - 2]) {
    if (j < 0 || main.year[j] === null || years[j].stub || !Number.isFinite(years[j].end)) continue;
    const now = same.flatMap(([tag, m]) => { const v = m.get(month(j)); return v ? [{ tag, v }] : []; });
    if (!now.length || now.some(({ v }) => alike(v, main.year[j], 0.03)) || (positive && now[0].v < 0) || merged(j)) continue;
    // Its quarters only where they come to the restated year. The rest are still on the old basis.
    const s = read(now[0].tag), sum = total(s.quarter[j]), fits = sum !== null && alike(sum, now[0].v, 0.01), none = () => s.quarter[j].map(() => null);
    out.year[j] = now[0].v; out.quarter[j] = fits ? [...s.quarter[j]] : none(); out.toDate[j] = fits ? [...s.toDate[j]] : none(); out.known[j] = fits ? [...s.known[j]] : none();
  }
  return out;
}

/**
 * After a spin-off the same nine months exist twice: as first reported, and restated without the part that left.
 * The full year may be on either basis. Whichever leaves a fourth quarter like the other three belongs with it.
 */
function restatedYears(sales: Series, swings = false): Set<number> {
  const out = new Set<number>();
  sales.year.forEach((full, i) => {
    const n = sales.toDate[i].slice(0, 3).findLastIndex((v) => v !== null), then = sales.known[i][n], now = sales.toDate[i][n];
    if (full === null || n < 0 || !then || !now) return;
    if (near(then / now, 1, 0.005)) {
      // Comtech restated the year after its nine months: they come to more than the whole of it.
      if (!swings && full > 0 && full < now && sales.toDate[i].some((v, k) => v !== null && sales.known[i][k] !== null && !alike(v, sales.known[i][k]))) out.add(i);
      return;
    }
    const odd = (ytd: number) => { const rest = (full - ytd) / (3 - n) / (ytd / (n + 1)); return rest > 0 ? Math.abs(Math.log(rest)) : Infinity; };
    // Cash flow swings by season and can be negative, so there only a wide gap counts.
    const far = (ytd: number) => Math.abs((full - ytd) / (3 - n) - ytd / (n + 1));
    if (swings ? Math.abs(now - then) > 0.3 * Math.abs(full) && far(now) < 0.5 * far(then) : odd(now) < odd(then)) out.add(i);
  });
  return out;
}

const firstReported = (item: Item, facts: Facts, splits: Split[], years: Year[]) => resolve(item, (tag) => flowSeries(readTag(facts, tag, item, splits), years, false)).known;

/** Philip Morris counted tobacco taxes in its sales until 2022 and not since. Put every period on the newer basis. */
function withoutExcise(sales: Series, read: (tag: string) => Series): Series {
  const net = read("RevenueFromContractWithCustomerExcludingAssessedTax"), tax = read("ExciseAndSalesTaxes"), last = sales.year.findLastIndex((v) => v !== null);
  const fits = sales.year.some((v, i) => v !== null && net.year[i] !== null && tax.year[i] !== null && tax.year[i]! > 0.05 * v && Math.abs((v - tax.year[i]!) / net.year[i]! - 1) < 0.01);
  if (!fits || sales.year[last] !== net.year[last]) return sales;
  return zip([sales, net, tax], ([all, without, taxes]) => without ?? minus(all, taxes));
}

/** Molson Coors files the two the wrong way round: "excluding" taxes is the larger one. */
function swappedExcise(sales: Series, read: (tag: string) => Series): Series {
  const net = read("RevenueFromContractWithCustomerIncludingAssessedTax"), gross = read("RevenueFromContractWithCustomerExcludingAssessedTax"), tax = read("ExciseAndSalesTaxes");
  const fits = sales.year.some((v, i) => v !== null && v === gross.year[i] && net.year[i] !== null && tax.year[i] !== null && tax.year[i]! > 0.05 * v && Math.abs((v - tax.year[i]!) / net.year[i]! - 1) < 0.01);
  return fits ? zip([sales, gross, net, tax], ([all, before, after, taxes]) => (all === null || all !== before ? all : after ?? minus(all, taxes))) : sales;
}

// Some filers give share counts in thousands or millions while saying "ones". Profit divided by
// earnings per share shows which, and the company's other periods settle those without it.
const slip = (should: number, is: number, slack = 2) => SLIPS.find((f) => should / is / f > 1 / slack && should / is / f < slack) ?? 1;
/** `common`: the profit left for ordinary shares. After large payments to preferred ones only that fits the EPS. */
function fixUnits(shares: Series, eps: Series, profit: Series, common: Series) {
  const pairs: [Value[], Value[], Value[]][] = [[shares.year, eps.year, profit.year], ...shares.quarter.map((q, i): [Value[], Value[], Value[]] => [q, eps.quarter[i], profit.quarter[i]]), ...shares.toDate.map((q, i): [Value[], Value[], Value[]] => [q, eps.toDate[i], profit.toDate[i]])];
  // Some file a loss per share without its minus sign, and some file earnings in cents.
  const cents: [Value[], number][] = [];
  for (const [s, e, p] of pairs) s.forEach((v, i) => {
    const per = e[i], n = p[i];
    if (!v || !per || !n || v < 1000) return;
    if (n < 0 && per > 0 && near(-n / per / v, 1, 0.3)) e[i] = -per;
    if (near(Math.abs(n / per / v), 0.01, 0.0005)) cents.push([e, i]);
  });
  if (cents.length > 1) for (const [e, i] of cents) e[i] = e[i]! / 100;
  const sure: number[] = [], unsure: [Value[], number][] = [], when = new Map<Value[], number>(), certain: { at: number; n: number }[] = [];
  pairs.forEach(([s], k) => when.set(s, k === 0 ? -1 : (k - 1) % shares.quarter.length)); // the year each row belongs to
  const trust = (s: Value[], i: number) => { const y = when.get(s)!; sure.push(s[i]!); certain.push({ at: y < 0 ? i + 1 : y + (i + 1) / 4, n: s[i]! }); };
  for (const [s, e, p] of pairs) s.forEach((v, i) => {
    if (v === null || v <= 0) return;
    const per = e[i], n = p[i];
    if (per === null || n === null || Math.abs(per) < 0.05 || n / per <= 0) { unsure.push([s, i]); return; }
    const by = slip(n / per, v, 1.25);
    // Both a thousand times too big: 290 billion shares earning 280 each.
    if (by === 1e-6 && v > 2e10) { s[i] = v / 1000; e[i] = per / 1000; trust(s, i); return; }
    // The slip can also sit in the earnings per share: 2.92 filed as 2,920,000.
    if (by !== 1 && Math.abs(per) >= 1000 && v >= 1e5) { e[i] = per * by; trust(s, i); return; }
    s[i] = v * by;
    // Still nowhere near: it counts something else, such as a partnership's outside units.
    const off = (n: number) => Math.max(n / per / s[i]!, s[i]! / (n / per)), left = s === shares.year ? common.year[i] : null;
    if (Math.abs(per) >= 0.25 && off(n) > 8 && !(left !== null && left / per > 0 && off(left) < 1.5)) { s[i] = null; return; }
    if (Math.max(n / per / s[i]!, s[i]! / (n / per)) < 2) trust(s, i);
  });
  if (!sure.length) return;
  // Against the counts nearest in time: Geron has five times the shares it had ten years ago.
  for (const [s, i] of unsure) {
    const y = when.get(s)!, at = y < 0 ? i + 1 : y + (i + 1) / 4, close = [...certain].sort((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at)).slice(0, 3).map((c) => c.n).sort((a, b) => a - b);
    s[i] = s[i]! * slip(close[close.length >> 1], s[i]!);
  }
}

const minus = (a: Value, b: Value) => (a === null || b === null ? null : a - b);

// Lines that companies often leave out but which follow from the ones they report.
function derive(rows: Record<string, Value[]>, isBank: boolean, lender: boolean) {
  const each = (run: (i: number) => void) => rows.revenue.forEach((_, i) => run(i));
  rows.opex = []; rows.ebit = []; rows.ebitda = []; rows.freeCashFlow = []; rows.totalLiabilities = []; rows.totalDebt = []; rows.netCash = []; rows.cashAndInvestments = [];
  each((i) => {
    const r = (k: string) => rows[k][i];
    if (isBank && r("netInterestIncome") !== null && r("nonInterestIncome") !== null) {
      rows.revenue[i] = r("netInterestIncome")! + r("nonInterestIncome")!;
    }
    // Sales 20 times the years on both sides and 10 times all assets can only be a filing slip.
    const sales = r("revenue"), sides = [rows.revenue[i - 1], rows.revenue[i + 1]].filter((v) => v != null);
    if (sales !== null && sides.length === 2 && sales > 20 * Math.max(...sides) && sales > 10 * (r("totalAssets") ?? Infinity)) rows.revenue[i] = null;
    if (isBank) rows.costOfRevenue[i] = rows.grossProfit[i] = null;
    // Mercury General's only "cost of revenue" is a side business a four-hundredth the size of its premiums.
    if (r("grossProfit") === null && r("revenue") !== null && r("costOfRevenue") !== null && r("costOfRevenue")! > 0 && r("revenue")! > 1e9 && r("costOfRevenue")! < 0.005 * r("revenue")!) rows.costOfRevenue[i] = null;
    const reportedGross = r("grossProfit") !== null;
    if (r("grossProfit") === null) rows.grossProfit[i] = minus(r("revenue"), r("costOfRevenue"));
    // Gross profit above the sales is from before a part was sold.
    else if (r("revenue") !== null && r("revenue")! > 0 && r("grossProfit")! > 1.02 * r("revenue")! && (r("costOfRevenue") ?? 0) >= 0) rows.grossProfit[i] = rows.costOfRevenue[i] = null;
    else if (r("revenue") !== null) rows.costOfRevenue[i] = minus(r("revenue"), r("grossProfit"));
    // Some companies (UnitedHealth, for one) report the cost of only part of what they sell.
    // If most of the gap down to operating income is unexplained, a gross profit would mislead.
    const gap = minus(r("grossProfit"), r("operatingIncome"));
    if (gap !== null && !reportedGross && gap - (r("sga") ?? 0) - (r("rnd") ?? 0) - (r("depreciation") ?? 0) > 0.3 * (r("revenue") ?? 0)) {
      rows.grossProfit[i] = rows.costOfRevenue[i] = null;
    }
    rows.opex[i] = minus(r("grossProfit"), r("operatingIncome"));
    if (r("equity") === 0 && r("equityWithMinority")) rows.equity[i] = null;
    if (r("equity") === null) rows.equity[i] = minus(r("equityWithMinority"), r("minority") ?? 0);
    // Phillips 66 gives profit after tax and the tax, not the sum.
    if (r("pretaxIncome") === null && r("allProfit") !== null && r("incomeTax") !== null) rows.pretaxIncome[i] = r("allProfit")! + r("incomeTax")!;
    const net = r("netInterest"), earned = r("interestIncome");
    if (!lender && r("interestExpense") === null && net !== null && earned !== null && earned >= net) rows.interestExpense[i] = earned - net;
    // TransDigm and Freeport only give interest paid less interest earned.
    else if (!lender && r("interestExpense") === null && net !== null && net < 0) rows.interestExpense[i] = -net;
    // CSX files a small gain under the first label and its interest bill under the next. Below zero it is a bill at a property company, too.
    else if (r("interestExpense") === null && (r("netPaid") ?? 0) < 0) rows.interestExpense[i] = -r("netPaid")!;
    // The last choice, as at Lowe's and Ross it holds only the small change next to the real bill.
    const bill = r("interestOther");
    if (r("interestExpense") === null && bill !== null && bill > 0.002 * (r("totalDebt") ?? 0)) rows.interestExpense[i] = bill;
    // Nike, Eli Lilly and TJX state no operating income: profit before tax, with interest and other side income taken back out.
    const paid = r("interestExpense"), before = r("pretaxIncome");
    rows.ebit[i] = r("operatingIncome") ?? (lender || before === null ? null : paid !== null ? before + paid : net !== null ? before - net : minus(before, r("otherIncome")));
    rows.ebitda[i] = r("ebit") === null || r("depreciation") === null ? null : r("ebit")! + r("depreciation")!;
    rows.freeCashFlow[i] = r("operatingCashFlow") === null || r("capex") === null ? null : r("operatingCashFlow")! - r("capex")!;
    if (r("totalAssets") === null) rows.totalAssets[i] = r("liabilitiesAndEquity"); // the two sides always match
    rows.totalLiabilities[i] = r("reportedLiabilities") ?? minus(r("liabilitiesAndEquity") ?? r("totalAssets"), r("equityWithMinority"));
    // The part of long-term debt due soon, filed a second time as short-term borrowing (IBM, Salesforce).
    const soon = r("dueSoon"), lent = r("borrowed");
    if (soon && lent && soon > 0 && lent > 0 && alike(r("shortDebt"), soon + lent)) {
      const one = Math.max(soon, lent), all = r("allDebt"), long = r("longDebt");
      if (alike(soon, lent, 0.01) || (all !== null && long !== null && alike(long + one, all, 0.01) && !alike(long + soon + lent, all, 0.01))) rows.shortDebt[i] = one;
    }
    const owed = r("totalLiabilities"), short = r("shortDebt") ?? 0, most = r("mostDebt"), stated = r("longDebt");
    if (r("longDebt") === null) {
      const all = r("allDebt"), kinds = byKind(r), face = r("statedDebt"), fits = (v: number) => v > 0 && (owed === null || v + short <= owed);
      const whole = all === null && most === null ? null : Math.max(0, (all ?? 0) - short, (most ?? 0) - (r("dueSoon") ?? 0));
      // One kind of debt larger than the "total": the total covers something else.
      if (whole !== null && !(kinds && kinds.top > 1.05 * whole + short && fits(kinds.sum))) rows.longDebt[i] = whole;
      else rows.longDebt[i] = [(face ?? 0) > 1.3 * (kinds?.sum ?? 0) ? face : null, kinds?.sum, face, kinds?.top].find((v) => v != null && fits(v)) ?? null;
    // Public Storage files 0 for one kind of note, next to its real total.
    } else if (most !== null && most > 2 * (r("longDebt")! + short) && (owed === null || most <= owed)) rows.longDebt[i] = most - (r("dueSoon") ?? 0);
    else {
      // Equinix files its loans as long-term notes and its bonds, 25 times as much, on a line of their own.
      const kinds = byKind(r), stated = r("longDebt")!;
      if (kinds && kinds.top > 1.1 * (stated + short) && (most === null || kinds.top > 1.1 * most)) {
        const more = kinds.sum + (kinds.parts.some((p) => near(stated / p, 1, 0.03)) ? 0 : stated);
        if (owed === null || more + short <= owed) rows.longDebt[i] = more;
      }
    }
    // Jaguar Health's notes are all due within a year and filed twice, as notes and as current notes.
    if (r("longDebt") !== null && r("longDebt")! > 0 && r("longDebt") === r("shortDebt") && r("allDebt") === null && r("mostDebt") === null) rows.longDebt[i] = 0;
    // All of it is due within a year, and the total was taken for the long-term part (Western Digital, Tyler).
    if (stated === null && short > 0 && alike(r("longDebt"), short, 0.01)) rows.longDebt[i] = 0;
    // Short-term debt alone would badly understate the total, so leave it blank.
    rows.totalDebt[i] = r("longDebt") === null ? null : r("longDebt")! + (r("shortDebt") ?? 0);
    // Cenovus: one amount as the long-term part, the short-term part and the total.
    if (short > 0 && alike(r("longDebt"), short, 0.01) && alike(r("allDebt"), short, 0.01)) rows.totalDebt[i] = r("allDebt");
    if (r("ownDebt") !== null) rows.totalDebt[i] = r("ownDebt");
    // Debt is part of what a company owes, so a larger figure (often a face value or a credit limit) is wrong.
    if (rows.totalDebt[i] !== null && r("totalLiabilities") !== null && rows.totalDebt[i]! > r("totalLiabilities")! * 1.02) rows.totalDebt[i] = null;
    rows.cashAndInvestments[i] = r("cash") === null ? null : r("cash")! + (r("shortInvestments") ?? 0);
    rows.netCash[i] = minus(rows.cashAndInvestments[i], rows.totalDebt[i]);
  });
  // Where the company's own labels give the whole debt, a year with a fraction of it only had one part under a common label.
  const whole = (rows.ownDebt ?? []).filter((v) => v !== null), least = Math.min(...whole);
  if (whole.length) rows.totalDebt.forEach((v, i) => { if (rows.ownDebt[i] === null && v !== null && v < least / 2) { rows.totalDebt[i] = null; rows.netCash[i] = null; } });
  for (const k of ["netInterest", "netPaid", "interestOther", "borrowed", "otherIncome", "allProfit", "allDebt", "ownDebt", "dueSoon", "mostDebt", "bonds", "secured", "longLoans", "loans", "convertibles", "longLine", "creditLine", "otherDebt", "statedDebt", "reportedLiabilities", "liabilitiesAndEquity", "equityWithMinority", "minority"]) delete rows[k];
}

/**
 * Producers and utilities book hedging losses in their total sales, so the total can be below what customers paid.
 * Elsewhere a smaller "Revenues" is usually just a part, which is why the largest label normally wins.
 */
function officialTotal(sales: Series, read: (tag: string) => Series): Series {
  return zip([sales, zip([read("Revenues"), read("RegulatedAndUnregulatedOperatingRevenue")], first)], ([all, total]) => (all !== null && total !== null && total < all && total > 0.4 * all ? total : all));
}

/**
 * Republic Services files its sales before taking out what its own businesses bill each other. Costs plus operating
 * profit must give the sales, so where one label fits that exactly and the largest doesn't, it is the right one.
 */
function balancedSales(sales: Series, read: (tag: string) => Series): Series {
  // Boston Beer files its sales before beer tax too: cost of sales plus gross profit show which figure the accounts start from.
  const names = ["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "SalesRevenueNet"].map(read), cost = zip(["CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold"].map(read), first), gross = read("GrossProfit");
  sales = zip([sales, cost, gross, ...names], ([all, c, g, ...rest]) => (all === null || c === null || g === null || c <= 0 || g <= 0 || all === rest[0] /* Caterpillar: the total, with its lending */ || near(all / (c + g), 1, 0.01) ? all : rest.find((v) => v !== null && near(v / (c + g), 1, 0.001)) ?? all));
  const both = [["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenueFromContractWithCustomerIncludingAssessedTax", "SalesRevenueNet"].map(read), [read("CostsAndExpenses"), read("OperatingIncomeLoss")]].flat();
  return zip([sales, ...both], ([all, ...rest]) => {
    const [costs, profit] = rest.slice(-2);
    if (all === null || costs === null || profit === null || near(all / (costs + profit), 1, 0.01)) return all;
    return rest.slice(0, -2).find((v) => v !== null && v > 0 && near(v / (costs + profit), 1, 0.002)) ?? all;
  });
}

/**
 * EchoStar wrote off its network, and depreciation really did fall by more than half. It shows in last year's fourth quarter,
 * which is what the full year leaves over: this year's quarters are of its size. Next to quarters with one part only it would be far larger.
 */
function stillFits(fourth: Value, quarters: Value[]): boolean {
  const now = quarters.filter((v) => v !== null);
  return fourth !== null && fourth > 0 && now.length > 0 && now.reduce((a, b) => a + b, 0) / now.length >= 0.5 * fourth;
}

/**
 * The quarter's number. A short year, such as a new company's first, doesn't start with its first quarter, so there it counts back
 * from the usual end of the year: a September quarter is the third. After a takeover the year stops early, but March stays the first.
 */
export function quarterNumber(years: Pick<Year, "start" | "end">[], i: number, end: number, q: number): number {
  const full = (y: Pick<Year, "start" | "end">) => y.end - y.start > 340, y = years[i];
  if (full(y)) return q + 1;
  const usual = years.slice(0, i).findLast(full) ?? years.slice(i + 1).find(full) ?? y, left = (((usual.end - end + 20) % 365.25) + 365.25) % 365.25 - 20;
  return Math.min(4, Math.max(1, 4 - Math.round(left / 91.25)));
}

export function buildStatements(filed: Facts, splits: Split[], isBank = false, hedges = false, lender = false) {
  const facts = withoutWholeDebt(withOwnersProfit(withOffering(ownReports(filed))));
  const years = findYears(facts);
  if (!years.length) return null;
  const soldFrom: Value[] = [];
  const all: Record<string, Series> = {}, labels: Record<string, Series[]> = {};
  const asRestated = restatedYears(resolve(FLOWS.revenue, (tag) => flowSeries(readTag(facts, tag, FLOWS.revenue, splits), years, false)));
  for (const [name, item] of Object.entries(FLOWS)) {
    // Coinbase moved customer money out of its cash flow: the same choice of basis, but only for that line.
    const own = name === "operatingCashFlow" ? new Set([...asRestated, ...restatedYears(resolve(item, (tag) => flowSeries(readTag(facts, tag, item, splits), years, false)), true)]) : asRestated;
    const cache = new Map<string, Series>(), read = (tag: string) => cache.get(tag) ?? cache.set(tag, flowSeries(readTag(facts, tag, item, splits), years, !!item.average, own)).get(tag)!;
    all[name] = resolve(item, read);
    if (item.average || item.unit === "perShare" || item.unit === "shares") continue;
    labels[name] = singles(item, read);
    // TransDigm's billions went out as special dividends, next to a small regular line.
    if (name === "dividendsPaid") all[name] = zip([all[name], read("PaymentsOfDividends")], ([a, b]) => (a !== null && b !== null && a > 0 && b > 3 * a ? b : a));
    // AMD and General Electric write off what they bought on a line of its own: the two lines together beat a smaller total.
    if (name === "depreciation") {
      const [d, a] = item.any!.map((g, k) => zip(g.map(read), k ? largest : first)), own = item.exact!.map(read)[0];
      all[name] = zip([all[name], d, a, own], ([v, dep, off, stated]) => (stated !== null || v === null || off === null || off <= 0 ? v : off > v || alike(v, dep, 0.02) ? Math.max(v, dep ?? 0) + off : Math.max(v, (dep ?? 0) + off)));
    }
    all[name] = steady(name, all[name], labels[name]);
    if (name === "revenue") soldFrom.push(...all.revenue.year);
    if (RESTATED.includes(name)) all[name] = asLastTold(all[name], item, years, facts, read, NEVER_NEGATIVE.has(name));
  }
  // Costs still on the basis from before the sale say nothing about the sales that are left.
  all.revenue.year.forEach((v, j) => {
    if (v === null || v === soldFrom[j] || soldFrom[j] == null) return;
    for (const name of ["costOfRevenue", "grossProfit"]) {
      const told = comparatives(facts, FLOWS[name].tags!), month = iso(years[j].end).slice(0, 7);
      if (all[name].year[j] !== null && ![...told.values()].some((m) => alike(m.get(month) ?? null, all[name].year[j]))) { all[name].year[j] = null; all[name].quarter[j] = all[name].quarter[j].map(() => null); all[name].toDate[j] = all[name].toDate[j].map(() => null); }
    }
  });
  if (hedges) all.revenue = officialTotal(all.revenue, (tag) => flowSeries(readTag(facts, tag, FLOWS.revenue, splits), years, false, asRestated));
  // Annaly and other mortgage funds state no total: the interest they receive is their income. Only when nothing else is known.
  if (lender && all.revenue.year.at(years.at(-1)!.open ? -2 : -1) == null && all.revenue.quarter.at(-1)!.every((v) => v === null)) {
    all.revenue = zip([all.revenue, flowSeries(readTag(facts, "InterestIncomeOperating", FLOWS.revenue, splits), years, false, asRestated)], first);
  }
  all.revenue = withoutExcise(all.revenue, (tag) => flowSeries(readTag(facts, tag, FLOWS.revenue, splits), years, false, asRestated));
  all.revenue = swappedExcise(all.revenue, (tag) => flowSeries(readTag(facts, tag, FLOWS.revenue, splits), years, false, asRestated));
  all.revenue = balancedSales(all.revenue, (tag) => flowSeries(readTag(facts, tag, FLOWS.revenue, splits), years, false, asRestated));
  const common = zip(["NetIncomeLossAvailableToCommonStockholdersDiluted", "NetIncomeLossAvailableToCommonStockholdersBasic"].map((tag) => flowSeries(readTag(facts, tag, FLOWS.netIncome, splits), years, false)), first);
  for (const [shares, eps] of [["sharesBasic", "epsBasic"], ["sharesDiluted", "epsDiluted"]]) fixUnits(all[shares], all[eps], all.netIncome, common);
  // Quarters no report ever covered alone, not even their profit.
  const unseen = all.netIncome.quarter.map((q, i) => q[0] === null && all.netIncome.year[i] === null && years[i].quarters[0] !== null);
  for (const [name, item] of Object.entries(FLOWS)) {
    const s = all[name];
    // What the half year leaves over.
    if (!item.average && item.unit !== "perShare" && item.unit !== "shares") s.quarter.forEach((q, i) => {
      const half = s.toDate[i][1];
      if (unseen[i] && q[0] === null && half !== null && q[1] !== null && !(NEVER_NEGATIVE.has(name) && half < q[1])) q[0] = half - q[1];
    });
    // Fourth quarters are never reported alone: take them from the full year.
    s.quarter.forEach((q, i) => {
      const [a, b, c, d] = q, full = s.year[i];
      if (d !== null || full === null || a === null || b === null || c === null) return;
      q[3] = item.average ? full * 4 - a - b - c : full - a - b - c;
      // The sum only works for averages when the count was steady through the year.
      if ((item.average && (q[3] < full / 2 || q[3] > full * 2)) || (name === "revenue" && q[3] < 0 && full > 0)) q[3] = null;
    });
    // Nine months on the old basis against a restated year (Tiptree) leave a last quarter below zero.
    if (name === "revenue" || name === "costOfRevenue") s.quarter.forEach((q, i) => { if (q[3] !== null && q[3] < 0 && (s.year[i] ?? 0) > 0 && q.slice(0, 3).every((v) => v !== null && v > 0)) q[3] = null; });
  }
  // Yearly EPS minus three quarters goes wrong when the share count moved a lot (a new listing, a merger).
  // Where it can't be squared with the quarter's profit, divide that by the shares instead.
  for (const [shares, eps] of [["sharesBasic", "epsBasic"], ["sharesDiluted", "epsDiluted"]]) all[eps].quarter.forEach((q, i) => {
    const n = all.netIncome.quarter[i][3], s = all[shares].quarter[i][3] ?? all[shares].quarter[i][2];
    if (q[3] === null || n === null || !s) return;
    const should = n / s;
    if (Math.abs(q[3] - should) > 0.1 + 2 * Math.abs(should)) q[3] = should;
  });
  for (const [name, item] of Object.entries(BALANCES)) {
    all[name] = resolve(item, (tag) => balanceSeries(readTag(facts, tag, item, splits), years));
  }

  // Less than nothing spent or paid in a quarter only comes from subtracting reports drawn up in different ways.
  for (const name of ["capex", "dividendsPaid"]) for (const q of all[name]?.quarter ?? []) q.forEach((v, k) => { if (v !== null && v < 0) q[k] = null; });

  const closed = years.map((y, i) => ({ y, i })).filter(({ y }) => !y.open && !y.stub);
  const annual: Table = { labels: closed.map(({ y }) => `FY ${y.label}`), ends: closed.map(({ y }) => iso(y.end)), rows: {} };
  let cells: { label: string; end: number; i: number; q: number }[] = [];
  let number = 0;
  years.forEach((y, i) => [...y.quarters, y.open ? null : y.end].forEach((end, q) => {
    // A short year after a full one with the same name: call its quarters by their last month.
    const again = y.stub && y.label === years[i - 1]?.label;
    if (q === 0) number = 0;
    if (end !== null) number = Math.min(4, Math.max(number + 1, quarterNumber(years, i, end, q)));
    if (end !== null) cells.push({ label: again ? `${new Date(end * DAY).toLocaleString("en-US", { month: "short", timeZone: "UTC" })} ${y.label}` : `Q${number} ${y.label}`, end, i, q });
  }));
  // Fiscal years overlap when a company moves its year end.
  cells = cells.sort((a, b) => a.end - b.end || a.i - b.i).filter((c, i, all) => !all[i + 1] || all[i + 1].end - c.end > 20);
  const quarterly: Table = { labels: cells.map((c) => c.label), ends: cells.map((c) => iso(c.end)), rows: {} };
  for (const [name, s] of Object.entries(all)) {
    annual.rows[name] = closed.map(({ i }) => s.year[i]);
    quarterly.rows[name] = cells.map((c) => s.quarter[c.i][c.q]);
  }

  // Trailing 12 months: last year + this year so far - the same months last year. Adding four
  // quarters is the fallback (and the norm for EPS). Balances are simply the latest ones.
  const four = cells.slice(-4);
  const apart = four.length === 4 ? four[3].end - four[0].end : 0, joined = near(apart, 273, 20);
  // Four full quarters with a month between them, where the year-end moved (Aehr). Only when nothing better is there.
  const gap = !joined && apart > 252 && apart < 306;
  const ttm: Table = { labels: ["TTM"], ends: [iso(cells.at(-1)?.end ?? closed.at(-1)!.y.end)], rows: {} };
  const atYearEnd = !cells.length || cells.at(-1)!.end <= closed.at(-1)!.y.end;
  // Sales restated by over 5% since last year: the last 12 months can't be compared with the 12 before,
  // only this year so far with the same restated months.
  let rebased: number | undefined;
  if (!atYearEnd) {
    const { i, q: n } = cells.at(-1)!, s = all.revenue, first = i > 0 ? s.toDate[i - 1][n] : null, now = s.toDate[i][n];
    const firstFiled = i > 0 && years[i].open ? firstReported(FLOWS.revenue, facts, splits, years)[i - 1][n] : null;
    if (yearBefore(years, i, n) !== null) { const before = i > 0 ? s.known[i - 1][n] : null; if (before && now !== null) rebased = now / before - 1; }
    else if (first && now !== null && firstFiled && !near(firstFiled / first, 1, 0.05)) rebased = now / first - 1;
  }
  // The 12 months before those, worked out the same way. Needed where there are no quarters to add up.
  const before: Record<string, Value[]> = {};
  for (const name of Object.keys(all)) {
    const q = quarterly.rows[name].slice(-4);
    before[name] = [null];
    if (atYearEnd) ttm.rows[name] = [annual.rows[name].at(-1) ?? null];
    else if (name in BALANCES || FLOWS[name]?.average) ttm.rows[name] = [q.at(-1) ?? null];
    else {
      const { i, q: n } = cells.at(-1)!, s = all[name];
      const roll = (s: Series) => total([s.year[i - 1], s.toDate[i][n], s.known[i - 1][n] === null ? null : -s.known[i - 1][n]!]);
      // All three figures from one label where possible. A short year (AnaptysBio) is no full year to start from.
      const usable = i > 0 && years[i].open && !years[i - 1].stub;
      if (usable && i > 1 && !years[i - 2].stub && !asRestated.has(i - 1) && !asRestated.has(i - 2)) {
        before[name] = [total([s.year[i - 2], s.known[i - 1][n], s.known[i - 2][n] === null ? null : -s.known[i - 2][n]!])];
      }
      const viaYear = usable ? first((labels[name] ?? []).filter((o) => alike(o.year[i - 1], s.year[i - 1])).map(roll)) ?? roll(s) : null;
      const viaQuarters = joined ? total(q) : null;
      // Sales below zero means the label changed between the reports being combined.
      const sane = (v: Value) => (name === "revenue" && v !== null && v < 0 ? null : v);
      // Nvidia's year adds depreciation to amortization while its quarters give both in one figure, so the four quarters
      // themselves are safest. Not after a spin-off, where the older ones still count the part that left.
      if (name === "depreciation" && rebased === undefined && viaQuarters !== null && q.every((v) => v! >= 0) && (!usable || s.year[i - 1] === null || viaQuarters >= 0.6 * s.year[i - 1]! || stillFits(s.quarter[i - 1][3], s.quarter[i]))) {
        ttm.rows[name] = [viaQuarters]; continue;
      }
      // Depreciation hardly moves within a year. Far below last year's figure, the parts came from different labels.
      if (name === "depreciation" && usable && s.year[i - 1] !== null && (viaYear ?? viaQuarters ?? 0) < 0.6 * s.year[i - 1]!) {
        ttm.rows[name] = [viaQuarters !== null && viaQuarters >= 0.6 * s.year[i - 1]! ? viaQuarters : s.year[i - 1]]; continue;
      }
      // Visteon corrected its earlier quarters in the yearly report. When last year's quarters, as shown, add up to
      // that year, the latest four do too. Not after a spin-off, where the quarters before it still count the whole.
      const parts = i > 0 ? total(s.quarter[i - 1]) : null, full = i > 0 ? s.year[i - 1] : null;
      const fits = name !== "revenue" && rebased === undefined && viaQuarters !== null && parts !== null && full !== null && Math.abs(parts - full) <= 0.005 * Math.max(...s.quarter[i - 1].map((v) => Math.abs(v!)));
      ttm.rows[name] = [FLOWS[name].unit === "perShare" || fits ? viaQuarters ?? viaYear : sane(viaYear) ?? sane(viaQuarters)];
      if (gap) ttm.rows[name][0] ??= sane(total(q));
    }
  }
  // Quarters measured on very different share counts can add up to a profit per share in a year of losses.
  if (!atYearEnd) for (const [shares, eps] of [["sharesBasic", "epsBasic"], ["sharesDiluted", "epsDiluted"]]) {
    const n = ttm.rows.netIncome?.[0] ?? null, four = quarterly.rows[shares].slice(-4), all4 = total(four), s = all4 !== null && four.length === 4 ? all4 / 4 : ttm.rows[shares]?.[0] ?? null;
    if (n !== null && n < 0 && (ttm.rows[eps]?.[0] ?? 0) > 0) ttm.rows[eps] = [s ? n / s : null];
  }
  for (const rows of [annual.rows, quarterly.rows, ttm.rows, before]) derive(rows, isBank, lender || isBank);
  // Costs below zero happen where contracts are revalued (Cheniere). Elsewhere two reports didn't fit together.
  if (!hedges) for (const rows of [annual.rows, quarterly.rows]) rows.costOfRevenue?.forEach((v, i) => { if (v !== null && v < 0) for (const k of ["costOfRevenue", "grossProfit", "opex"]) if (rows[k]) rows[k][i] = null; });

  // Drop leading periods that hold almost nothing.
  for (const t of [annual, quarterly]) {
    while (t.labels.length > 1 && ["revenue", "netIncome", "operatingCashFlow"].every((k) => t.rows[k][0] === null)) {
      t.labels.shift(); t.ends.shift();
      for (const r of Object.values(t.rows)) r.shift();
    }
  }
  return { annual, quarterly, ttm, before, ...(rebased !== undefined && { rebased }) };
}

/** The date of the newest share count in the SEC's combined file. */
export const countedOn = (dei: Facts, facts: Facts): string => [dei.EntityCommonStockSharesOutstanding, facts.CommonStockSharesOutstanding, facts.LimitedPartnersCapitalAccountUnitsOutstanding, facts.WeightedAverageNumberOfSharesOutstandingBasic, facts.WeightedAverageNumberOfDilutedSharesOutstanding]
  .flatMap((t) => t?.units.shares ?? []).map((f) => f.end).sort().at(-1) ?? "";

// Shares outstanding today. The cover page of the latest report is newest and nearly always right;
// the statements only step in when it is missing, or to show that it was filed in thousands.
export function currentShares(dei: Facts, facts: Facts, splits: Split[], implied: Value = null): Value {
  const item: Item = { unit: "shares" };
  // Partnerships have units under names of their own.
  const either = (...tags: string[]) => tags.map((t) => readTag(facts, t, item, splits)).find((l) => l.length) ?? [];
  const [cover, ...others] = [readTag(dei, "EntityCommonStockSharesOutstanding", item, splits), either("CommonStockSharesOutstanding", "LimitedPartnersCapitalAccountUnitsOutstanding"),
    either("WeightedAverageNumberOfSharesOutstandingBasic", "WeightedAverageLimitedPartnershipUnitsOutstanding"), either("WeightedAverageNumberOfDilutedSharesOutstanding", "WeightedAverageLimitedPartnershipUnitsOutstandingDiluted")]
    .map((s) => s.filter((x) => x.val > 0).sort((a, b) => a.end - b.end || (a.start || 0) - (b.start || 0)).at(-1));
  const newest = Math.max(...[cover, ...others].map((s) => s?.end ?? 0)), recent = (s?: Span) => s !== undefined && newest - s.end < 200;
  const rest = others.filter(recent).map((s) => s!.val);
  // A parent and its subsidiary can share one report, and then the cover count may be the subsidiary's.
  const agreed = agreeOnShares(rest), backed = rest.length > 1 && agreed !== null && rest.filter((v) => Math.max(v / agreed, agreed / v) < 1.6).length > 1;
  // Weighted counts can run far above it for another reason, warrants that cost next to nothing, but then the balance sheet agrees with the cover.
  const balance = recent(others[0]) ? others[0]!.val : null, same = balance !== null && recent(cover) && Math.max(balance / cover!.val, cover!.val / balance) < 1.6;
  if (recent(cover) && !(backed && !same && cover!.val < agreed! / 2 && slip(agreed!, cover!.val, 1.25) === 1)) {
    const by = cover!.val < 1e6 ? rest.map((v) => slip(v, cover!.val, 1.25)).filter((f) => f > 1) : [];
    return by.length > 1 && by.every((f) => f === by[0]) ? cover!.val * by[0] : cover!.val;
  }
  return agreeOnShares([...rest.map((v) => v * (implied === null ? 1 : slip(implied, v))), implied]);
}
