import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { AGAIN, REFUSED, update, type Step } from "../pipeline/update.ts";

const folder = (t: TestContext) => { const dir = mkdtempSync(join(tmpdir(), "update-")); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; };

// ---- The order of the steps, with one-line scripts in place of the real ones
/** Every script adds its name to a log, prints what it's told and ends with the code it's told. */
function plan(dir: string, codes: Record<string, number> = {}) {
  const log = join(dir, "log"), args = (id: string) => ["-e", `require("fs").appendFileSync(${JSON.stringify(log)}, "${id}" + (process.env.FIRST ?? "") + " "); console.log("Warning: from ${id}"); process.exit(${codes[id] ?? 0})`];
  const step = (id: string, more: Partial<Step> = {}): Step => ({ id, what: id, args: args(id), saved: `${id}.json`, ...more });
  return {
    plan: { downloads: [step("fetch", { required: true }), step("parts", { firstEnv: { FIRST: "!" } }), step("owners")], build: args("build"), funds: step("etfs", { required: true }), fundsBuild: args("etfs-build") },
    ran: () => { const all = existsSync(log) ? readFileSync(log, "utf8").trim() : ""; rmSync(log, { force: true }); return all; },
  };
}

test("the first run downloads everything, later ones leave the funds unless asked", async (t) => {
  const raw = folder(t), { plan: p, ran } = plan(raw);
  assert.equal(await update(p, { raw }), 0);
  assert.equal(ran(), "fetch parts! owners build etfs");
  assert.equal(await update(p, { raw }), 0);
  assert.equal(ran(), "fetch parts owners build etfs-build");
  assert.equal(await update(p, { raw, funds: true }), 0);
  assert.equal(ran(), "fetch parts owners build etfs");
});

test("a first download that runs out of time is not built, and the next run goes on", async (t) => {
  const raw = folder(t), cut = plan(raw, { parts: AGAIN });
  assert.equal(await update(cut.plan, { raw }), AGAIN);
  assert.equal(cut.ran(), "fetch parts!");
  const { plan: p, ran } = plan(raw);
  assert.equal(await update(p, { raw, stopAt: Date.now() - 1 }), AGAIN);
  assert.equal(ran(), "");
  assert.equal(await update(p, { raw }), 0);
  assert.equal(ran(), "fetch parts! owners build etfs");
});

test("funds cut short the first time are asked for again, later the saved ones are built", async (t) => {
  const raw = folder(t), cut = plan(raw, { etfs: AGAIN });
  assert.equal(await update(cut.plan, { raw }), AGAIN);
  assert.equal(await update(plan(raw).plan, { raw }), 0);
  cut.ran();
  assert.equal(await update(cut.plan, { raw, funds: true }), 0);
  assert.equal(cut.ran(), "fetch parts owners build etfs etfs-build");
});

test("a refresh that runs out of time builds with what is saved", async (t) => {
  const raw = folder(t);
  await update(plan(raw).plan, { raw });
  const { plan: p, ran } = plan(raw, { parts: AGAIN });
  ran();
  assert.equal(await update(p, { raw }), 0);
  assert.equal(ran(), "fetch parts build etfs-build");
});

test("data from before there was a record counts as complete", async (t) => {
  const raw = folder(t), { plan: p, ran } = plan(raw);
  for (const id of ["fetch", "parts", "etfs"]) writeFileSync(join(raw, `${id}.json`), "");
  assert.equal(await update(p, { raw }), 0);
  assert.equal(ran(), "fetch parts owners build etfs-build");
});

test("only the steps the site can't do without stop the run, and so does a refusal by the SEC", async (t) => {
  for (const [codes, code, steps] of [
    [{ owners: 1 }, 0, "fetch parts! owners build etfs"], [{ fetch: 1 }, 1, "fetch"], [{ parts: REFUSED }, 1, "fetch parts!"],
    [{ build: 1 }, 1, "fetch parts! owners build"], [{ etfs: 1 }, 1, "fetch parts! owners build etfs"],
  ] as const) {
    const raw = folder(t), { plan: p, ran } = plan(raw, codes);
    assert.equal(await update(p, { raw }), code, JSON.stringify(codes));
    assert.equal(ran(), steps);
  }
});

test("the summary goes to GitHub's page too, with the warnings of the steps", async (t) => {
  const raw = folder(t), page = join(raw, "summary.md"), before = process.env.GITHUB_STEP_SUMMARY;
  process.env.GITHUB_STEP_SUMMARY = page;
  t.after(() => { if (before === undefined) delete process.env.GITHUB_STEP_SUMMARY; else process.env.GITHUB_STEP_SUMMARY = before; });
  await update(plan(raw, { owners: 1 }).plan, { raw });
  const text = readFileSync(page, "utf8");
  assert.match(text, /\| owners \| failed \| \d+ \|/);
  assert.match(text, /- from parts/);
  assert.match(text, /"owners" failed and has never finished before/);
});

