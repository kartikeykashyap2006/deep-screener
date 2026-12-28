// Where a company's sales come from: by product, business and region, out of its yearly reports.
// `node --env-file=.env pipeline/segments.ts --fetch` reads the reports (resumable); the company build uses what it saved.
import { filerOf, folderOf } from "./listed.ts";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Company, PartsBy, Table } from "../shared/types.ts";
import { instanceName } from "./reports.ts";

const RAW = "data/raw", DIR = `${RAW}/segments`;
const gz = (file: string) => gunzipSync(readFileSync(file)).toString();

/** One filed figure: `where` pairs each breakdown with the part it is for. Without any, it is the company's total. */
export type PartFact = { tag: string; start: string; end: string; val: number; unit: string; where: [axis: string, member: string][] };
export type PartReport = { accn: string; filed: string; facts: PartFact[]; labels: Record<string, string> };

const SALES = ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "RevenueFromContractWithCustomerIncludingAssessedTax", "RevenuesNetOfInterestExpense", "SalesRevenueNet", "SalesRevenueGoodsNet", "Revenue", "RevenueFromContractsWithCustomers", "RevenueNotFromContractWithCustomer", "RevenueFromSaleOfGoods"];
const PROFIT = ["OperatingIncomeLoss", "SegmentReportingInformationOperatingIncomeLoss", "ProfitLossFromOperatingActivities", "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest", "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments"];
const AXES: Record<string, string> = {
  ProductOrServiceAxis: "product", ProductsAndServicesAxis: "product",
  StatementBusinessSegmentsAxis: "business", SegmentsAxis: "business",
  StatementGeographicalAxis: "region", GeographicalAreasAxis: "region",
  ConsolidationItemsAxis: "level", SegmentConsolidationItemsAxis: "level",
};
const days = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 864e5;

/** The yearly sales and profit figures of one report, with the parts they are for. */
export function readParts(xml: string): PartFact[] {
  const contexts = new Map<string, { start: string; end: string; where: [string, string][] } | null>();
  for (const [, id, body] of xml.matchAll(/<(?:xbrli:)?context\s[^>]*?id="([^"]+)"[^>]*>([\s\S]*?)<\/(?:xbrli:)?context>/g)) {
    const start = /<(?:xbrli:)?startDate>\s*(\d{4}-\d\d-\d\d)/.exec(body)?.[1], end = /<(?:xbrli:)?endDate>\s*(\d{4}-\d\d-\d\d)/.exec(body)?.[1];
    if (!start || !end || days(start, end) < 340 || days(start, end) > 385) continue;
    const dims = [...body.matchAll(/<xbrldi:(explicit|typed)Member[^>]*dimension="(?:[\w-]+:)?([\w-]+)"[^>]*>\s*([^<\s]*)/g)];
    // Anything split in some other way as well (a subsidiary, an accounting change) is not the figure wanted here.
    const where = dims.map(([, kind, axis, member]): [string, string] | null => (kind === "explicit" && AXES[axis] ? [AXES[axis], member] : null));
    contexts.set(id, where.includes(null) || where.length > 3 ? null : { start, end, where: where as [string, string][] });
  }
  const units = new Map([...xml.matchAll(/<(?:xbrli:)?unit\s[^>]*?id="([^"]+)"[^>]*>\s*<(?:xbrli:)?measure>\s*(?:\w+:)?(\w+)\s*</g)].map((m) => [m[1], m[2]]));
  const out = new Map<string, PartFact>();
  for (const [, tag, attrs, val] of xml.matchAll(new RegExp(`<(?:us-gaap|ifrs-full):(${[...SALES, ...PROFIT].join("|")})\\s([^>]*?)>\\s*(-?[\\d.]+(?:[eE][+-]?\\d+)?)\\s*</`, "g"))) {
    const c = contexts.get(/contextRef="([^"]+)"/.exec(attrs)?.[1] ?? ""), unit = units.get(/unitRef="([^"]+)"/.exec(attrs)?.[1] ?? "");
    if (c && unit) out.set(`${tag}|${c.start}|${c.end}|${unit}|${c.where}`, { tag, ...c, val: Number(val), unit });
  }
  return [...out.values()];
}

