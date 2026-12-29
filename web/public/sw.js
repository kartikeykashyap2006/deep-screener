// Keeps the app and its main tables on this device, so it opens without waiting for the network.
// What is kept shows at once, and the server is asked in the background whether it's still right.
// Prices, lists and logins are never kept here. Logging out deletes everything.
const NAME = "kept";
const TABLE = /^\/data\/[\w-]+\.json$/, FILE = /^\/assets\//, SERVER = /^\/(api|login|logout|join|data|assets)(\/|$)|\.(js|svg|png|webmanifest)$/;
let wipes = 0, wiping;

const tell = async (message) => { for (const c of await clients.matchAll()) c.postMessage(message); };
const wipe = () => { wipes++; return wiping = caches.delete(NAME); };
const kept = async (path) => (await wiping, await caches.open(NAME)).match(path, { ignoreVary: true });
/** Not if the copy was deleted since the request was sent: that was a logout. */
async function keep(path, res, since) { if (since === wipes) await (await caches.open(NAME)).put(path, res).catch(() => {}); }
const tag = (res) => res.headers.get("ETag")?.replace(/^W\//, "");
const same = async (a, b) => (tag(a) && tag(b) ? tag(a) === tag(b) : (await a.clone().text()) === (await b.clone().text()));

/** Asks the server, and keeps the answer. */
async function ask(path, request) {
  const since = wipes, res = await fetch(request), page = path === "/";
  // Instead of the app comes the login page: this device was logged out.
  if (res.status === 401 || (page && res.ok && !res.headers.has("X-App"))) { const shown = await kept("/"); await wipe(); if (shown && res.status === 401) await tell({ loggedOut: true }); return res; }
  if (!res.ok) return res;
  const before = FILE.test(path) ? undefined : await kept(path), copy = res.clone();
  if (before && await same(before, copy)) return res;
  // The app's page counts as new only once the files it starts with are here too.
  if (page) for (const [file] of (await copy.clone().text()).matchAll(/\/assets\/[\w.-]+/g)) if (!await kept(file)) { const got = await fetch(file); if (!got.ok) return res; await keep(file, got, since); }
  await keep(path, copy, since);
  if (before) await tell(page ? { newVersion: true } : { changed: path });
  return res;
}

const late = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function answer(e, path) {
  const { request } = e, copy = await kept(path);
  if (!copy) return ask(path, request);
  if (FILE.test(path)) return copy; // a changed file gets another name
  const asked = ask(path, request);
  e.waitUntil(asked.catch(() => {}));
  // Pressing "reload" means: show me how things are now. Without a connection the copy has to do.
  if (path === "/" && (request.cache === "no-cache" || request.cache === "reload" || request.isReloadNavigation)) return (await Promise.race([asked.catch(() => {}), late(4000)])) ?? copy;
  return copy;
}

addEventListener("install", () => skipWaiting());
addEventListener("activate", (e) => e.waitUntil(clients.claim()));
addEventListener("fetch", (e) => {
  const { pathname, origin } = new URL(e.request.url);
  if (origin !== location.origin) return;
  if (pathname === "/logout" && e.request.method === "POST") { e.waitUntil(wipe()); return; }
  if (e.request.method !== "GET") return;
  // Every address in the app opens the same page.
  if (e.request.mode === "navigate") { if (!SERVER.test(pathname)) e.respondWith(answer(e, "/")); }
  else if (TABLE.test(pathname) || FILE.test(pathname)) e.respondWith(answer(e, pathname));
});
/** The app names the files it uses once all are loaded. Those of older versions go. */
addEventListener("message", (e) => {
  if (!Array.isArray(e.data?.keep)) return;
  const want = ["/", ...e.data.keep.filter((p) => TABLE.test(p) || FILE.test(p))];
  e.waitUntil((async () => {
    for (const path of want) if (!await kept(path)) await ask(path, path).catch(() => {});
    if (!await kept("/")) return;
    const box = await caches.open(NAME), start = await (await kept("/")).text();
    // Not while a newer version has just arrived: its files aren't among those named.
    if (want.some((p) => FILE.test(p) && p.endsWith(".js") && start.includes(p))) for (const old of await box.keys()) { const { pathname } = new URL(old.url); if (FILE.test(pathname) && !want.includes(pathname) && !start.includes(pathname)) await box.delete(old); }
  })());
});
