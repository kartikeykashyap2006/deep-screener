import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test, { afterEach } from "node:test";
import type { UserData } from "../shared/types.ts";
import { sameSite, sessionCookie } from "../worker/auth.ts";
import { mergeReports, toEvents, toTrend } from "../worker/finnhub.ts";
import worker, { Store } from "../worker/index.ts";
import { closeOn, toCandles, toChart, toMini, type Env } from "../worker/market.ts";
import { fromFinnhub, merge, parseRss } from "../worker/news.ts";
import { mergeUser, same } from "../web/src/storeMerge.ts";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const cookie = (await sessionCookie("test-value")).split(";")[0];
const env: Env = { APP_PASSWORD: "test-value", ASSETS: { fetch: async () => new Response("<html>", { headers: { "Content-Type": "text/html" } }) } };
const call = (path: string, init: RequestInit = {}, e = env) => worker.fetch(new Request(`https://x.test${path}`, { ...init, headers: { Cookie: cookie, ...init.headers } }), e);
/** Stands in for the Durable Object, on Node's own SQLite. */
function withStore(): Env {
  const db = new DatabaseSync(":memory:"), full: Env = { ...env };
  const store = new Store({ storage: { sql: { exec: (q, ...v) => { const s = db.prepare(q); return { toArray: () => s.all(...(v as any[])), ...(/^SELECT/.test(q) ? {} : { done: s.run(...(v as any[])) }) }; } } } }, full);
  full.STORE = { idFromName: (n) => n, get: () => ({ fetch: (u, init) => store.fetch(new Request(u, init)) }) };
  return full;
}
const me = (part: Partial<UserData> = {}): UserData => ({ version: 1, updatedAt: 1, watchlists: [{ id: "main", name: "Watchlist", symbols: [] }], screens: [], notes: {}, holdings: [], alerts: [], recent: [], settings: { theme: "system" }, ...part });
const put = (body: unknown, e: Env, headers: Record<string, string> = { "Sec-Fetch-Site": "same-origin" }) => call("/api/user", { method: "PUT", body: typeof body === "string" ? body : JSON.stringify(body), headers }, e);

test("every endpoint needs a login", async () => {
  for (const p of ["/api/quotes?symbols=A", "/api/market", "/api/news", "/api/news/A", "/api/candles/A?interval=1d&range=1Y", "/api/filings/A", "/api/insiders/A", "/api/earnings/A", "/api/analysts/A", "/api/calendar", "/api/user"])
    assert.equal((await worker.fetch(new Request(`https://x.test${p}`), env)).status, 401, p);
});
test("bad input is refused before anything is asked elsewhere", async () => {
  globalThis.fetch = (async () => { throw new Error("should not be called"); }) as typeof fetch;
  const many = Array.from({ length: 51 }, (_, i) => `A${i}`).join();
  for (const p of ["/api/quotes", "/api/quotes?symbols=a%20b", `/api/quotes?symbols=${many}`, "/api/candles/NVDA?interval=2m&range=1D", "/api/candles/NVDA?interval=1m&range=1Y", "/api/candles/NVDA?interval=toString&range=1D",
    "/api/calendar?from=2026-01-01&to=2026-03-01", "/api/calendar?from=2026-02-30&to=2026-03-01", "/api/calendar?from=2026-03-02&to=2026-03-01"]) assert.equal((await call(p)).status, 400, p);
  for (const p of ["/api/candles/%2e%2e%2fx?interval=1d&range=1Y", "/api/news/%ZZ", "/api/filings/A%2FB", "/api/nope", "/api/user/x", "/api/quote/A/b"]) assert.equal((await call(p)).status, 404, p);
  assert.equal((await call("/api/filings/A?cik=1x", {}, { ...env, SEC_CONTACT: "t" })).status, 400);
});
test("without keys the answer says so instead of failing", async () => {
  for (const p of ["/api/earnings/NVDA", "/api/analysts/NVDA", "/api/calendar?from=2026-12-01&to=2026-12-31", "/api/filings/NVDA", "/api/insiders/NVDA"]) {
    const res = await call(p), body: any = await res.json();
    assert.equal(res.status, 200, p); assert.equal(body.available, false, p); assert.ok(body.reason, p);
  }
});
test("problems elsewhere never show their address or text", async () => {
  globalThis.fetch = (async () => new Response("secret upstream page", { status: 500 })) as typeof fetch;
  for (const p of ["/api/quotes?symbols=ERRX", "/api/market", "/api/news/ERRX", "/api/candles/ERRX?interval=1d&range=1Y"]) {
    const res = await call(p), body = await res.text();
    assert.equal(res.status, 502, p); assert.doesNotMatch(body, /secret|yahoo\.com|finnhub\.io/i);
  }
});

