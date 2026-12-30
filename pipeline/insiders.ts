// Shares that company insiders bought and sold on the open market, from their SEC reports (form 4) since 2006.
// The SEC bundles them once a quarter. The reports since the last bundle are read one by one.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import type { InsiderBuy, InsiderYears, Value } from "../shared/types.ts";
import { casing, parseForm4 } from "../worker/sec.ts";
import { PREDECESSORS } from "./predecessors.ts";
import type { Bar } from "./metrics.ts";
import type { Split } from "./statements.ts";
import { askSec } from "./update.ts";

const DIR = "data/raw/insiders", SITE = "https://www.sec.gov", PAGE = `${SITE}/data-research/sec-markets-data/insider-transactions-data-sets`;
/** One person's buying or selling in one company on one day. `far` marks owners of over 10% and funds, who don't work there. */
export type Deal = { cik: number; date: string; filed: string; owner: string; name: string; role: string; far: boolean; buy: boolean; shares: number; value: number | null; planned: boolean; accn: string; fix: boolean };

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const iso = (s: string) => { const [d, m, y] = (s ?? "").split("-"), at = MONTHS.indexOf(m?.toLowerCase()); return at < 0 || !y ? "" : `${y}-${String(at + 1).padStart(2, "0")}-${d.padStart(2, "0")}`; };
const yes = (s: string | undefined) => s === "1" || s?.toLowerCase() === "true";
export const rowsOf = (tsv: string) => { const [head, ...lines] = tsv.split("\n"), names = head.trim().split("\t"); return lines.filter(Boolean).map((l) => { const c = l.replace(/\r$/, "").split("\t"); return Object.fromEntries(names.map((n, i) => [n, c[i] ?? ""])); }); };

/** Someone who doesn't run the company: an owner of over 10%, or a fund that has a seat on the board. */
const isFirm = (name: string) => /\b(l\.? ?l\.? ?c|l\.? ?p|l\.? ?l\.? ?p|inc|corp|corporation|ltd|limited|plc|fund|funds|capital|partners|holdings?|management|advisors?|advisers?|investments?|group|bank|co|company|s\.?a|n\.?v|gmbh|ag)\b\.?/i.test(name);
export const outside = (ties: string, names: string[]) => !/officer/i.test(ties) && (!/director/i.test(ties) || names.some(isFirm));

/** The deals in one of the SEC's bundles. */
export function readBundle(submissions: string, owners: string, trades: string, wanted: Set<number>): Deal[] {
  const reports = new Map(rowsOf(submissions).filter((r) => wanted.has(Number(r.ISSUERCIK)) && /^[45]/.test(r.DOCUMENT_TYPE)).map((r) => [r.ACCESSION_NUMBER, r]));
  const people = new Map<string, Record<string, string>[]>();
  for (const o of rowsOf(owners)) if (reports.has(o.ACCESSION_NUMBER)) people.set(o.ACCESSION_NUMBER, [...(people.get(o.ACCESSION_NUMBER) ?? []), o]);
  const deals = new Map<string, Deal>();
  for (const t of rowsOf(trades)) {
    const r = reports.get(t.ACCESSION_NUMBER), who = people.get(t.ACCESSION_NUMBER), date = iso(t.TRANS_DATE), shares = Number(t.TRANS_SHARES), price = Number(t.TRANS_PRICEPERSHARE);
    if (!r || !who?.length || !date || !(shares > 0) || (t.TRANS_CODE !== "P" && t.TRANS_CODE !== "S")) continue;
    const key = [t.ACCESSION_NUMBER, date, t.TRANS_CODE].join(), old = deals.get(key), value = price > 0 ? shares * price : null;
    if (old) { old.shares += shares; old.value = old.value !== null && value !== null ? old.value + value : null; continue; }
    const first = who[0], ties = who.map((o) => o.RPTOWNER_RELATIONSHIP).join(), title = first.RPTOWNER_TITLE.trim(), more = who.length - 1;
    deals.set(key, {
      cik: Number(r.ISSUERCIK), date, filed: iso(r.FILING_DATE), owner: who.map((o) => Number(o.RPTOWNERCIK)).sort().join(), name: casing(first.RPTOWNERNAME) + (more ? ` and ${more} ${more === 1 ? "other" : "others"}` : ""),
      role: title && !/^see remarks?$/i.test(title) ? title.slice(0, 80) : /Officer/.test(first.RPTOWNER_RELATIONSHIP) ? "Officer" : /Director/.test(first.RPTOWNER_RELATIONSHIP) ? "Director" : /Ten/.test(first.RPTOWNER_RELATIONSHIP) ? "Owns over 10%" : "Other",
      far: outside(ties, who.map((o) => o.RPTOWNERNAME)), buy: t.TRANS_CODE === "P", shares, value, planned: yes(r.AFF10B5ONE), accn: t.ACCESSION_NUMBER, fix: r.DOCUMENT_TYPE.endsWith("/A"),
    });
  }
  return [...deals.values()];
}