/** The company's own names for the parts, from the label file that comes with the report. */
export function readLabels(xml: string, wanted: Set<string>): Record<string, string> {
  const ids = new Map([...wanted].map((m) => [m.replace(":", "_"), m])), at = new Map<string, string>(), arcs: [string, string][] = [], texts = new Map<string, { role: string; text: string }[]>();
  const get = (attrs: string, name: string) => new RegExp(`xlink:${name}="([^"]*)"`).exec(attrs)?.[1] ?? "";
  for (const [, attrs] of xml.matchAll(/<(?:link:)?loc\s([^>]*?)\/?>/g)) { const m = ids.get(get(attrs, "href").split("#").at(-1)!); if (m) at.set(get(attrs, "label"), m); }
  if (!at.size) return {};
  for (const [, attrs] of xml.matchAll(/<(?:link:)?labelArc\s([^>]*?)\/?>/g)) if (at.has(get(attrs, "from"))) arcs.push([get(attrs, "from"), get(attrs, "to")]);
  for (const [, attrs, text] of xml.matchAll(/<(?:link:)?label\s([^>]*)>([^<]*)<\/(?:link:)?label>/g)) {
    const key = get(attrs, "label"), role = get(attrs, "role").split("/").at(-1)!;
    texts.set(key, [...(texts.get(key) ?? []), { role, text: text.trim() }]);
  }
  const out: Record<string, string> = {};
  for (const [from, to] of arcs) {
    const list = texts.get(to) ?? [], best = list.find((l) => l.role === "terseLabel") ?? list.find((l) => l.role === "label");
    const member = at.get(from)!;
    if (best?.text && (!out[member] || best.role === "terseLabel")) out[member] = best.text;
  }
  return out;
}

// ---- Putting the parts together
type Row = Map<string, number>;

/** The parts that add up to the total. Reports also list subtotals ("Products" beside iPhone, Mac and iPad), so the
 *  fewest lines are dropped that make the rest fit. Null when nothing fits. */
export function pickParts(row: Row, total: number): string[] | null {
  const items = [...row].filter(([, v]) => v !== 0 && !(row.size > 2 && v === total)), sum = items.reduce((a, [, v]) => a + v, 0), ok = (v: number) => Math.abs(v - total) <= 0.0015 * total;
  if (items.length < 2 || items.length > 40) return null;
  const without = (drop: number[]) => items.filter((_, i) => !drop.includes(i)).map(([m]) => m);
  if (ok(sum)) return without([]);
  let found: string[] | null = null;
  const look = (from: number, left: number, over: number, drop: number[]) => {
    if (found) return;
    if (!left) { if (ok(total + over) && items.length - drop.length > 1) found = without(drop); return; }
    for (let i = from; i < items.length && !found; i++) look(i + 1, left - 1, over - items[i][1], [...drop, i]);
  };
  for (let n = 1; n <= (items.length > 24 ? 3 : 5) && !found; n++) look(0, n, sum - total, []);
  return found;
}

