// Everything under /api/, for someone who is already logged in.
import { RANGES, type Range } from "../shared/types.ts";
import { analysts, calendar, earnings } from "./finnhub.ts";
import { cached, Plain } from "./http.ts";
import { candles, chart, isInterval, market, quote, quotes, rangesFor, type Env } from "./market.ts";
import { news } from "./news.ts";
import { filings, insiders, type Keep } from "./sec.ts";
import { MAX_BYTES } from "./store.ts";

/** `ready` is JSON text to pass on as it is, without reading it again. */
export type Answer = { body?: unknown; ready?: BodyInit; status?: number };
const bad = (error: string, status = 400): Answer => ({ body: { error }, status });
const STOCK = /^[A-Z][A-Z0-9-]{0,9}$/, ANY = /^\^?[A-Z0-9][A-Z0-9.=-]{0,11}$/;

const memory = new Map<string, { until: number; value: unknown }>();
const inMemory: Keep = {
  get: (k) => { const hit = memory.get(k); return hit && hit.until > Date.now() ? hit.value : undefined; },
  set: (k, value, seconds) => { if (memory.size > 100) memory.clear(); memory.set(k, { until: Date.now() + seconds * 1000, value }); },
};
/** Asks the Durable Object, which may use far more processor time than a plain request. */
async function ask(env: Env, name: string, path: string, init?: RequestInit): Promise<Answer> {
  const store = env.STORE!, res = await store.get(store.idFromName(name)).fetch(`https://store${path}`, init);
  return { ready: res.body!, status: res.status };
}
/** Like `ask`, but a failure becomes a clear message. */
async function stored(env: Env, path: string): Promise<Answer> {
  const answer = await ask(env, "sec", path);
  if (answer.status !== 200) throw new Plain(((await new Response(answer.ready).json()) as any)?.error ?? "unexpected problem");
  return answer;
}
/** The SEC's number for a company, from its data file. */
const cikOf = (symbol: string, url: URL, env: Env) => cached(`cik:${symbol}`, 86400, async () => {
  const res = await env.ASSETS.fetch(new Request(new URL(`/data/companies/${symbol}.json`, url)));
  if (!res.ok || !res.headers.get("Content-Type")?.includes("json")) { await res.body?.cancel(); throw new Plain("unknown"); }
  const cik = Number(((await res.json()) as any).cik);
  if (!Number.isInteger(cik) || cik <= 0) throw new Plain("unknown");
  return cik;
});

const day = (v: string | null) => (v && /^\d{4}-\d\d-\d\d$/.test(v) && new Date(`${v}T00:00:00Z`).toJSON()?.startsWith(v) ? Date.parse(v) : null);

async function route(request: Request, url: URL, env: Env): Promise<Answer> {
  const [, , what, raw, ...rest] = url.pathname.split("/"), q = url.searchParams;
  let symbol: string;
  try { symbol = decodeURIComponent(raw ?? ""); } catch { return bad("Not found", 404); }
  if (rest.length) return bad("Not found", 404);
  if (what === "user" && raw === undefined) {
    if (!env.STORE) return bad("Saving online isn't set up. Your data stays on this device.", 404);
    if (request.method === "GET") return ask(env, "user", "/user");
    if (request.method !== "PUT") return bad("Not allowed", 405);
    if (Number(request.headers.get("Content-Length")) > MAX_BYTES) return bad("Too much saved data to share between devices.", 413);
    const body = await request.text();
    return body.length > MAX_BYTES ? bad("Too much saved data to share between devices.", 413) : ask(env, "user", "/user", { method: "PUT", body });
  }
  if (request.method !== "GET") return bad("Not allowed", 405);

  if (raw === undefined) switch (what) {
    case "quotes": {
      const symbols = [...new Set((q.get("symbols") ?? "").split(",").filter(Boolean))];
      if (!symbols.length || symbols.length > 50 || !symbols.every((s) => ANY.test(s))) return bad("Ask for 1 to 50 tickers.");
      return { body: await quotes(symbols) };
    }
    case "market": return { body: await market() };
    case "news": return { body: await news(null, env) };
    case "calendar": {
      const from = day(q.get("from")), to = day(q.get("to"));
      if (from === null || to === null || to < from || to - from > 31 * 864e5) return bad("Choose dates no more than 31 days apart.");
      return { body: await calendar(q.get("from")!, q.get("to")!, env) };
    }
    default: return bad("Not found", 404);
  }

  if (what === "candles") {
    const interval = q.get("interval"), range = q.get("range") as Range;
    if (!ANY.test(symbol)) return bad("Not found", 404);
    if (!isInterval(interval) || !RANGES.includes(range)) return bad("Unknown range");
    if (!rangesFor(interval).includes(range)) return bad(`Bars of ${interval} are only available for ${rangesFor(interval).join(", ")}.`);
    // Decades of daily prices are over a megabyte, too much work for a plain request on the free plan.
    if (interval === "1d" && range === "MAX" && env.STORE) return await stored(env, `/candles?symbol=${encodeURIComponent(symbol)}&range=MAX`);
    return { body: await candles(symbol, interval, range) };
  }
  if (!STOCK.test(symbol) && !((what === "quote" || what === "chart") && /^[A-Z0-9-]{1,10}$/.test(symbol))) return bad("Not found", 404);
  switch (what) {
    case "quote": return { body: await quote(symbol, env) };
    case "chart": {
      const range = q.get("range") as Range;
      return RANGES.includes(range) ? { body: await chart(symbol, range) } : bad("Unknown range");
    }
    case "news": return { body: await news(symbol, env) };
    case "earnings": return { body: await earnings(symbol, env) };
    case "analysts": return { body: await analysts(symbol, env) };
    case "filings": case "insiders": {
      if (!env.SEC_CONTACT) return { body: { available: false, reason: "This needs a contact address for the SEC, which is set online." } };
      const hint = q.get("cik");
      if (hint !== null && !/^[1-9]\d{0,9}$/.test(hint)) return bad("Unknown company number");
      let cik: number;
      try { cik = hint ? Number(hint) : await cikOf(symbol, url, env); } catch { return bad("That company isn't covered yet.", 404); }
      if (env.STORE) return await stored(env, `/${what}?cik=${cik}`);
      return { body: what === "filings" ? await filings(cik, env.SEC_CONTACT, inMemory) : await insiders(cik, env.SEC_CONTACT, inMemory) };
    }
  }
  return bad("Not found", 404);
}

const FROM: Record<string, string> = { quote: "Price data", quotes: "Price data", chart: "Price data", candles: "Price data", market: "Price data", news: "News", filings: "The SEC's filing list", insiders: "Insider trade data" };
export async function api(request: Request, url: URL, env: Env): Promise<Answer> {
  try { return await route(request, url, env); } catch (e) {
    const what = FROM[url.pathname.split("/")[2]] ?? "This information";
    return bad(`${what} isn't available right now${e instanceof Plain ? ` (${e.message})` : ""}.`, 502);
  }
}
