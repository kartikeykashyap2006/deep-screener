import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";
import { accept, check, markdown, type Limits } from "../pipeline/check.ts";
import { METRICS, SERIES } from "../shared/metrics.ts";

const ROOT = mkdtempSync(`${tmpdir()}/check-`), NOW = new Date("2026-12-28T05:00:00Z");
after(() => rmSync(ROOT, { recursive: true, force: true }));
const SMALL: Partial<Limits> = { companies: 150, etfs: 40, etfsWithHoldings: 30, stocksInEtfs: 10, investors: 2, insiderDeals: 1 };
// Market cap, revenue and profit in billions.
const KNOWN: Record<string, [number, number, number]> = {
  AAPL: [5000, 480, 130], MSFT: [3500, 350, 140], NVDA: [3400, 360, 226], GOOGL: [3600, 470, 235], AMZN: [2900, 800, 135], JPM: [830, 200, 66], "BRK-B": [1250, 395, 77],
  WMT: [990, 745, 21], XOM: [650, 397, 41], JNJ: [620, 99, 16], KO: [405, 51, 15], PG: [409, 88, 16], HD: [332, 171, 14], TSM: [1800, 115, 51],
};

type Site = { screener: any; index: any[]; etfs: any[]; files: Record<string, any> };
let made = 0;
/** Writes a small healthy site, after `change` has done its damage, and returns its folder. */
function site(change: (s: Site) => void = () => {}, after: (dir: string) => void = () => {}): string {
  const dir = `${ROOT}/${++made}`, symbols = [...Object.keys(KNOWN), ...Array.from({ length: 186 }, (_, i) => `C${i}`)];
  const column = (f: (s: string, i: number) => unknown) => symbols.map(f), files: Site["files"] = {};
  const values: Record<string, unknown[]> = Object.fromEntries(METRICS.map((m) => [m.id, column(() => 1)]));
  values.price = column((_, i) => 100 + i);
  [values.marketCap, values.revenue, values.netIncome] = [0, 1, 2].map((k) => column((s) => (KNOWN[s]?.[k] ?? 1) * 1e9));
  const screener = { asOf: NOW.toISOString(), priceDate: "2026-12-24", symbol: symbols, name: column((s) => `${s} Inc.`), sector: column(() => "Technology"), industry: column(() => "Software"), country: column(() => "United States"), exchange: column(() => "NYSE"), updated: column((s) => (s === "TSM" ? "2025-12-31" : "2026-09-30")), results: column(() => ""), values };
  const index = symbols.map((symbol) => ({ symbol, name: `${symbol} Inc.`, aliases: [], kind: "stock" }));
  const table = () => ({ labels: ["FY 2024", "FY 2025"], ends: ["2024-12-31", "2025-12-31"], rows: { revenue: [1, 2] } });
  for (const s of symbols) files[`companies/${s}.json`] = { symbol: s, name: `${s} Inc.`, annual: table(), quarterly: table(), ttm: table() };
  for (const s of SERIES) files[`history/${s.id}.json`] = symbols.map(() => [2, 1]);
  const etfs = Array.from({ length: 50 }, (_, i) => ({ symbol: `E${i}`, name: `Fund ${i}`, assets: 1e9, holdings: i < 40 ? 1 : null, price: 50 }));
  for (const e of etfs) files[`etfs/${e.symbol}.json`] = { ...e, priced: "2026-12-24", top: e.holdings ? [{ name: "Apple", weight: 1 }] : [] };
  files["etfs-by-stock.json"] = Object.fromEntries(symbols.slice(0, 20).map((s) => [s, [["E1", 1, 1]]]));
  files["investors.json"] = ["a", "b", "c"].map((id) => ({ id, name: id }));
  for (const id of ["a", "b", "c"]) files[`investors/${id}.json`] = { id, holdings: [{ symbol: "AAPL" }] };
  files["insider-buying.json"] = { asOf: "2026-12-24", deals: [{}, {}] };
  const s: Site = { screener, index, etfs, files };
  change(s);
  for (const d of ["companies", "etfs", "history", "investors"]) mkdirSync(`${dir}/${d}`, { recursive: true });
  const all: Record<string, unknown> = { "screener.json": s.screener, "index.json": s.index, "etfs.json": s.etfs, "etfs-index.json": s.etfs.map((e) => [e.symbol, e.name]), ...files };
  for (const [f, x] of Object.entries(all)) writeFileSync(`${dir}/${f}`, typeof x === "string" ? x : JSON.stringify(x));
  after(dir);
  return dir;
}
/** Takes away the companies at these places everywhere, as if they had never been built. */
const without = (gone: (i: number) => boolean) => (s: Site) => {
  const keep = (list: any[]) => list.filter((_, i) => !gone(i));
  for (const k of Object.keys(s.screener)) if (Array.isArray(s.screener[k])) s.screener[k] = keep(s.screener[k]);
  for (const k of Object.keys(s.screener.values)) s.screener.values[k] = keep(s.screener.values[k]);
  for (const x of SERIES) s.files[`history/${x.id}.json`] = keep(s.files[`history/${x.id}.json`]);
  s.index = keep(s.index);
};
const LAST = `${ROOT}/last-good.json`;
assert.ok(accept(check({ site: site(), last: LAST, now: NOW, limits: SMALL }), LAST));
const run = (dir: string, more: Partial<Limits> = {}, now = NOW, last = LAST) => check({ site: dir, last, now, limits: { ...SMALL, ...more } }).problems;
/** Exactly this must be found, so that one kind of damage doesn't hide behind another. */
const finds = (problems: string[], ...expected: RegExp[]) => {
  for (const e of expected) assert.ok(problems.some((p) => e.test(p)), `${e} not in:\n${problems.join("\n")}`);
  assert.equal(problems.length, expected.length, problems.join("\n"));
};
const next = (s: Site) => { s.screener.priceDate = "2026-12-26"; s.screener.values.price = s.screener.values.price.map((p: number) => p * 1.01); };