// ---- The real download of reports and prices, with a made-up internet
const FETCH = fileURLToPath(new URL("../pipeline/fetch.ts", import.meta.url)), COMPANIES = 40;
/** Answers in place of the SEC and Yahoo, and lets no wait take longer than a moment. */
const INTERNET = `
import { appendFileSync } from "node:fs";
const wait = globalThis.setTimeout;
globalThis.setTimeout = (f, ms, ...a) => wait(f, Math.min(ms ?? 0, 1), ...a);
const { YAHOO, SEC } = process.env, json = (v) => new Response(JSON.stringify(v));
globalThis.fetch = async (url) => {
  appendFileSync("asked", url + "\\n");
  if (url.includes("yahoo")) return YAHOO ? Object.defineProperties(new Response("no"), { status: { value: Number(YAHOO) }, ok: { value: false } }) : json({ chart: { result: [{ meta: {}, timestamp: [1] }] } });
  if (SEC === "missing") return new Response("<Error><Code>AccessDenied</Code></Error>", { status: 403 });
  if (SEC && (SEC !== "500" || url.includes("companyfacts"))) return new Response("Request Rate Threshold Exceeded", { status: Number(SEC) });
  if (url.includes("tickers")) return json({ data: Array.from({ length: ${COMPANIES} }, (_, i) => [i + 1, "Company " + i, "T" + String.fromCharCode(65 + i % 26, 65 + Math.floor(i / 26)), "NYSE"]) });
  if (url.includes("submissions")) return json({ name: "Company", sic: "1000", sicDescription: "Metals", filings: { recent: { form: ["10-K"], accessionNumber: ["0-0-1"], filingDate: ["2008-02-01"], primaryDocument: ["a.htm"], reportDate: ["2007-12-31"] } } });
  if (url.includes("companyfacts")) return json({ facts: { "us-gaap": {} } });
  return new Response("", { status: 404 });
};`;
function runFetch(dir: string, env: Record<string, string> = {}) {
  writeFileSync(join(dir, "internet.mjs"), INTERNET);
  rmSync(join(dir, "asked"), { force: true });
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CHANGED_ONLY|COMPANY_COUNT|MAX_AGE_HOURS|STOP_AT|SEC|YAHOO)/.test(k)));
  const r = spawnSync(process.execPath, ["--import", "./internet.mjs", FETCH], { cwd: dir, encoding: "utf8", timeout: 60_000, env: { ...clean, SEC_CONTACT: "test@example.com", ...env } });
  const asked = existsSync(join(dir, "asked")) ? readFileSync(join(dir, "asked"), "utf8").trim().split("\n") : [];
  return { code: r.status, out: r.stdout + r.stderr, yahoo: asked.filter((u) => u.includes("yahoo")).length, sec: asked.filter((u) => u.includes("sec.gov")).length };
}
const file = (dir: string, path: string) => join(dir, "data/raw", path);
/** Makes a saved file look three days old. */
const age = (path: string) => { const then = Date.now() / 1000 - 3 * 86400; utimesSync(path, then, then); };

test("fetches prices for the companies and for SPY, the measure of the market", (t) => {
  const dir = folder(t), r = runFetch(dir);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.yahoo, (COMPANIES + 1) * 2);
  assert.ok(existsSync(file(dir, "daily/SPY.json.gz")));
  assert.equal(JSON.parse(readFileSync(file(dir, "universe.json"), "utf8")).length, COMPANIES);
});

test("a file that can't be refreshed keeps its saved copy, with its old date", (t) => {
  const dir = folder(t);
  runFetch(dir);
  const saved = file(dir, "facts/1.json.gz");
  writeFileSync(saved, gzipSync(JSON.stringify({ facts: { "us-gaap": {} }, old: true })));
  age(saved);
  const r = runFetch(dir, { SEC: "500" });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Warning: 1 files couldn't be refreshed/);
  assert.doesNotMatch(r.out, /companyfacts/);
  assert.equal(JSON.parse(gunzipSync(readFileSync(saved)).toString()).old, true);
  assert.ok(Date.now() - statSync(saved).mtimeMs > 2 * 864e5);
});

test("a damaged saved file is downloaded again", (t) => {
  const dir = folder(t);
  runFetch(dir);
  writeFileSync(file(dir, "facts/2.json.gz"), "half a fi");
  assert.equal(runFetch(dir).code, 0);
  assert.deepEqual(JSON.parse(gunzipSync(readFileSync(file(dir, "facts/2.json.gz"))).toString()), { facts: { "us-gaap": {} } });
});

test("stops asking Yahoo after twenty refusals, which only matters without saved prices", (t) => {
  const dir = folder(t), first = runFetch(dir, { YAHOO: "429" });
  assert.equal(first.code, 1, first.out);
  assert.ok(first.yahoo >= 20 && first.yahoo < 30, `${first.yahoo} requests`);
  assert.match(first.out, /Warning: Yahoo refused or failed 20 requests in a row/);
  assert.match(first.out, /40 of 40 companies have no prices at all/);
  assert.ok(existsSync(file(dir, "facts/40.json.gz")), "the SEC's part carries on");
  runFetch(dir);
  for (const { symbol } of JSON.parse(readFileSync(file(dir, "universe.json"), "utf8"))) age(file(dir, `daily/${symbol}.json.gz`));
  const later = runFetch(dir, { YAHOO: "999" });
  assert.equal(later.code, 0, later.out);
  assert.ok(later.yahoo < 30);
  assert.match(later.out, /Warning: 40 files couldn't be refreshed/);
});

test("one refusal too many by the SEC ends the download, a file that isn't there doesn't", (t) => {
  const refused = runFetch(folder(t), { SEC: "429" });
  assert.equal(refused.code, REFUSED);
  assert.equal(refused.sec, 3);
  assert.match(refused.out, /Warning: The SEC is refusing requests \(HTTP 429\)/);
  assert.notEqual(runFetch(folder(t), { SEC: "missing" }).code, REFUSED);
});

test("stops when time is up, and carries on from the saved files", (t) => {
  const dir = folder(t), late = runFetch(dir, { STOP_AT: String(Date.now() - 1) });
  assert.equal(late.code, AGAIN);
  assert.equal(late.sec + late.yahoo, 0);
  runFetch(dir);
  assert.equal(runFetch(dir, { STOP_AT: String(Date.now() - 1) }).code, 0); // nothing left to ask for
});
