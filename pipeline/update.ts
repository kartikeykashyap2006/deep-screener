// Brings everything up to date: `npm run data:update`, with `-- --funds` to download the ETFs again as well.
// It can run unattended. A step that fails doesn't take the others with it as long as there is older data to use,
// and MAX_MINUTES stops the downloads in time, so that the next run carries on where this one left off.
// The first half of this file is what the steps share: how to ask the SEC and Yahoo, and when to stop.
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Exit codes. AGAIN: out of time, run again to carry on. REFUSED: the SEC won't answer, so nobody should ask it for a while. */
export const AGAIN = 75, REFUSED = 76;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const stop = (code: number, why: string): never => { console.log(`Warning: ${why}`); process.exit(code); };

/** Ends a step that is out of time. Every file is saved the moment it is read, so nothing is lost by stopping between two requests. */
export function checkTime(): void {
  if (Date.now() >= Number(process.env.STOP_AT || Infinity)) { console.log("Out of time. What was read so far is saved."); process.exit(AGAIN); }
}

/** One queue for one site. */
function queue(gap: number) {
  let next = 0;
  return { turn: async () => { const now = Date.now(), at = Math.max(now, next); next = at + gap; await sleep(at - now); checkTime(); }, pause: (ms: number) => { next = Math.max(next, Date.now() + ms); } };
}

// The SEC allows ten requests a second in all. The steps run one after another, so seven for whichever is running is safe.
const sec = queue(Math.max(145, 1000 / (Number(process.env.SEC_RATE) || 7)));
let refusals = 0, troubles = 0;
/** Asks the SEC. A refusal ends the whole step, because asking on only makes a block last longer. */
export async function askSec(url: string, timeout = 120_000): Promise<Response> {
  await sec.turn();
  const trouble = (why: string) => { if (++troubles >= 100) stop(REFUSED, `The SEC failed to answer 100 times in a row (${why}), so the download stopped. Try again later.`); };
  let res: Response;
  try { res = await fetch(url, { headers: { "User-Agent": `Deep Screener ${process.env.SEC_CONTACT}` }, signal: AbortSignal.timeout(timeout) }); }
  catch (e) { trouble((e as Error).message); throw e; }
  if (res.status === 403 || res.status === 429) {
    // Its file store also says 403 for files that don't exist, in a short XML answer.
    if (/<Code>AccessDenied</.test(await res.text())) return new Response(null, { status: 404 });
    if (++refusals >= 3) stop(REFUSED, `The SEC is refusing requests (HTTP ${res.status}), so the download stopped. Wait at least ten minutes before running it again.`);
  } else if (res.ok || res.status === 404) refusals = troubles = 0;
  else trouble(`HTTP ${res.status}`);
  return res;
}

/** Yahoo has turned us away: no use asking again in this run. */
export class YahooOff extends Error {}
const LIMIT = 20;
/** Asks Yahoo, at most so many times a second, until it has refused, failed or kept silent twenty times in a row. */
export function yahooAt(perSecond: number) {
  const line = queue(1000 / perSecond);
  let refused = 0;
  const count = (why: string) => { if (++refused === LIMIT) console.log(`Warning: Yahoo refused or failed ${LIMIT} requests in a row (${why}), so this run asks it for nothing more and keeps the saved prices.`); };
  const check = () => { if (refused >= LIMIT) throw new YahooOff("Yahoo is refusing requests"); };
  return {
    get off() { return refused >= LIMIT; },
    async ask(url: string, timeout = 60_000): Promise<Response> {
      check(); await line.turn(); check();
      const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(timeout) }).catch((e: Error) => { count(e.message); throw e; });
      const no = [401, 403, 429, 999].includes(res.status);
      if (no) line.pause(20_000); // a short refusal may pass
      if (no || res.status >= 500) count(`HTTP ${res.status}`); else refused = 0;
      return res;
    },
  };
}