test("healthy data passes, with and without earlier data", () => {
  finds(run(site()));
  finds(run(site(next)));
  finds(run(site(), {}, NOW, `${ROOT}/none.json`));
});

test("only healthy data is remembered", () => {
  const last = `${ROOT}/new/last.json`, bad = check({ site: site((s) => { s.screener.priceDate = "2026-11-02"; }), last, now: NOW, limits: SMALL });
  assert.equal(accept(bad, last), false);
  assert.ok(!existsSync(last));
  const good = check({ site: site(), last, now: NOW, limits: SMALL });
  assert.equal(accept(good, last), true);
  assert.deepEqual(JSON.parse(readFileSync(last, "utf8")).companies.AAPL, [100, 480e9, 5000e9, "2026-09-30"]);
  assert.throws(() => accept(good, last, { summaryBytes: 100 }), /over/);
});

test("an earlier summary that can't be read is a problem, not a first run", () => {
  writeFileSync(`${ROOT}/cut.json`, '{"counts":');
  finds(run(site(), {}, NOW, `${ROOT}/cut.json`), /nothing to compare with/);
});

test("too few companies, ETFs or holdings", () => {
  finds(run(site(without((i) => i >= 195))), /195 companies, down 2.5% from 200/);
  finds(run(site(without((i) => i >= 197))));
  finds(run(site(without((i) => i >= 140))), /Only 140 companies/, /60 companies from last time are gone/, /figures are missing for many more/);
  finds(run(site((s) => { s.etfs = s.etfs.slice(5); })), /45 ETFs, down 10.0%/, /35 ETFs with holdings, down 12.5%/);
  finds(run(site((s) => { for (const e of s.etfs) if (Number(e.symbol.slice(1)) > 20) e.holdings = null; })), /Only 21 ETFs with holdings/);
});

test("as many companies as before, but not the same ones", () => {
  const swap = (s: Site) => { for (let i = 190; i < 200; i++) { const to = `N${i}`; s.screener.symbol[i] = s.index[i].symbol = to; s.files[`companies/${to}.json`] = { ...s.files["companies/C1.json"], symbol: to }; } };
  finds(run(site(swap)), /10 companies from last time are gone/);
});