/** The deals in one report as filed. */
export function readReport(text: string, cik: number, filed: string, accn: string): Deal[] {
  const { trades, owner, amended } = parseForm4(text, cik, filed, ""), far = outside([...text.matchAll(/<is(Officer|Director)>\s*(?:1|true)/gi)].map((m) => m[1]).join(), [...text.matchAll(/<rptOwnerName>([^<]*)/g)].map((m) => m[1])), days = new Map<string, Deal>();
  for (const t of trades) {
    if ((t.kind !== "Buy" && t.kind !== "Sell") || t.option) continue;
    const old = days.get(t.date + t.kind);
    if (old) { old.shares += t.shares; old.value = old.value !== null && t.value !== null ? old.value + t.value : null; continue; }
    days.set(t.date + t.kind, { cik, date: t.date, filed, owner, name: t.name, role: t.role, far, buy: t.kind === "Buy", shares: t.shares, value: t.value, planned: !!t.planned, accn, fix: amended });
  }
  return [...days.values()];
}

/** Corrections replace what they correct, the same number of shares bought and sold by one person in a day is a move and not a trade, and a trade that several related people each report counts once. Newest first. */
export function settle(all: Deal[]): Deal[] {
  // The quarterly bundles write a person as 1214156, the reports themselves as 0001214156. Read as two people, everyone would count twice.
  const deals = all.map((d) => ({ ...d, owner: d.owner.split(",").map(Number).sort().join() }));
  const fixed = new Map<string, string>(), key = (d: Deal) => [d.owner, d.date, d.buy].join(), out: Deal[] = [], seen = new Set<string>(), both = new Set(deals.map((d) => [key(d), d.shares].join()));
  for (const d of deals) if (d.fix && d.filed > (fixed.get(key(d)) ?? "")) fixed.set(key(d), d.filed);
  for (const d of [...deals].sort((a, b) => b.date.localeCompare(a.date) || Number(a.far) - Number(b.far) || b.filed.localeCompare(a.filed))) {
    const same = [d.date, d.buy, d.shares].join();
    if (d.filed < (fixed.get(key(d)) ?? "") || (d.shares >= 100 && seen.has(same)) || both.has([key({ ...d, buy: !d.buy }), d.shares].join())) continue;
    seen.add(same); out.push(d);
  }
  return out;
}

const gz = (f: string) => JSON.parse(gunzipSync(readFileSync(f)).toString());
const save = (f: string, v: unknown) => { writeFileSync(`${f}.part`, gzipSync(JSON.stringify(v))); renameSync(`${f}.part`, f); };
const unzip = (zip: string, name: string) => new Promise<string>((ok) => { const parts: Buffer[] = [], p = spawn("unzip", ["-p", zip, `${name}.tsv`]); p.stdout.on("data", (d) => parts.push(d)); p.on("close", () => ok(Buffer.concat(parts).toString("latin1"))); });
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