// ---- The update itself
/** `saved` is what an earlier run leaves behind, to recognise data from before this file kept a record. */
export type Step = { id: string; what: string; args: string[]; saved: string; required?: boolean; env?: Record<string, string>; firstEnv?: Record<string, string> };
type Plan = { downloads: Step[]; build: string[]; funds: Step; fundsBuild: string[] };
/** When each step last finished, and when all of them had for the first time. */
type Saved = { ready?: string; done: Record<string, string> };

const script = (name: string, ...more: string[]) => [fileURLToPath(new URL(`./${name}.ts`, import.meta.url)), ...more];
const PLAN: Plan = {
  downloads: [
    { id: "fetch", what: "Reports and prices", args: script("fetch"), saved: "universe.json", required: true, env: { CHANGED_ONLY: "1" } },
    { id: "foreign", what: "Foreign companies", args: script("foreign", "--fetch"), saved: "adr" },
    { id: "recent", what: "Recent quarters of foreign companies", args: script("recent"), saved: "recent" },
    // The first time five reports back, as each covers about three years. Later only the new ones.
    { id: "segments", what: "Sales by product and region", args: script("segments", "--fetch"), saved: "segments", firstEnv: { REPORTS_BACK: "5" } },
    { id: "about", what: "Company descriptions", args: script("about", "--fetch"), saved: "about" },
    { id: "shorts", what: "Shares sold short", args: script("shorts"), saved: "shorts" },
    { id: "counts", what: "Listed share counts", args: script("counts"), saved: "listed.json.gz" },
    { id: "owners", what: "Big investors", args: script("owners"), saved: "owners/companies.gz" },
    { id: "insiders", what: "Insider trades", args: script("insiders"), saved: "insiders/co" },
  ],
  build: script("build"),
  // Nothing else asks the SEC or Yahoo at this point, so it can go faster than it does by itself.
  funds: { id: "etfs", what: "ETFs", args: script("etfs"), saved: "etf/list.json", required: true, env: { SEC_RATE: "5", YAHOO_RATE: "2" } },
  fundsBuild: script("etfs", "--build"),
};

/** Runs one script, shows what it prints and remembers its warnings. */
function runScript(args: string[], env: Record<string, string>, warnings: string[]): Promise<{ code: number; seconds: number }> {
  const started = Date.now();
  return new Promise((ok) => {
    const child = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, ...env } });
    let rest = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (text: string) => {
      process.stdout.write(text);
      const lines = (rest + text).split("\n");
      rest = lines.pop()!;
      for (const l of lines) if (l.startsWith("Warning: ")) warnings.push(l.slice(9));
    });
    child.on("error", (e) => { warnings.push(e.message); ok({ code: 1, seconds: 0 }); });
    child.on("close", (code, signal) => { if (signal) warnings.push(`A step was ended by ${signal}`); ok({ code: code ?? 1, seconds: Math.round((Date.now() - started) / 1000) }); });
  });
}