test("missing, empty and cut-off files", () => {
  finds(run(site(undefined, (d) => rmSync(`${d}/screener.json`))), /1 main files can't be used: screener.json \(missing\)/);
  finds(run(site((s) => { s.files["investors.json"] = '[{"id":"a"'; })), /investors.json \(cut off/);
  finds(run(site((s) => { s.files["history/revenue.json"] = ""; })), /revenue.json \(empty\)/);
  finds(run(site((s) => { s.files["companies/C1.json"] = '{"symbol":"C1","na'; delete s.files["companies/C2.json"]; s.files["companies/C3.json"] = ""; })), /3 company files are broken: .*C1.json \(cut off.*C2.json \(missing\).*C3.json \(empty\)/);
  finds(run(site((s) => { delete s.files["etfs/E1.json"]; s.files["etfs/E2.json"].top = []; })), /2 ETF files are broken/);
  finds(run(site((s) => { delete s.files["investors/b.json"]; })), /1 investor files are broken/);
});

test("company files without their main parts", () => {
  finds(run(site((s) => { const f = s.files; delete f["companies/C1.json"].ttm; f["companies/C2.json"].annual = { labels: [], ends: [], rows: {} }; f["companies/C3.json"].annual.rows.revenue.pop(); f["companies/C4.json"].symbol = "C5"; })), /4 company files are broken: C1 \(no statements\), C2 \(no yearly figures\), C3 \(uneven statements\), C4 \(wrong/);
  // A new listing really has none yet.
  finds(run(site((s) => { Object.assign(s.files["companies/C2.json"], { bare: true, annual: { labels: [], ends: [], rows: {} } }); })));
});

test("lists that no longer line up", () => {
  finds(run(site((s) => { [s.index[20], s.index[21]] = [s.index[21], s.index[20]]; })), /same order/);
  finds(run(site((s) => { s.screener.values.pe.pop(); s.files["history/roe.json"].pop(); })), /2 columns .*pe, history roe/);
});

test("figures that went missing", () => {
  finds(run(site((s) => { s.screener.values.freeCashFlow.fill(null, 185); })), /1 figures are missing .*Free cash flow \(TTM\) 200 to 185 \(7.5% fewer/);
  finds(run(site((s) => { s.screener.values.freeCashFlow.fill(null, 100); }), {}, NOW, `${ROOT}/none.json`), /only 100 of 200/);
  finds(run(site((s) => { s.screener.values.beta.fill(null); }), {}, NOW, `${ROOT}/none.json`), /no company has a value/);
});

test("well-known companies with the wrong figures", () => {
  finds(run(site((s) => { s.screener.values.revenue[0] = 480e6; })), /AAPL: revenue of 0.48 billion dollars is not believable/);
  finds(run(site((s) => { s.screener.values.netIncome[1] = null; })), /MSFT has no profit/);
  finds(run(site((s) => { s.screener.values.marketCap[13] = 60000e9; })), /impossible values: TSM/, /TSM: market cap/, /very large companies.*TSM/);
  finds(run(site((s) => { s.screener.updated[0] = "2026-06-30"; })), /AAPL: the newest figures went back from 2026-09-30 to 2026-06-30/);
  finds(run(site((s) => { s.screener.updated[0] = "2025-09-30"; }), {}, NOW, `${ROOT}/none.json`), /AAPL: the newest figures are for 2025-09-30, more than 200 days ago/);
  finds(run(site((s) => { s.screener.symbol[0] = s.index[0].symbol = "C9X"; s.files["companies/C9X.json"] = { ...s.files["companies/C1.json"], symbol: "C9X" }; })), /AAPL is missing/);
});

test("a price date that is old, in the future or earlier than before", () => {
  const on = (date: string) => site((s) => { s.screener.priceDate = date; });
  finds(run(on("2026-12-22")), /earlier than last time/);
  finds(run(on("2026-12-30")), /in the future/, /exactly the same/);
  finds(run(site(), {}, new Date("2026-12-30T05:00:00Z")));
  finds(run(site(), {}, new Date("2026-12-31T05:00:00Z")), /7 days ago/);
  finds(run(on("soon")), /not a date/);
});

test("prices that jump, all move together or stand still", () => {
  const price = (f: (p: number, i: number) => number) => site((s) => { s.screener.priceDate = "2026-12-26"; s.screener.values.price = s.screener.values.price.map(f); });
  finds(run(price((p, i) => (i > 197 ? p * 10 : p * 1.01))));
  finds(run(price((p, i) => (i > 190 ? p * 10 : p * 1.01))), /9 of 200 companies changed price by more than 3 times/);
  finds(run(price((p) => p * 1.6)), /typical price changed by 60.0%/);
  finds(run(price((p, i) => (i < 60 ? p : p * 1.01))), /60 of 200 prices \(30.0%\) are exactly the same/);
  finds(run(site((s) => { for (let i = 20; i < 30; i++) s.screener.values.revenue[i] /= 1000; })), /10 of 200 companies changed revenue/);
});

test("impossible values and NaN written as text", () => {
  finds(run(site((s) => { s.screener.values.price[50] = -4; s.screener.values.roe[51] = "12"; })), /impossible values: C36 -4/, /impossible values: C37 12/);
  finds(run(site((s) => { s.files["companies/C1.json"].annual.rows.revenue[0] = "NaN"; s.files["companies/C2.json"] = '{"symbol":"C2","shares":Infinity}'; })), /2 company files are broken: .*has NaN/);
  finds(run(site((s) => { s.etfs[3].price = 0; })), /1 ETFs have an impossible price/);
});

test("more than the host accepts", () => {
  finds(run(site(), { files: 300 }), /is more than 300/);
  finds(run(site(), { fileBytes: 10_000 }), /files are over 0.01 MB: .*screener.json/);
});

test("the report lists every problem", () => {
  const text = markdown(check({ site: site((s) => { s.screener.priceDate = "2026-12-22"; }), last: LAST, now: NOW, limits: SMALL }));
  assert.match(text, /1 problems, not published[\s\S]*- Prices are from 2026-12-22, earlier/);
});

test("run as a command: exit code 1 and a report, nothing remembered", () => {
  const dir = `${ROOT}/command`, report = `${ROOT}/report.md`;
  mkdirSync(`${dir}/data/site`, { recursive: true });
  const r = spawnSync(process.execPath, [fileURLToPath(new URL("../pipeline/check.ts", import.meta.url)), "--accept"], { cwd: dir, env: { ...process.env, GITHUB_STEP_SUMMARY: report }, encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /NOT SAFE/);
  assert.match(readFileSync(report, "utf8"), /screener\.json/);
  assert.ok(!existsSync(`${dir}/data/raw/last-good.json`));
});
