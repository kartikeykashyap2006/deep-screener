import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { isLoggedIn, sessionCookie } from "../worker/auth.ts";
import worker from "../worker/index.ts";
import { toChart, type Env } from "../worker/market.ts";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const env: Env = { APP_PASSWORD: "test-value", FINNHUB_KEY: "k", ASSETS: { fetch: async () => new Response("<html>", { headers: { "Content-Type": "text/html" } }) } };
const cookie = (await sessionCookie("test-value")).split(";")[0];
const get = (path: string, headers: Record<string, string> = { Cookie: cookie }, e = env) => worker.fetch(new Request(`https://x.test${path}`, { headers }), e);
const login = (password: string, e = env) => worker.fetch(new Request("https://x.test/login", { method: "POST", body: new URLSearchParams({ password }) }), e);

test("nothing private is served without logging in", async () => {
  for (const path of ["/api/quote/NVDA", "/api/chart/NVDA?range=1Y", "/data/index.json", "/data/companies/NVDA.json"]) assert.equal((await get(path, {})).status, 401, path);
  assert.match(await (await get("/stock/NVDA", {})).text(), /Password/);
  assert.equal((await get("/", {}, { ...env, APP_PASSWORD: undefined })).status, 503);
});
test("login accepts only the right password and limits attempts", async () => {
  const ok = await login("test-value");
  assert.equal(ok.status, 303);
  assert.match(ok.headers.get("Set-Cookie")!, /HttpOnly; Secure/);
  assert.equal((await login("nope")).status, 401);
  assert.equal((await login("test-value", { ...env, LOGIN_LIMIT: { limit: async () => ({ success: false }) } })).status, 429);
});
test("logging in leads to the page asked for, and never to another website", async () => {
  const to = async (next: string) => (await worker.fetch(new Request("https://x.test/login", { method: "POST", body: new URLSearchParams({ password: "test-value", next }) }), env)).headers.get("Location");
  assert.equal(await to("/stock/KO/income?x=1"), "/stock/KO/income?x=1");
  for (const bad of ["https://evil.test/", "//evil.test", "/\\evil.test", "/.//evil.test", "/login", "/logout", "/api/user", "javascript:alert(1)", ""]) assert.equal(await to(bad), "/", bad);
  assert.match(await (await get("/screener?x=%22%3E&y=1", {})).text(), /name="next" value="\/screener\?x=%22%3E&#38;y=1"/);
  const wrong = await worker.fetch(new Request("https://x.test/login", { method: "POST", body: new URLSearchParams({ password: "nope", next: "/news" }) }), env);
  assert.match(await wrong.text(), /value="\/news"/);
});
test("logging out clears the session and the pages the browser kept", async () => {
  const out = await worker.fetch(new Request("https://x.test/logout", { method: "POST", headers: { Cookie: cookie } }), env);
  assert.match(out.headers.get("Set-Cookie")!, /^session=;.*Max-Age=0/); assert.equal(out.headers.get("Clear-Site-Data"), '"cache"');
  assert.equal((await get("/login")).headers.get("Location"), "/");
});
test("sessions reject tampering, expiry and a changed password", async () => {
  assert.equal(await isLoggedIn("test-value", cookie), true);
  assert.equal(await isLoggedIn("other", cookie), false);
  assert.equal(await isLoggedIn("test-value", cookie.replace(/=\d+/, "=9999999999")), false);
  assert.equal(await isLoggedIn("test-value", cookie, Date.now() + 31 * 86400e3), false);
});
test("uses Finnhub, with its own ticker style", async () => {
  let asked = "";
  globalThis.fetch = (async (u: string) => { asked = u; return Response.json({ c: 10, pc: 9, t: 5 }); }) as typeof fetch;
  const q: any = await (await get("/api/quote/BRK-B")).json();
  assert.match(asked, /symbol=BRK\.B$/);
  assert.deepEqual([q.source, q.price, q.previousClose, q.time], ["Finnhub", 10, 9, 5000]);
});
test("falls back to Yahoo when Finnhub fails, and reports when both do", async () => {
  globalThis.fetch = (async (u: string) => u.includes("finnhub") ? new Response("", { status: 429 })
    : Response.json({ chart: { result: [{ meta: { regularMarketPrice: 7, chartPreviousClose: 6, regularMarketTime: 3 } }] } })) as typeof fetch;
  const q: any = await (await get("/api/quote/AAA")).json();
  assert.deepEqual([q.source, q.price], ["Yahoo", 7]);
  globalThis.fetch = (async () => new Response("", { status: 500 })) as typeof fetch;
  assert.equal((await get("/api/quote/BBB")).status, 502);
});
test("rejects bad ranges and tickers, and unknown data files", async () => {
  assert.equal((await get("/api/chart/NVDA?range=2D")).status, 400);
  assert.equal((await get("/api/quote/..%2Fx")).status, 404);
  assert.equal((await get("/data/companies/NOPE.json")).status, 404);
  const old = await get("/assets/index-old.js"); // a file of an older version must not be kept as a script
  assert.equal(old.status, 404); assert.equal(old.headers.get("Cache-Control"), "no-store");
});
test("the one-day chart ends on the closing price, unless the bars are old", () => {
  const day = (time: number) => toChart("1D", { meta: { regularMarketPrice: 7.5, regularMarketTime: time }, timestamp: [1000, 1120], indicators: { quote: [{ close: [5, 7] }] } }).points.at(-1)![1];
  assert.equal(day(1240), 7.5); assert.equal(day(90_000), 7);
});
test("chart drops empty and repeated points", () => {
  const c = toChart("1M", { meta: { regularMarketPrice: 1 }, timestamp: [1, 2, 2, 3], indicators: { quote: [{ close: [5, null, 6, 7] }] } });
  assert.deepEqual(c.points, [[1, 5], [2, 6], [3, 7]]);
});