/** Runs the whole plan and returns the exit code. */
export async function update(plan: Plan, { funds = false, raw = "data/raw", stopAt = Infinity } = {}): Promise<number> {
  const file = `${raw}/update.json`, all = [...plan.downloads, plan.funds], warnings: string[] = [], rows: [what: string, result: string, seconds: number][] = [];
  mkdirSync(raw, { recursive: true });
  let state: Saved = { done: {} };
  if (existsSync(file)) state = JSON.parse(readFileSync(file, "utf8"));
  // Downloaded before this record existed.
  else if (existsSync(`${raw}/${plan.downloads[0].saved}`)) {
    for (const s of all) if (existsSync(`${raw}/${s.saved}`)) state.done[s.id] = statSync(`${raw}/${s.saved}`).mtime.toISOString();
    state.ready = new Date().toISOString();
  }
  const save = () => { writeFileSync(`${file}.tmp`, JSON.stringify(state)); renameSync(`${file}.tmp`, file); };
  save();

  const finish = (code: number, end: string) => {
    const lines = [...rows.map(([what, result, s]) => `${String(s).padStart(6)} s  ${what}: ${result}`), ...warnings.map((w) => `Warning: ${w}`), end];
    console.log(`\n---- Summary\n${lines.join("\n")}`);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Data update\n\n${end}\n\n| Step | Result | Seconds |\n|---|---|---:|\n${rows.map((r) => `| ${r.join(" | ")} |`).join("\n")}\n${warnings.length ? `\n${warnings.map((w) => `- ${w}`).join("\n")}\n` : ""}\n`);
    return code;
  };
  const run = async (what: string, args: string[], env: Record<string, string> = {}) => {
    console.log(`\n---- ${what}`);
    const { code, seconds } = await runScript(args, { ...env, ...(Number.isFinite(stopAt) && { STOP_AT: String(stopAt) }) }, warnings);
    rows.push([what, code === 0 ? "done" : code === AGAIN ? "out of time" : code === REFUSED ? "refused by the SEC" : "failed", seconds]);
    return code;
  };
  const download = async (s: Step) => {
    if (Date.now() >= stopAt) { rows.push([s.what, "not started", 0]); return AGAIN; }
    const code = await run(s.what, s.args, { ...s.env, ...(!state.done[s.id] && s.firstEnv) });
    if (code === 0) { state.done[s.id] = new Date().toISOString(); save(); }
    return code;
  };
  const MORE = "Out of time, and the first download isn't complete yet, so nothing was built from it. Run it again to carry on.";

  let cut = false;
  for (const s of plan.downloads) {
    const code = await download(s);
    if (code === AGAIN) {
      if (!state.ready) return finish(AGAIN, MORE);
      // Each file is either the old or the new one, and both are complete, so a site built now is right, only partly older.
      // Waiting for another run would leave all of it old.
      warnings.push(`Out of time during "${s.what}". What wasn't refreshed is built from the data saved earlier; the next run catches up.`);
      cut = true;
      break;
    }
    if (code === REFUSED) return finish(1, `Stopped: the SEC is refusing requests or not answering ("${s.what}"). Nothing was built.`);
    if (code && s.required) return finish(1, `Stopped: "${s.what}" failed. Nothing was built.`);
    if (code) warnings.push(state.done[s.id] ? `"${s.what}" failed, so the data of ${state.done[s.id].slice(0, 10)} is used.` : `"${s.what}" failed and has never finished before, so the site goes without all or part of it.`);
  }
  if (!cut && !state.ready) { state.ready = new Date().toISOString(); save(); }
  if (await run("Build", plan.build)) return finish(1, "Stopped: the build failed.");

  const had = !!state.done[plan.funds.id];
  if (funds || !had) {
    const code = await download(plan.funds);
    if (code === 0) return finish(0, "Finished.");
    if (code !== AGAIN) return finish(1, `Stopped: "${plan.funds.what}" failed.`);
    if (!had) return finish(AGAIN, MORE);
    warnings.push("Out of time during the ETFs. The rest of them keep the data saved earlier.");
  }
  if (await run("Build the ETFs", plan.fundsBuild)) return finish(1, "Stopped: building the ETFs failed.");
  return finish(0, "Finished.");
}

if (process.argv[1]?.endsWith("pipeline/update.ts")) {
  // Several steps start themselves by import.meta.main and would do nothing, without a word, in a Node that lacks it.
  if (typeof (import.meta as { main?: boolean }).main !== "boolean") throw new Error("The update needs Node 24.2 or newer");
  if (!process.env.SEC_CONTACT) throw new Error("Set SEC_CONTACT in .env (see .env.example)");
  const minutes = Number(process.env.MAX_MINUTES || Infinity);
  if (!(minutes > 0)) throw new Error("MAX_MINUTES should be a number of minutes");
  process.exitCode = await update(PLAN, { funds: process.argv.includes("--funds"), stopAt: Date.now() + minutes * 60_000 });
}