const COUNTRY = new Intl.DisplayNames(["en"], { type: "region" });
const PLAIN: Record<string, string> = { NonUs: "Outside the US", Product: "Products", Service: "Services", US: "United States", ProductAndServiceOther: "Other", OtherCountries: "Other countries", ForeignCountries: "Other countries", AllOtherSegments: "Other businesses", EMEA: "Europe, Middle East and Africa", Europe: "Europe", AsiaPacific: "Asia Pacific", Americas: "Americas", NorthAmerica: "North America", LatinAmerica: "Latin America" };
/** A part's name as a person would write it. */
export function partName(member: string, label = ""): string {
  const [space, id] = member.split(":").length > 1 ? member.split(":") : ["", member], bare = id.replace(/Member$/, "");
  if (space === "country" && /^[A-Z]{2}$/.test(bare)) return COUNTRY.of(bare) ?? bare;
  if (PLAIN[bare]) return PLAIN[bare];
  let name = label.replace(/&amp;/g, "&").replace(/&#x([\da-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&apos;/g, "\u2019").replace(/&\w+;|\u00ad/g, " ").replace(/\s*\[(?:Member|Domain)\]\s*$/i, "").replace(/\s+/g, " ").trim();
  if (!name || name.length > 90) name = bare.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2").replace(/ (And|Of|The|In|For|To) /g, (m) => m.toLowerCase());
  name = name.replace(/^(?:[a-z-]{2,10}_)?(?:Z\d{4} )?(?=[A-Z])/, "").replace(/\s+Member$/i, "").replace(/\s*\[[A-Z\w ]+ business\]$/, "").replace(/^Corporate(?: Segment)? and Other$/i, "Corporate and other").replace(/\s*\((?:Reportable |Operating )?Segment\)$/i, "").replace(/\s+(?:Reportable |Operating |Business )?Segments?$/i, "").replace(/^(?:Total|Segment)\s+/i, "");
  if (name.length > 5 && name === name.toUpperCase() && /[A-Z]{5}/.test(name)) name = name.toLowerCase().replace(/(^|[\s/&(-])\w/g, (m) => m.toUpperCase());
  // "other revenues" gets its capital; names like magicJack and epay keep their own way.
  return (/^[a-z]+ /.test(name) ? name[0].toUpperCase() + name.slice(1) : name).replace(/^Segment$/i, "Other") || bare;
}

const OTHER = /^(?:all )?other\b|^corporate\b|^outside|eliminat|^rest of the world/i;
const REST = { product: 0.12, business: 0.3, region: 0.75 }; // how much of the total may be left over, and shown as such
const sumOf = (row: Row, names: string[]) => names.reduce((a, m) => a + (row.get(m) ?? 0), 0);

/** Products listed for some businesses only (Google's advertising lines, but not its cloud): those lines, beside the other businesses as a whole. */
function withinBusinesses(facts: PartFact[]): Map<string, Row>[] {
  return SALES.flatMap((tag) => {
    const whole = new Map<string, Row>(), lines = new Map<string, Row>();
    for (const f of facts) {
      const at = (axis: string) => f.where.filter(([a]) => a === axis).map(([, m]) => m), [business] = at("business"), [product] = at("product");
      if (f.tag !== tag || !business || at("region").length || (at("level").length && !/OperatingSegments?|ReportableSegment/i.test(at("level")[0]))) continue;
      const into = product ? lines : whole, key = product ? `${f.end}|${business}` : f.end;
      (into.get(key) ?? into.set(key, new Map()).get(key)!).set(product ?? business, f.val);
    }
    if (!lines.size) return [];
    const rows = new Map<string, Row>();
    for (const [end, businesses] of whole) {
      const row: Row = new Map();
      for (const [business, all] of businesses) {
        const mine = lines.get(`${end}|${business}`), names = mine && pickParts(mine, all);
        if (names) for (const m of names) row.set(m, (row.get(m) ?? 0) + mine.get(m)!); else row.set(business, all);
      }
      rows.set(end, row);
    }
    return rows.size ? [rows] : [];
  });
}

/** Sales by product, business and region over the years, from every report read. `total` gives the company's sales for a year. */
export function buildParts(reports: PartReport[], unit: string, total: (end: string) => number | null): PartsBy {
  const out: PartsBy = {}, newestFirst = [...reports].sort((a, b) => b.filed.localeCompare(a.filed));
  for (const kind of ["product", "business", "region"] as const) {
    // name -> end -> value. The newest report to give a year wins, so all its parts come from one report.
    const sales = new Map<string, Map<string, number>>(), profit = new Map<string, Map<string, number>>(), rest = new Map<string, number>(), taken = new Set<string>();
    // The same line keeps its newest name, found again by its tag or by its words.
    const called = new Map<string, string>(), nameOf = (m: string, label?: string) => {
      const name = partName(m, label), id = m.replace(/^.*:/, ""), words = name.toLowerCase().replace(/&/g, "and").replace(/[^a-z\d]/g, "").replace(/s$/, ""), known = called.get(id) ?? called.get(words) ?? name;
      if (!called.has(id)) called.set(id, known);
      if (!called.has(words)) called.set(words, known);
      return known;
    };
    let shape: string[] | null = null;
    for (const r of newestFirst) {
      const mine = (tags: string[]) => {
        const groups = new Map<string, Map<string, Row>>();
        for (const f of r.facts) {
          if (f.unit !== unit || !tags.includes(f.tag)) continue;
          const own = f.where.filter(([a]) => a === kind), level = f.where.filter(([a]) => a === "level");
          // Google lists its products inside each business: those are added up. Subtotals of the other split are left out below.
          const other = f.where.filter(([a]) => a !== kind && a !== "level");
          if (own.length !== 1 || other.length > (tags === SALES ? 1 : 0) || level.length > 1 || (level.length && !/OperatingSegments?|ReportableSegment/i.test(level[0][1]))) continue;
          const key = `${f.tag}|${level.length}|${other[0]?.[0] ?? ""}`, g = groups.get(key) ?? groups.set(key, new Map()).get(key)!, row = g.get(f.end) ?? g.set(f.end, new Map()).get(f.end)!;
          row.set(own[0][1], (row.get(own[0][1]) ?? 0) + f.val);
        }
        return groups;
      };
      let best: { score: number; by: Map<string, string[]>; rows: Map<string, Row> } | null = null;
      for (const rows of [...mine(SALES).values(), ...(kind === "product" ? withinBusinesses(r.facts.filter((f) => f.unit === unit)) : [])]) {
        const by = new Map<string, string[]>(), ends = [...rows.keys()].sort().reverse(), top = ends[0], all = total(top);
        if (!all || all <= 0) continue;
        const row = rows.get(top)!, exact = pickParts(row, all), names = exact ?? [...row.keys()].filter((m) => row.get(m) !== all), sum = sumOf(row, names);
        const alone = kind === "region" && names.length === 1 && /(^|:)US$|UnitedStates|Domestic/i.test(names[0].replace(/Member$/, ""));
        if (!exact && (names.length < 2 && !alone || names.length > 30 || sum < (1 - REST[kind]) * all || sum > (kind === "business" ? 1.3 : 1.0015) * all)) continue;
        by.set(top, names);
        for (const end of ends.slice(1)) {
          const t = total(end), was = rows.get(end)!; if (!t || t <= 0) continue;
          const same = names.filter((m) => was.has(m)), s = sumOf(was, same);
          const fits = Math.abs(s / t - sum / all) < (exact ? 0.03 : 0.1) ? same : pickParts(was, t);
          if (fits && fits.length) by.set(end, fits);
        }
        const kept: number = shape ? names.filter((m) => shape!.includes(m)).length / Math.max(1, names.length) : 0;
        const score: number = (exact ? 100 : 40) + Math.min(names.length, 12) + 6 * by.size + 40 * kept;
        if (!best || score > best.score) best = { score, by, rows };
      }
      if (!best) continue;
      const gains = kind === "business" ? [...mine(PROFIT).values()].sort((a, b) => Math.max(...[...b.values()].map((x) => x.size)) - Math.max(...[...a.values()].map((x) => x.size)))[0] : undefined;
      shape ??= best.by.values().next().value ?? null;
      for (const [end, names] of best.by) {
        if (taken.has(end)) continue;
        taken.add(end);
        const row = best.rows.get(end)!, left = total(end)! - sumOf(row, names);
        rest.set(end, Math.abs(left) > 0.002 * total(end)! ? left : 0);
        for (const m of names) {
          const name = nameOf(m, r.labels[m]), at = sales.get(name) ?? sales.set(name, new Map()).get(name)!;
          at.set(end, (at.get(end) ?? 0) + row.get(m)!);
          const gain = gains?.get(end)?.get(m);
          if (gain !== undefined) { const g = profit.get(name) ?? profit.set(name, new Map()).get(name)!; g.set(end, (g.get(end) ?? 0) + gain); }
        }
      }
    }
    if (!taken.size) continue;
    const ends = [...taken].sort(), last = ends.at(-1)!, list = (m?: Map<string, number>) => ends.map((e) => m?.get(e) ?? null);
    // Lines the company no longer reports are left out.
    const rows = [...sales].filter(([, v]) => v.has(last)).map(([name, v]) => ({ name, values: list(v), ...(profit.has(name) && { profit: list(profit.get(name)) }) }))
      .sort((a, b) => Number(OTHER.test(a.name)) - Number(OTHER.test(b.name)) || (sales.get(b.name)!.get(last) ?? -Infinity) - (sales.get(a.name)!.get(last) ?? -Infinity));
    out[kind] = { ends, rows, ...([...rest.values()].some((v) => v) && { rest: ends.map((e) => rest.get(e) || null) }) };
  }
  return out;
}

// ---- Download
async function fetchParts() {
  const contact = process.env.SEC_CONTACT, back = Number(process.env.REPORTS_BACK || 1);
  if (!contact) throw new Error("Set SEC_CONTACT in .env (see .env.example)");
  mkdirSync(DIR, { recursive: true });
  let next = 0;
  const get = async (url: string): Promise<string | null> => {
    for (let attempt = 1; ; attempt++) {
      const at = Math.max(Date.now(), next);
      next = at + Number(process.env.SEC_GAP || 145); // seven a second; the SEC allows ten
      await new Promise((r) => setTimeout(r, at - Date.now()));
      try {
        const res = await fetch(url, { headers: { "User-Agent": `Deep Screener ${contact}` }, signal: AbortSignal.timeout(120000) });
        if (res.status === 404) return null;
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.text();
      } catch (e) {
        if (attempt === 4) throw new Error(`${url}: ${(e as Error).message}`);
        await new Promise((r) => setTimeout(r, attempt * 8000));
      }
    }
  };
  type Job = { cik: number; filer: number; symbol: string; accn: string; doc: string; filed: string };
  // A yearly report covers two or three years, so every third one gives the whole history.
  const rounds: Job[][] = Array.from({ length: back }, () => []);
  for (const c of JSON.parse(readFileSync(`${RAW}/universe.json`, "utf8")) as { cik: number; symbol: string }[]) {
    const file = `${RAW}/submissions/${c.cik}.json.gz`;
    if (!existsSync(file)) continue;
    const r = JSON.parse(gz(file)).filings.recent, yearly = r.form.flatMap((f: string, i: number) => (/^(10-K|20-F|40-F)$/.test(f) && r.filingDate[i] > "2010" ? [i] : []));
    // Without a breakdown in the latest report, older ones are not worth the wait.
    const latest = `${DIR}/${c.cik}-${r.accessionNumber[yearly[0]]}.json.gz`, reach = existsSync(latest) && !(JSON.parse(gz(latest)) as PartReport).facts.some((f) => f.where.length) ? 1 : back;
    for (let n = 0; n < reach; n++) { const i = yearly[n * 3]; if (i !== undefined) rounds[n].push({ cik: c.cik, filer: filerOf(r, i, c.cik), symbol: c.symbol, accn: r.accessionNumber[i], doc: r.primaryDocument[i], filed: r.filingDate[i] }); }
  }
  const queue = rounds.flat().filter((j) => !existsSync(`${DIR}/${j.cik}-${j.accn}.json.gz`)), failed: string[] = [];
  let done = 0, empty = 0;
  console.log(`${queue.length} yearly reports to read`);
  const work = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const { cik, symbol, accn, doc, filed } = job, folder = folderOf(job.filer, accn);
      try {
        let name: string | null = filed > "2019-06" && /\.html?$/.test(doc) ? doc.replace(/\.html?$/, "_htm.xml") : null, xml = name ? await get(`${folder}/${name}`) : null;
        if (!xml) {
          name = instanceName(JSON.parse((await get(`${folder}/index.json`)) ?? "{}").directory?.item?.map((x: { name: string }) => x.name) ?? []);
          xml = name ? await get(`${folder}/${name}`) : null;
        }
        const facts = xml ? readParts(xml) : [], wanted = new Set(facts.flatMap((f) => f.where.map(([, m]) => m)));
        const stem = (name ?? "").replace(/(_htm)?\.xml$/, "");
        // Some put the names inside the schema file instead of a file of their own.
        let labels = wanted.size ? readLabels((await get(`${folder}/${stem}_lab.xml`)) ?? "", wanted) : {};
        if (wanted.size && !Object.keys(labels).length) labels = readLabels((await get(`${folder}/${stem}.xsd`)) ?? "", wanted);
        if (!wanted.size) empty++;
        const file = `${DIR}/${cik}-${accn}.json.gz`;
        writeFileSync(`${file}.tmp`, gzipSync(JSON.stringify({ accn, filed, facts: wanted.size ? facts : [], labels } satisfies PartReport)));
        renameSync(`${file}.tmp`, file);
      } catch (e) { failed.push(`${symbol}: ${(e as Error).message}`); }
      if (++done % 250 === 0) console.log(`${done} read (${empty} without parts), ${queue.length} to go`);
    }
  };
  await Promise.all(Array.from({ length: 6 }, work));
  console.log(`Done: ${done} read, ${empty} without parts${failed.length ? `\nProblems (${failed.length}):\n${failed.join("\n")}` : ""}`);
}

