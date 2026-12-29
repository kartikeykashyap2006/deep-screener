// The copy of the app kept on the device: what goes in, what comes out, and when it's deleted.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { runInNewContext } from "node:vm";

const HERE = "https://app.test", APP = `<script src="/assets/index-one.js"></script>`;
let on: Record<string, (e: any) => void>, box: Map<string, Response>, told: any[], server: Record<string, () => Response>, asked: string[];
const app = (text = APP) => new Response(text, { headers: { "X-App": "1" } }), table = (text: string, tag: string) => new Response(text, { headers: { ETag: tag } });
const pathOf = (r: any) => new URL(typeof r === "string" ? r : r.url, HERE).pathname;
beforeEach(() => {
  on = {}; box = new Map(); told = []; asked = [];
  server = { "/": () => app(), "/assets/index-one.js": () => new Response("one"), "/data/index.json": () => table("[1]", '"a"') };
  const store = { match: async (p: any) => box.get(pathOf(p))?.clone(), put: async (p: any, r: Response) => void box.set(pathOf(p), r), delete: async (p: any) => box.delete(pathOf(p)), keys: async () => [...box.keys()].map((p) => ({ url: HERE + p })) };
  runInNewContext(readFileSync("web/public/sw.js", "utf8"), {
    URL, setTimeout, location: { origin: HERE }, skipWaiting() {}, addEventListener: (name: string, f: any) => { on[name] = f; },
    clients: { claim: async () => {}, matchAll: async () => [{ postMessage: (m: any) => told.push({ ...m }) }] },
    caches: { open: async () => store, delete: async () => { box.clear(); return true; } },
    fetch: async (r: any) => { const p = pathOf(r.mode === "navigate" ? "/" : r); asked.push(p); const f = server[p]; if (!f) throw new TypeError("offline"); return f(); },
  });
});
/** Asks the way a browser does. Gives nothing if the request goes past the copy. */
async function ask(path: string, extra: object = {}): Promise<Response | undefined> {
  let answer: any; const rest: any[] = [];
  on.fetch({ request: { url: HERE + path, method: "GET", mode: "cors", cache: "default", ...extra }, respondWith: (p: any) => { answer = p; }, waitUntil: (p: any) => rest.push(p) });
  const res = await answer; await Promise.all(rest); return res;
}
const open = (path = "/", extra = {}) => ask(path, { mode: "navigate", ...extra });

test("the app and its tables come from the device, and are checked behind the scenes", async () => {
  await open("/stock/BRK-B"); await ask("/data/index.json"); assert.deepEqual([...box.keys()].sort(), ["/", "/assets/index-one.js", "/data/index.json"]);
  server["/data/index.json"] = () => table("[2]", 'W/"b"');
  assert.equal(await (await ask("/data/index.json"))!.text(), "[1]"); assert.deepEqual(told, [{ changed: "/data/index.json" }]);
  assert.equal(await (await ask("/data/index.json"))!.text(), "[2]"); assert.equal(told.length, 1); // unchanged: nothing to say
  server = {}; assert.equal(await (await open("/heatmap"))!.text(), APP); // no connection
});
test("prices, lists, logins and company files go past it", async () => {
  for (const path of ["/api/user", "/api/quote/KO", "/data/companies/KO.json", "/icon.svg", "/enter.js"]) assert.equal(await ask(path), undefined, path);
  for (const path of ["/login", "/join/abc", "/api/user", "/data/index.json"]) assert.equal(await open(path), undefined, path);
  assert.equal(await ask("/api/user", { method: "PUT" }), undefined); assert.equal(asked.length, 0);
});
test("nothing is left after a logout, here or elsewhere", async () => {
  await open(); await ask("/data/index.json");
  await ask("/logout", { method: "POST", mode: "navigate" }); assert.equal(box.size, 0);
  // Logged out by someone else: the server sends the login page instead of the app
  await open(); server["/"] = () => new Response("Log in"); await open(); assert.equal(box.size, 0);
  assert.equal(await (await open())!.text(), "Log in"); assert.equal(box.size, 0); // which is never kept
  server["/"] = () => app(); await open(); server["/data/index.json"] = () => new Response("{}", { status: 401 });
  await ask("/data/index.json"); assert.equal(box.size, 0); assert.deepEqual(told, [{ loggedOut: true }]);
});
test("an answer that was on its way during a logout isn't kept", async () => {
  await open(); let arrive = (_: Response) => {}; server["/data/index.json"] = () => new Promise((ok) => { arrive = ok; }) as any;
  const late = ask("/data/index.json"); await new Promise((r) => setTimeout(r, 5));
  await ask("/logout", { method: "POST", mode: "navigate" }); arrive(table("[1]", '"a"')); await late; assert.equal(box.size, 0);
});
test("trouble on the server doesn't replace or delete the copy", async () => {
  await open(); await ask("/data/index.json"); const before = [...box.keys()];
  server["/"] = server["/data/index.json"] = () => new Response("Problem", { status: 503 });
  assert.equal(await (await open())!.text(), APP); assert.equal(await (await ask("/data/index.json"))!.text(), "[1]"); assert.deepEqual([...box.keys()], before);
});
test("a new version counts only once the files it starts with are here", async () => {
  await open(); const two = `<script src="/assets/index-two.js"></script>`; server["/"] = () => app(two);
  server["/assets/index-two.js"] = () => new Response("", { status: 404 }); await open(); assert.equal(await (await open())!.text(), APP); assert.equal(told.length, 0);
  server["/assets/index-two.js"] = () => new Response("two"); await open(); assert.deepEqual(told, [{ newVersion: true }]);
  assert.equal(await (await open())!.text(), two);
  // Once running, it names its files, and the older ones go
  let done: any; on.message({ data: { keep: ["/assets/index-two.js", "/api/user"] }, waitUntil: (p: any) => { done = p; } }); await done;
  assert.deepEqual([...box.keys()].sort(), ["/", "/assets/index-two.js"]);
});
test("reloading asks the server first", async () => {
  await open(); server["/"] = () => app(APP + "new"); assert.equal(await (await open("/", { cache: "no-cache" }))!.text(), APP + "new");
  server = {}; assert.equal(await (await open("/", { cache: "no-cache" }))!.text(), APP + "new");
});