async function download() {
  if (!process.env.SEC_CONTACT) throw new Error("Set SEC_CONTACT in .env (see .env.example)");
  mkdirSync(DIR, { recursive: true });
  // Left over from a run that was cut off.
  for (const f of readdirSync(DIR)) if (/\.(zip|part)$/.test(f)) rmSync(`${DIR}/${f}`);
  const wanted = new Set((JSON.parse(readFileSync("data/raw/universe.json", "utf8")) as { cik: number }[]).flatMap((c) => [c.cik, ...(PREDECESSORS[c.cik] ?? [])]));
  const page = await (await askSec(PAGE)).text(), bundles = [...page.matchAll(/href="([^"]+\/(\d{4}q\d)_form345\.zip)"/g)].map((m) => ({ url: new URL(m[1], SITE).href, id: m[2] }));
  if (!bundles.length) throw new Error("The SEC's list of insider bundles couldn't be read");
  for (const { url, id } of bundles) {
    const out = `${DIR}/${id}.json.gz`, zip = `${DIR}/${id}.zip`;
    if (existsSync(out)) continue;
    const res = await askSec(url, 600_000);
    if (!res.ok) { console.log(`${id}: SEC answered ${res.status}`); continue; }
    writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
    const deals = readBundle(await unzip(zip, "SUBMISSION"), await unzip(zip, "REPORTINGOWNER"), await unzip(zip, "NONDERIV_TRANS"), wanted);
    if (!deals.length) throw new Error(`${id} has no trades`);
    save(out, deals); rmSync(zip);
    console.log(id, `${deals.length} trades`);
  }

  // Quarters without a bundle yet.
  const newest = bundles.map((b) => b.id).sort().at(-1)!, now = new Date();
  for (let [y, q] = newest.split("q").map(Number); ;) {
    [y, q] = q === 4 ? [y + 1, 1] : [y, q + 1];
    if (y > now.getUTCFullYear() || (y === now.getUTCFullYear() && q > Math.floor(now.getUTCMonth() / 3) + 1)) break;
    const file = `${DIR}/${y}q${q}.new.json.gz`, had: { read: string[]; deals: Deal[] } = existsSync(file) ? gz(file) : { read: [], deals: [] }, read = new Set(had.read);
    const answer = await askSec(`${SITE}/Archives/edgar/full-index/${y}/QTR${q}/form.idx`);
    // In the first days of a quarter there is no list yet.
    if (answer.status === 404 && now.getTime() - Date.UTC(y, q * 3 - 3, 1) < 10 * 864e5) { console.log(`${y}q${q}: no list yet`); continue; }
    if (!answer.ok) throw new Error(`The SEC's list of reports of ${y}q${q}: HTTP ${answer.status}`);
    const index = await answer.text();
    const todo = index.split("\n").flatMap((l) => { const m = l.match(/^4(?:\/A)?\s.*?\s(\d+)\s+(\d{4}-\d\d-\d\d)\s+(edgar\/data\/\d+\/([\d-]+)\.txt)/); return m && wanted.has(Number(m[1])) && !read.has(m[4]) ? [{ cik: Number(m[1]), filed: m[2], url: `${SITE}/Archives/${m[3]}`, accn: m[4] }] : []; });
    console.log(`${y}q${q}: ${todo.length} reports to read`);
    let next = 0, failed = 0, done = 0;
    // Also keeps what was read when the step is stopped halfway.
    const keep = () => save(file, had);
    process.on("exit", keep);
    const worker = async () => {
      while (next < todo.length) {
        const f = todo[next++];
        try {
          const res = await askSec(f.url, 30_000);
          if (!res.ok) throw new Error(String(res.status));
          had.deals.push(...readReport(await res.text(), f.cik, f.filed, f.accn)); had.read.push(f.accn);
        } catch (e) { if (++failed > 200) throw new Error(`Too many reports failed, last one with ${(e as Error).message}`); await wait(3000); }
        if (++done % 1000 === 0) { keep(); console.log(`${done} read, ${todo.length - done} to go`); }
      }
    };
    await Promise.all(Array.from({ length: 16 }, worker));
    keep(); process.off("exit", keep);
    for (const f of [`${DIR}/${y}q${q}.json.gz`]) if (existsSync(f)) rmSync(file);
    if (failed) console.log(`${failed} reports couldn't be read. Run this again to retry them.`);
  }
}