if (process.argv[1]?.endsWith("pipeline/segments.ts") && process.argv.includes("--fetch")) await fetchParts();

let files: Map<string, string[]> | undefined;
/** The saved reports of one company, as its breakdown. */
export function partsOf(cik: number, annual: Table, currency: string): PartsBy | undefined {
  if (!files) {
    files = new Map();
    if (existsSync(DIR)) for (const f of readdirSync(DIR)) if (f.endsWith(".json.gz")) { const id = f.split("-")[0]; files.set(id, [...(files.get(id) ?? []), `${DIR}/${f}`]); }
  }
  const reports = (files.get(String(cik)) ?? []).map((f) => JSON.parse(gz(f)) as PartReport);
  const found = buildParts(reports, currency, (end) => { const i = annual.ends.findIndex((e) => Math.abs(days(e, end)) < 9); return i < 0 ? null : annual.rows.revenue?.[i] ?? null; });
  for (const p of Object.values(found)) {
    // Two labels can come down to the same name.
    const by = new Map<string, (typeof p.rows)[number]>();
    for (const row of p.rows) {
      const same = by.get(row.name);
      if (!same) by.set(row.name, row); else same.values = same.values.map((v, i) => (v === null ? row.values[i] : v + (row.values[i] ?? 0)));
    }
    p.rows = [...by.values()];
  }
  // Two old years say little about today.
  for (const k of Object.keys(found) as (keyof PartsBy)[]) if (days(found[k]!.ends.at(-1)!, annual.ends.at(-1)!) > 400) delete found[k];
  return Object.keys(found).length ? found : undefined;
}

/** Share of sales from the United States, and from the biggest product or business. */
export function partShares(parts: Company["parts"]): { usShare: number | null; topShare: number | null } {
  const share = (kind: keyof PartsBy, pick: (rows: { name: string; now: number }[]) => number | undefined) => {
    const p = parts?.[kind]; if (!p) return null;
    const rows = p.rows.map((r) => ({ name: r.name, now: r.values.at(-1) ?? 0 })), all = rows.reduce((a, r) => a + r.now, 0) + (p.rest?.at(-1) ?? 0), one = pick(rows);
    return one === undefined || all <= 0 ? null : Math.max(0, Math.min(1, one / all));
  };
  const top = (rows: { now: number }[]) => (rows.length > 1 ? Math.max(...rows.map((r) => r.now)) : undefined);
  return { usShare: share("region", (rows) => rows.find((r) => /^(?:the )?(?:United States|U\.?S\.?A?\.?|Domestic)$/i.test(r.name))?.now), topShare: share("product", top) ?? share("business", top) };
}