test("a changing request must come from the app itself", async () => {
  const ask = (url: string, headers: Record<string, string>) => sameSite(new Request(url, { method: "PUT", headers }), new URL(url));
  const app = "https://x.test/api/user", local = "http://localhost:8788/api/user";
  assert.equal(ask(app, { Origin: "https://x.test" }), true);
  assert.equal(ask(app, { Origin: "https://x.test", "Sec-Fetch-Site": "cross-site" }), false);
  assert.equal(ask(app, { Origin: "https://evil.test" }), false);
  assert.equal(ask(app, { Origin: "http://localhost:5188" }), false);
  assert.equal(ask(app, { Origin: "null" }), false);
  assert.equal(ask(app, {}), false);
  assert.equal(ask(local, { Origin: "http://localhost:5188", "Sec-Fetch-Site": "same-origin" }), true);
  assert.equal(ask(local, { Origin: "http://localhost.evil.test" }), false);
  assert.equal((await put({ base: 0, data: me() }, withStore(), { Origin: "https://evil.test" })).status, 403);
  assert.equal((await call("/logout", { method: "POST", headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403);
});
test("pages carry a content policy, and the login page's own styles are allowed", async () => {
  const page = await call("/"), out = await worker.fetch(new Request("https://x.test/"), env);
  assert.match(page.headers.get("Content-Security-Policy")!, /script-src 'self'; style-src 'self';/);
  assert.match(page.headers.get("Strict-Transport-Security")!, /max-age/);
  const nonce = /style-src 'nonce-([^']+)'/.exec(out.headers.get("Content-Security-Policy")!)![1];
  assert.match(await out.text(), new RegExp(`<style nonce="${nonce}">`));
});

test("saved data: stores, refuses a stale write, and checks the contents", async () => {
  const e = withStore();
  assert.deepEqual(await (await call("/api/user", {}, e)).json(), { updatedAt: 0, data: null });
  const first: any = await (await put({ base: 0, data: me({ recent: ["NVDA"] }) }, e)).json();
  assert.ok(first.updatedAt > 0);
  const stale = await put({ base: 0, data: me() }, e), theirs: any = await stale.json();
  assert.equal(stale.status, 409); assert.deepEqual(theirs.data.recent, ["NVDA"]); assert.equal(theirs.updatedAt, first.updatedAt);
  const second: any = await (await put({ base: first.updatedAt, data: me() }, e)).json();
  assert.ok(second.updatedAt > first.updatedAt);
  for (const data of [{}, null, me({ recent: ["<b>"] }), { ...me(), watchlists: "x" }, me({ screens: [{ id: "a", name: "A", createdAt: 1, filters: [{ type: "range", id: "pe", min: "1", max: null } as any] }] }), me({ settings: { theme: "pink" as any } })])
    assert.equal((await put({ base: second.updatedAt, data }, e)).status, 400);
  assert.equal((await put("{", e)).status, 400);
  assert.equal((await put(`{"base":${second.updatedAt},"data":${JSON.stringify(me()).slice(0, -1)},"__proto__":{}}}`, e)).status, 400);
  assert.equal((await put({ base: second.updatedAt, data: me({ notes: { A: "x".repeat(500_001) } }) }, e)).status, 413);
  assert.equal((await call("/api/user")).status, 404);
});
test("saved data from a full screen is accepted", async () => {
  const data = me({ screens: [{ id: "a", name: "A", createdAt: 1, sort: { id: "pe", desc: true }, filters: [{ type: "range", id: "pe", min: null, max: 15 }, { type: "text", id: "sector", any: ["Tech"] }, { type: "years", id: "roe", test: "above", than: 0.15, atLeast: 9, of: 10 }] }], holdings: [{ id: "h", symbol: "BRK-B", shares: 1.5, cost: null }], alerts: [{ id: "x", symbol: "NVDA", above: 200, below: null }], notes: { NVDA: "hi" } });
  assert.equal((await put({ base: 0, data }, withStore())).status, 200);
});

test("two devices: additions, deletions and edits all survive", () => {
  const list = (id: string, ...symbols: string[]) => ({ id, name: id, symbols }), screen = (id: string, name = id) => ({ id, name, filters: [], createdAt: 1 });
  const base = me({ watchlists: [list("main", "A", "B"), list("old", "Z")], screens: [screen("s1"), screen("s2")], notes: { A: "one" } });
  const mine = me({ updatedAt: 5, watchlists: [list("main", "A", "B", "C")], screens: [screen("s1", "renamed"), screen("s2")], notes: { A: "one, more" } });
  const theirs = me({ updatedAt: 9, watchlists: [list("main", "B", "D"), list("old", "Z")], screens: [screen("s1"), screen("s3")], notes: { A: "one", B: "two" }, settings: { theme: "dark" } });
  const m = mergeUser(base, mine, theirs);
  assert.deepEqual(m.watchlists, [list("main", "B", "C", "D")]);
  assert.deepEqual(m.screens.map((s) => s.name), ["renamed", "s3"]);
  assert.deepEqual(m.notes, { A: "one, more", B: "two" });
  assert.equal(m.settings.theme, "dark");
  assert.ok(same(mergeUser(m, m, m), m));
});
test("two devices: an edit beats a deletion, and two versions of a note are both kept", () => {
  const w = { id: "w", name: "W", symbols: ["A"] }, base = me({ watchlists: [w], notes: { A: "x" } });
  const m = mergeUser(base, me({ updatedAt: 2, watchlists: [], notes: { A: "x mine" } }), me({ watchlists: [{ ...w, symbols: ["A", "B"] }], notes: { A: "x theirs" } }));
  assert.deepEqual(m.watchlists[0].symbols, ["A", "B"]);
  assert.equal(m.notes.A, "x mine\n\nx theirs");
});
test("a new device takes over what is saved online", () => {
  const m = mergeUser(me({ updatedAt: 0 }), me({ updatedAt: 99, recent: ["TSLA"] }), me({ watchlists: [{ id: "main", name: "Mine", symbols: ["A"] }], recent: ["A"], settings: { theme: "dark" } }));
  assert.deepEqual([m.watchlists[0].name, m.watchlists[0].symbols, m.recent, m.settings.theme], ["Mine", ["A"], ["TSLA", "A"], "dark"]);
});

test("bars: gaps are dropped and the extra last bar joins the one before", () => {
  const bar = (t: number[], c: (number | null)[]) => ({ timestamp: t, indicators: { quote: [{ open: c, high: c.map((x) => x && x + 1), low: c.map((x) => x && x - 1), close: c, volume: c.map(() => 5) }] } });
  const week = 7 * 86400, k = toCandles("A", "1wk", bar([0, week, 2 * week, 2 * week + 3 * 86400], [10, null, 12, 20]));
  assert.deepEqual([k.t, k.c, k.h, k.l, k.v], [[0, 2 * week], [10, 20], [11, 21], [9, 11], [5, 5]]);
});
test("a year-to-date chart starts at the last close of the year before", () => {
  const jan2 = Date.UTC(2026, 0, 2, 14, 30) / 1000, bars = (t: number) => ({ meta: { chartPreviousClose: 69.91 }, timestamp: [t, t + 86400], indicators: { quote: [{ close: [69.12, 67.94] }] } });
  assert.deepEqual(toChart("YTD", bars(jan2)).points.map((p) => p[1]), [69.91, 69.12, 67.94]);
  assert.equal(toChart("YTD", bars(jan2 + 90 * 86400)).points.length, 2);
  assert.equal(toChart("1Y", bars(jan2)).points.length, 2);
});
test("small quotes: a normal day, a quiet market and an unknown ticker", () => {
  assert.deepEqual(toMini({ timestamp: [100, 200], close: [5, 6], previousClose: 4, fulldayPrice: 6.1 }), { price: 6, previousClose: 4, time: 200_000, spark: [5, 6] });
  const d = 86400, noon = 17 * 3600;
  assert.deepEqual(toMini({ timestamp: [noon, noon + 900, d + noon, d + noon + 900], close: [1, 2, 3, 4], previousClose: 9 }), { price: 4, previousClose: 2, time: (d + noon + 900) * 1000, spark: [3, 4] });
  assert.equal(toMini({ timestamp: [], close: null, fulldayPrice: 0 }), null);
  // The official close replaces the last five-minute price, but only when it is of the same day.
  assert.equal(closeOn({ timestamp: [noon, d + noon], close: [7, 8.123456] }, d + noon + 3600), 8.1235);
  assert.equal(closeOn({ timestamp: [noon, d + noon], close: [7, null] }, d + noon + 3600), null);
});

const feed = `<rss><channel><title>x</title><item><title><![CDATA[A & B <b>rise</b>]]></title><link>https://www.fool.com/a/b/c/?.tsrc=rss</link><pubDate>Sun, 27 Dec 2026 17:50:02 +0000</pubDate><description>It&amp;#39;s &lt;script&gt;x&lt;/script&gt; up</description></item>
<item><title>Bad link</title><link>javascript:alert(1)</link><pubDate>Sun, 27 Dec 2026 17:50:02 +0000</pubDate></item><item><title>No date</title><link>https://a.test/</link></item></channel></rss>`;
test("news feed is read as plain text, and unsafe links are dropped", () => {
  assert.deepEqual(parseRss(feed), [{ title: "A & B rise", url: "https://www.fool.com/a/b/c/", source: "The Motley Fool", time: Date.parse("2026-12-27T17:50:02Z"), summary: "It's x up" }]);
});
test("the same story from two places is shown once, newest first", () => {
  const n = (title: string, url: string, time: number) => ({ title, url, source: "s", time });
  const got = merge([n("Nvidia shares rise after strong results", "https://a.test/x/1", 1e12), n("Nvidia's shares rise after strong results", "https://b.test/y/2", 1e12 + 5), n("Apple opens a store", "https://a.test/x/3", 1e12 + 9)]);
  assert.deepEqual(got.map((g) => g.url), ["https://a.test/x/3", "https://b.test/y/2"]);
});

// Finnhub's documented answers. There is no key on this machine, so these stand in for the real thing.
test("Finnhub formats: news, calendar, results and analysts", () => {
  assert.deepEqual(fromFinnhub([{ category: "company", datetime: 1569550360, headline: "More sops needed", id: 25286, image: "https://img.test/a.jpg", related: "AAPL", source: "The Economic Times", summary: "Text", url: "https://e.test/a" }, { headline: "x", url: "ftp://a", datetime: 1 }]),
    [{ title: "More sops needed", url: "https://e.test/a", source: "The Economic Times", time: 1569550360000, summary: "Text", image: "https://img.test/a.jpg" }]);
  const events = toEvents({ earningsCalendar: [{ date: "2027-01-28", epsActual: null, epsEstimate: 2.5, hour: "amc", quarter: 1, revenueActual: null, revenueEstimate: 118800000000, symbol: "BRK.B", year: 2027 }, { date: "2026-10-29", epsActual: 1.9, epsEstimate: 1.8, hour: "bmo", quarter: 4, revenueActual: 5, revenueEstimate: 4, symbol: "BRK.B", year: 2026 }, { date: "bad", symbol: "X" }] });
  assert.equal(events.length, 2); assert.deepEqual([events[0].symbol, events[0].when, events[0].revenueActual], ["BRK-B", "after", null]);
  const all = mergeReports("BRK-B", events, [{ actual: 1.88, estimate: 1.9744, period: "2026-09-30", quarter: 4, surprise: -0.09, symbol: "BRK.B", year: 2026 }, { actual: 1.2, estimate: 1.1, period: "2026-06-30", quarter: 3, year: 2026 }]);
  assert.deepEqual(all.map((e) => [e.date, e.period, e.epsActual]), [["2026-06-30", "2026-06-30", 1.2], ["2026-10-29", "2026-09-30", 1.9], ["2027-01-28", undefined, null]]);
  assert.deepEqual(toTrend([{ buy: 24, hold: 7, period: "2025-03-01", sell: 0, strongBuy: 13, strongSell: 0, symbol: "AAPL" }, { period: "2025-04-01", buy: 20 }]).map((t) => [t.period, t.buy, t.strongBuy]), [["2025-04-01", 20, 0], ["2025-03-01", 24, 13]]);
});

test("the app's own store syncs two devices, and works alone when there is no server", async () => {
  const e = withStore(), devices: Record<string, { store: Map<string, string>; on: Record<string, () => void> }> = {};
  let current = "", online = true;
  const listen = (name: string, f: () => void) => { (devices[current].on[name] ??= f); };
  Object.assign(globalThis, {
    localStorage: { getItem: (k: string) => devices[current].store.get(k) ?? null, setItem: (k: string, v: string) => { devices[current].store.set(k, v); } },
    addEventListener: listen, document: { hidden: false, addEventListener: listen }, window: globalThis,
  });
  globalThis.fetch = (async (path: string, init: RequestInit = {}) => { if (!online) throw new TypeError("offline"); busy++; try { return await call(path, { ...init, headers: { ...init.headers, "Sec-Fetch-Site": "same-origin" } }, e); } finally { busy--; quiet = Date.now(); } }) as typeof fetch;
  // On a busy machine an answer can take longer, so this also waits until nothing is under way.
  let busy = 0, quiet = 0;
  const rest = (ms: number) => new Promise((r) => setTimeout(r, ms)), settle = async (ms = 100) => { await rest(ms); while (busy || Date.now() - quiet < 80) await rest(20); };
  const open = async (name: string) => { current = name; devices[name] ??= { store: new Map(), on: {} }; const m: any = await import(`../web/src/store.ts?${name}${Math.random()}`); await settle(); return m; };
  const symbols = (m: any) => m.getUser().watchlists[0].symbols;

  const laptop = await open("laptop");
  laptop.toggleWatched("NVDA"); laptop.toggleWatched("AAPL");
  await settle(1600);
  const phone = await open("phone");
  assert.deepEqual(symbols(phone), ["NVDA", "AAPL"]);
  phone.toggleWatched("NVDA"); phone.saveUser(() => ({ notes: { KO: "from phone" } }));
  await settle(1600);
  current = "laptop"; online = false;
  laptop.toggleWatched("MSFT");
  await settle(1600);
  assert.deepEqual(symbols(laptop), ["NVDA", "AAPL", "MSFT"]);
  online = true;
  devices.laptop.on.online(); await settle();
  assert.deepEqual(symbols(laptop), ["AAPL", "MSFT"]);
  assert.equal(laptop.getUser().notes.KO, "from phone");
  const again = await open("phone");
  assert.deepEqual(symbols(again), ["AAPL", "MSFT"]);

  delete e.STORE;
  const alone = await open("alone");
  alone.toggleWatched("KO"); await settle(1600);
  assert.deepEqual(symbols(alone), ["KO"]);
});