/** One small file per company, so the build can read just the one it is working on. */
function build() {
  const by = new Map<number, Deal[]>(), all = readdirSync(DIR);
  // Once a quarter's bundle is out it holds everything that was read one by one before.
  const files = all.filter((f) => /^\d{4}q\d(\.new)?\.json\.gz$/.test(f) && !(f.includes(".new") && all.includes(f.replace(".new", ""))));
  for (const f of files) { const v = gz(`${DIR}/${f}`); for (const d of (Array.isArray(v) ? v : v.deals) as Deal[]) { const l = by.get(d.cik); if (l) l.push(d); else by.set(d.cik, [d]); } }
  rmSync(`${DIR}/co`, { recursive: true, force: true }); mkdirSync(`${DIR}/co`);
  let n = 0;
  for (const [cik, deals] of by) { const list = settle(deals); n += list.length; writeFileSync(`${DIR}/co/${cik}.json.gz`, gzipSync(JSON.stringify(list))); }
  console.log(`${n} insider trades in ${by.size} companies`);
}
/** Leaves out trades without a price, which mostly move shares between a person's own accounts, and puts right prices that can't be: some type the total, or another currency, where the price of one share goes. `perReceipt` is how many ordinary shares one US-listed share stands for. */
export function valued(deals: Deal[], priceAt: (date: string) => number | null, perReceipt = 1): Deal[] {
  return deals.filter((d) => d.value !== null).map((d) => {
    const listed = priceAt(d.date), usual = listed && listed / perReceipt, price = d.value! / d.shares, near = (x: number | null) => !!x && price < x * 3 && price > x / 3;
    if (near(usual) || near(listed)) return d;
    return { ...d, value: usual ? d.shares * usual : d.value! < 1e9 ? d.value : null };
  });
}
/** What one share cost in a month, as people paid it then: before later splits. */
export function pricesThen(monthly: Bar[] | null, splits: Split[]): (date: string) => number | null {
  const by = new Map((monthly ?? []).map((b) => [b.date.slice(0, 7), b.close]));
  return (date) => { const close = by.get(date.slice(0, 7)); return close ? splits.reduce((x, s) => (s.date > date ? x * s.ratio : x), close) : null; };
}
const ago = (today: string, days: number) => new Date(Date.parse(today) - days * 864e5).toISOString().slice(0, 10);
/** Leaders and directors only. Funds and owners of over 10% trade for other reasons, and in sums that would drown the rest. */
export function insiderSummary(deals: Deal[], today: string): { values: Record<"insiderBuys" | "insiderBuyers" | "insiderSells", Value>; years?: InsiderYears; recent: InsiderBuy[] } {
  const near = deals.filter((d) => !d.far), half = near.filter((d) => d.date > ago(today, 182) && d.date <= today), sum = (l: Deal[]) => Math.round(l.reduce((s, d) => s + (d.value ?? 0), 0));
  const buys = half.filter((d) => d.buy), dated = near.filter((d) => d.date >= "2006" && d.date <= today), first = dated.length ? Number(dated.reduce((a, d) => (d.date < a ? d.date : a), today).slice(0, 4)) : 0;
  const years = first ? Array.from({ length: Number(today.slice(0, 4)) - first + 1 }, (_, i) => first + i) : [], of = (y: number, buy: boolean) => dated.filter((d) => d.buy === buy && d.date.startsWith(String(y)));
  return {
    values: { insiderBuys: sum(buys), insiderBuyers: new Set(buys.map((d) => d.owner)).size, insiderSells: sum(half.filter((d) => !d.buy)) },
    ...(years.length && { years: { first, bought: years.map((y) => sum(of(y, true))), sold: years.map((y) => sum(of(y, false))), buyers: years.map((y) => new Set(of(y, true).map((d) => d.owner)).size), sellers: years.map((y) => new Set(of(y, false).map((d) => d.owner)).size) } }),
    recent: deals.filter((d) => d.buy && d.date > ago(today, 92) && d.date <= today && (d.value ?? 0) >= 10_000).map((d) => ({
      date: d.date, name: d.name, who: parseInt(d.owner), role: d.role, ...(d.far && { far: true as const }), shares: Math.round(d.shares), value: Math.round(d.value!), accn: d.accn, cik: d.cik,
    })),
  };
}
/** One company's trades, also those reported under an older number. */
export function dealsOf(cik: number): Deal[] | undefined {
  const lists = [cik, ...(PREDECESSORS[cik] ?? [])].map((c) => `${DIR}/co/${c}.json.gz`).filter((f) => existsSync(f)).map((f) => gz(f) as Deal[]);
  return lists.length > 1 ? lists.flat().sort((a, b) => b.date.localeCompare(a.date)) : lists[0];
}

if (import.meta.main) { if (!process.argv.includes("--build")) await download(); build(); }
