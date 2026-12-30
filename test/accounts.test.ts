import assert from "node:assert/strict";
import test from "node:test";
import type { UserData } from "../shared/types.ts";
import { addressOf, deviceOf, placeOf } from "../worker/visitor.ts";
import { arrive, as, form, kept, login, PASSWORD, send, site, type Login, type Site } from "./helpers.ts";

const lists = (...recent: string[]): UserData => ({ version: 1, updatedAt: 1, watchlists: [{ id: "main", name: "Watchlist", symbols: [] }], screens: [], notes: {}, holdings: [], alerts: [], recent, settings: { theme: "system" } });
const save = (env: Site, me: Login, ...recent: string[]) => as(env, me, "/api/user", "PUT", { base: 0, data: lists(...recent) });
const read = async (env: Site, me: Login): Promise<any> => (await as(env, me, "/api/user")).json();
const admin = async (env: Site, me: Login): Promise<any> => (await as(env, me, "/api/admin")).json();
const devices = async (env: Site, me: Login): Promise<any> => (await as(env, me, "/api/devices")).json();
const invite = async (env: Site, me: Login, label: string): Promise<any> => (await as(env, me, "/api/admin/invites", "POST", { label })).json();
const join = async (env: Site, token: string, username: string, password: string) => arrive(env, kept(await form(env, `/join/${token}`, { username, password })));
const ME = "/api/devices", CHROME = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Mobile Safari/537.36";
/** Any script but our own. */
const FOREIGN = /<script(?! src="\/enter\.js" defer><\/script>)/i;
const RAVI = "correct horse 7 battery", MEERA = "another long phrase 9";

// Two guests on one site, used by most checks below. Logging in is slow on purpose, so it's done once.
const env = site({ FINNHUB_KEY: "k" }), owner = await login(env);
const raviInvite = await invite(env, owner, "Ravi"), ravi = await join(env, raviInvite.token, "Ravi.K", RAVI), meera = await join(env, (await invite(env, owner, "Meera")).token, "meera", MEERA);
const allow = (who: Login, allowed: unknown, by = owner) => as(env, by, `/api/admin/people/${who.person}`, "PATCH", { allowed });
/** Guests may use one device at a time, so checks that log one in twice ask for more first. */
await allow(ravi, 3); await allow(meera, 3);
const table = () => env.dbs.get("accounts")!;

test("an invited person joins, is logged in, and can log in again", async () => {
  assert.equal(raviInvite.label, "Ravi"); assert.ok(raviInvite.expires - Date.now() > 2.9 * 864e5 && raviInvite.expires - Date.now() <= 3 * 864e5);
  for (const p of [ravi, meera]) { assert.equal(p.res.status, 303); assert.equal(p.res.headers.get("Location"), "/"); assert.match(p.res.headers.getSetCookie()[0], /HttpOnly/); }
  assert.notEqual(ravi.person, meera.person); assert.notEqual(ravi.person, "owner");
  assert.equal((await devices(env, ravi)).username, "ravi.k");
  const again = await login(env, " RAVI.K ", RAVI, { "User-Agent": CHROME });
  assert.equal(again.res.status, 303); assert.equal(again.person, ravi.person);
  const seen = await devices(env, again);
  assert.deepEqual(seen.devices.filter((d: any) => d.current).map((d: any) => d.device), ["Chrome on Android"]); assert.equal(seen.devices.length, 2);
  const all = await admin(env, owner);
  assert.deepEqual(all.people.map((p: any) => [p.username, p.label, p.owner, p.blocked, p.devices.length]), [["owner", "You", true, false, 1], ["ravi.k", "Ravi", false, false, 2], ["meera", "Meera", false, false, 1]]);
  assert.ok(all.people.every((p: any) => p.seen > 0)); assert.deepEqual(all.invites, []);
  assert.doesNotMatch(JSON.stringify(all), /salt|hash|token|proof/);
});

test("the owner keeps the lists saved before there were accounts", async () => {
  const e = site({}, new Map([["accounts", table()]])), old = lists("NVDA", "KO"); // this store and its one row are what the site had before
  await e.STORE!.get("user").fetch("https://store/user", { method: "PUT", body: JSON.stringify({ base: 0, data: old }) });
  assert.deepEqual((await read(e, owner)).data, old);
  assert.equal((await read(e, ravi)).data, null);
});
test("each person has lists of their own, and a page left open for someone else changes nothing", async () => {
  for (const [who, ticker] of [[owner, "AAPL"], [ravi, "TSLA"], [meera, "MSFT"]] as const) assert.equal((await save(env, who, ticker)).status, 200);
  assert.deepEqual([await read(env, owner), await read(env, ravi), await read(env, meera)].map((x) => x.data.recent), [["AAPL"], ["TSLA"], ["MSFT"]]);
  assert.ok(env.dbs.has("user") && env.dbs.has(`user:${ravi.person}`) && env.dbs.has(`user:${meera.person}`));
  const mixed = { ...ravi, person: owner.person }; // Ravi's login, but the open page belongs to the owner
  assert.equal((await as(env, mixed, "/api/user")).status, 401); assert.equal((await save(env, mixed, "HACK")).status, 401);
  assert.equal((await send(env, "/api/user", { headers: { Cookie: ravi.cookie } })).status, 401);
  assert.deepEqual((await read(env, owner)).data.recent, ["AAPL"]);
});

test("only a real login opens anything", async () => {
  const token = ravi.cookie.match(/session=(\w+)/)![1], old = `session=${Math.floor(Date.now() / 1000) + 9e5}.${"a".repeat(64)}`;
  const flipped = token.slice(0, -1) + (token.endsWith("0") ? "1" : "0");
  for (const cookie of [old, `session=${flipped}`, "session=", `session=${token.slice(1)}`, `session=${token}0`, `xsession=${token}`, "who=owner", `who=owner; session=${flipped}`, `session=${"0".repeat(64)}`, "session=' OR 1=1 --"])
    for (const path of [ME, "/data/index.json", "/api/user", "/api/admin"]) assert.equal((await send(env, path, { headers: { Cookie: cookie, "X-Person": "owner" } })).status, 401, `${cookie} ${path}`);
  // The stored fingerprint of a token is not itself a token.
  for (const r of table().prepare("SELECT token FROM sessions").all()) assert.equal((await send(env, ME, { headers: { Cookie: `session=${r.token}` } })).status, 401);
});
test("a forged 'who' cookie gives nothing, and the page corrects it", async () => {
  const forged = { ...ravi, cookie: ravi.cookie.replace(/who=[\w-]+/, "who=owner") };
  assert.equal((await as(env, forged, "/api/admin")).status, 403);
  assert.deepEqual((await read(env, forged)).data.recent, ["TSLA"]);
  const page = await send(env, "/", { headers: { Cookie: forged.cookie } });
  assert.match(page.headers.getSetCookie().join(), new RegExp(`who=${ravi.person};`));
  assert.equal((await send(env, "/", { headers: { Cookie: ravi.cookie } })).headers.getSetCookie().length, 0);
});

test("devices are named and logged out only by the person they belong to", async () => {
  const mine = (await devices(env, owner)).devices[0], now = async () => (await devices(env, owner)).devices.find((d: any) => d.id === mine.id);
  await as(env, ravi, `${ME}/${mine.id}`, "PATCH", { name: "stolen" }); await as(env, ravi, `${ME}/${mine.id}`, "DELETE");
  assert.equal((await now())?.name, "");
  assert.equal((await as(env, owner, `${ME}/${mine.id}`, "PATCH", { name: "  My laptop " })).status, 200); assert.equal((await now()).name, "My laptop");
  const second = await login(env, "meera", MEERA), third = await login(env, "meera", MEERA), id = (await devices(env, third)).devices.find((d: any) => d.current).id;
  assert.equal((await as(env, second, `${ME}/${id}`, "DELETE")).status, 200);
  assert.equal((await as(env, third, ME)).status, 401);
  assert.equal((await as(env, meera, ME, "DELETE")).status, 200); // all the others
  assert.equal((await as(env, second, "/api/user")).status, 401); assert.equal((await devices(env, meera)).devices.length, 1);
  assert.equal((await as(env, ravi, ME)).status, 200);
});
test("the owner's pages refuse everyone else", async () => {
  const wait = await invite(env, owner, "Waiting"), id = meera.person, device = (await devices(env, meera)).devices[0].id;
  const plain = async () => JSON.stringify(await admin(env, owner)).replace(/"(seen|used)":\d+/g, ""), before = await plain();
  const routes: [string, string, unknown?][] = [["/api/admin", "GET"], ["/api/admin", "PATCH", { username: "ravi2" }], ["/api/admin/invites", "POST", { label: "x" }], [`/api/admin/invites/${wait.id}`, "DELETE"],
    [`/api/admin/people/${id}`, "POST", { do: "block" }], [`/api/admin/people/${id}`, "POST", { do: "unblock" }], [`/api/admin/people/${id}`, "POST", { do: "reset" }], [`/api/admin/people/${id}`, "PATCH", { allowed: 5 }], [`/api/admin/people/${id}`, "DELETE"], [`/api/admin/devices/${device}`, "DELETE"], ["/api/admin/nope", "GET"]];
  for (const [path, method, body] of routes) {
    const what = `${method} ${path}`;
    assert.equal((await as(env, ravi, path, method, body)).status, 403, what);
    assert.equal((await as(env, { ...ravi, cookie: "" }, path, method, body)).status, 401, what);
    if (method !== "GET") assert.equal((await as(env, owner, path, method, body, { "Sec-Fetch-Site": "cross-site", Origin: "https://evil.test" })).status, 403, what);
  }
  assert.equal(await plain(), before);
  assert.equal((await as(env, owner, `/api/admin/invites/${wait.id}`, "DELETE")).status, 200);
});
test("an invited person uses one device at a time, unless the owner allows more", async () => {
  const kim = await join(env, (await invite(env, owner, "Kim")).token, "kim", RAVI), enter = (pass = RAVI, cookie = "") => login(env, "kim", pass, cookie ? { Cookie: cookie } : {});
  const works = async (...all: Login[]) => (await Promise.all(all.map(async (l) => (await as(env, l, "/api/user")).status === 200)));
  const row = async () => (await admin(env, owner)).people.find((p: any) => p.id === kim.person);
  assert.equal((await row()).allowed, 1); assert.equal((await devices(env, kim)).allowed, 1);
  const second = await enter();
  assert.equal(second.res.status, 409); assert.equal(second.cookie, ""); assert.match(await second.res.text(), /another device/);
  const wrong = await enter("not the password"); // says nothing about the account being in use
  assert.equal(wrong.res.status, 401); assert.doesNotMatch(await wrong.res.text(), /another device|in use/);
  assert.deepEqual(await works(kim), [true]);
  // The same browser again: the old login makes way, and a refused one doesn't end it.
  assert.equal((await enter("not the password", kim.cookie)).res.status, 401); assert.deepEqual(await works(kim), [true]);
  const same = await enter(RAVI, kim.cookie);
  assert.equal(same.res.status, 303); assert.deepEqual(await works(same, kim), [true, false]);
  // Someone else's cookie, or an ended one, makes no room.
  for (const cookie of [ravi.cookie, kim.cookie, `session=${"0".repeat(64)}`]) assert.equal((await enter(RAVI, cookie)).res.status, 409);
  assert.deepEqual(await works(same, ravi), [true, true]);
  // Logging out makes room, for one of several that try at the same moment.
  await send(env, "/logout", { method: "POST", headers: { Cookie: same.cookie } });
  // One that was let in but hasn't opened a page yet can still be replaced by the next, so what counts is how many work afterwards.
  const rush = await Promise.all(Array.from({ length: 4 }, () => enter())), working = await works(...rush), inside = rush[working.indexOf(true)];
  assert.equal(working.filter(Boolean).length, 1); assert.equal(inside.res.status, 303); assert.equal((await row()).devices.length, 1);
  assert.ok(rush.every((r) => [303, 409].includes(r.res.status)));
  // So does the owner logging the device out, and a new-password link.
  assert.equal((await as(env, owner, `/api/admin/devices/${(await row()).devices[0].id}`, "DELETE")).status, 200); assert.deepEqual(await works(inside), [false]);
  const after = await enter(); assert.equal(after.res.status, 303);
  const link: any = await (await as(env, owner, `/api/admin/people/${kim.person}`, "POST", { do: "reset" })).json(), reset = await join(env, link.token, "kim", MEERA);
  assert.equal(reset.res.status, 303); assert.deepEqual(await works(reset, after), [true, false]);
  // More places, then fewer: the most recently used stay.
  for (const n of [0, 6, 1.5, "2", null, -1, undefined]) assert.equal((await allow(kim, n)).status, 400, String(n));
  assert.equal((await allow(kim, 2, ravi)).status, 403); assert.equal((await allow(owner, 2)).status, 404);
  assert.equal((await allow(kim, 2)).status, 200);
  const more = await enter(MEERA); assert.equal(more.res.status, 303); assert.equal((await enter(MEERA)).res.status, 409);
  table().prepare("UPDATE sessions SET used = used - 60000 WHERE person = ? AND id = ?").run(kim.person, (await devices(env, reset)).devices.find((d: any) => d.current).id);
  assert.equal((await allow(kim, 1)).status, 200); assert.deepEqual(await works(more, reset), [true, false]);
  await as(env, owner, `/api/admin/people/${kim.person}`, "DELETE");
});
test("the owner has no limit on devices", async () => {
  const many = await Promise.all([1, 2, 3].map(() => login(env)));
  assert.ok(many.every((m) => m.res.status === 303)); assert.equal((await as(env, owner, ME)).status, 200); assert.equal((await admin(env, owner)).people[0].allowed, null);
  await as(env, owner, ME, "DELETE");
});
test("the owner can't be blocked, removed or reset", async () => {
  for (const what of ["block", "reset"]) assert.equal((await as(env, owner, "/api/admin/people/owner", "POST", { do: what })).status, 404);
  await as(env, owner, "/api/admin/people/owner", "DELETE");
  assert.equal((await admin(env, owner)).people[0].owner, true); assert.deepEqual((await read(env, owner)).data.recent, ["AAPL"]);
});

test("a link works once, and not after it expires or is cancelled", async () => {
  const gone = async (token: string) => { assert.equal((await send(env, `/join/${token}`)).status, 410); assert.equal((await form(env, `/join/${token}`, { username: "late", password: RAVI })).status, 410); };
  // Used: nobody else gets in with it, not even with a guessed password
  assert.equal((await send(env, `/join/${raviInvite.token}`)).status, 410);
  for (const [username, password, status] of [["late", RAVI, 409], ["ravi.k", MEERA, 401]] as const) assert.equal((await form(env, `/join/${raviInvite.token}`, { username, password })).status, status);
  const cancelled = await invite(env, owner, "No one"); await as(env, owner, `/api/admin/invites/${cancelled.id}`, "DELETE"); await gone(cancelled.token);
  const old = await invite(env, owner, "Slow");
  for (let i = 0; i < 2; i++) assert.equal((await send(env, `/join/${old.token}`)).status, 200); // a message app's preview doesn't use it up
  table().prepare("UPDATE invites SET expires = ? WHERE id = ?").run(Date.now() - 1, old.id); await gone(old.token);
  for (const token of ["", "x", "0".repeat(64), "../login", "%00", "%ZZ"]) assert.notEqual((await form(env, `/join/${token}`, { username: "late", password: RAVI })).status, 303, token);
  assert.equal((await admin(env, owner)).people.length, 3);
});
test("a refused name or password doesn't use up the link", async () => {
  const { id, token } = await invite(env, owner, "Picky");
  const refused = async (username: string, password: string, status: number) => { const r = await join(env, token, username, password); assert.equal(r.res.status, status, `${username} / ${password}`); assert.equal(r.cookie, ""); assert.match(await r.res.text(), /role="alert"/); };
  for (const name of ["ab", "a b c", "-abc", "x".repeat(21), "аdmin", "ravi'--", "", "<b>bold"]) await refused(name, RAVI, 400);
  for (const pass of ["", "short", "aaaaaaaaaaaaaaaa", "picky12345", "x1y2".repeat(60)]) await refused("picky", pass, 400);
  for (const name of ["owner", "Admin", "RAVI.K", "meera"]) await refused(name, RAVI, 409);
  assert.equal((await send(env, `/join/${token}`)).status, 200);
  await as(env, owner, `/api/admin/invites/${id}`, "DELETE");
});
test("sent at the same moment, one link makes one account and one name goes to one person", async () => {
  const one = await invite(env, owner, "Twice"), pair = await Promise.all(["twin-a", "twin-b"].map((n) => join(env, one.token, n, RAVI)));
  assert.deepEqual(pair.map((p) => p.res.status).sort(), [303, 409]);
  const [a, b] = [await invite(env, owner, "A"), await invite(env, owner, "B")], wanted = await Promise.all([a, b].map((i) => join(env, i.token, "wanted", RAVI)));
  assert.deepEqual(wanted.map((p) => p.res.status).sort(), [303, 409]);
  const { people, invites } = await admin(env, owner);
  assert.deepEqual([people.length, people.filter((p: any) => p.username === "wanted").length, invites.length], [5, 1, 1]);
  for (const p of people.slice(3)) assert.equal((await as(env, owner, `/api/admin/people/${p.id}`, "DELETE")).status, 200);
  await as(env, owner, `/api/admin/invites/${invites[0].id}`, "DELETE");
});

test("blocking ends a person's logins at once, and removing deletes their lists", async () => {
  const sam = await join(env, (await invite(env, owner, "Sam")).token, "sam", MEERA), act = (what: string) => as(env, owner, `/api/admin/people/${sam.person}`, "POST", { do: what });
  await save(env, sam, "AMD");
  const reset: any = await (await act("reset")).json();
  assert.equal((await act("block")).status, 200);
  for (const path of ["/api/user", ME]) assert.equal((await as(env, sam, path)).status, 401, path);
  assert.match(await (await send(env, "/", { headers: { Cookie: sam.cookie } })).text(), /name="password"/);
  assert.equal((await send(env, `/join/${reset.token}`)).status, 410); // a link sent earlier is no way back in
  assert.equal((await act("reset")).status, 400);
  assert.equal((await login(env, "sam", MEERA)).res.status, 403); assert.equal((await login(env, "sam", "wrong wrong")).res.status, 401);
  assert.equal((await act("unblock")).status, 200);
  const back = await login(env, "sam", MEERA);
  assert.deepEqual((await read(env, back)).data.recent, ["AMD"]);
  assert.equal((await as(env, owner, `/api/admin/people/${sam.person}`, "DELETE")).status, 200);
  assert.equal((await as(env, back, "/api/user")).status, 401); assert.equal((await save(env, back, "BACK")).status, 401);
  assert.equal(env.dbs.get(`user:${sam.person}`)!.prepare("SELECT COUNT(*) AS n FROM saved").get()!.n, 0);
  assert.equal((await login(env, "sam", MEERA)).res.status, 401);
  assert.deepEqual((await read(env, ravi)).data.recent, ["TSLA"]);
});
test("a new-password link ends the old logins and the old password, and keeps the lists", async () => {
  const lee = await join(env, (await invite(env, owner, "Lee")).token, "lee", RAVI); await save(env, lee, "IBM");
  const ask = async (): Promise<any> => (await as(env, owner, `/api/admin/people/${lee.person}`, "POST", { do: "reset" })).json();
  const first = await ask(), second = await ask();
  assert.equal((await send(env, `/join/${first.token}`)).status, 410); // only the newest one works
  assert.match(await (await send(env, `/join/${second.token}`)).text(), /lee/);
  const after = await join(env, second.token, "meera", MEERA); // the name sent along is ignored
  assert.equal(after.person, lee.person); assert.equal((await devices(env, after)).username, "lee");
  assert.equal((await as(env, lee, ME)).status, 401); assert.equal((await login(env, "lee", RAVI)).res.status, 401);
  assert.deepEqual((await read(env, after)).data.recent, ["IBM"]); assert.equal((await as(env, meera, ME)).status, 200);
  await as(env, owner, `/api/admin/people/${lee.person}`, "DELETE");
});
test("changing the site's password ends the owner's logins and no one else's", async () => {
  const e = site({ APP_PASSWORD: "a completely new one" }, env.dbs), mine = table().prepare("SELECT * FROM sessions WHERE person = 'owner'").all();
  assert.equal((await as(e, owner, ME)).status, 401); assert.equal((await as(e, ravi, ME)).status, 200);
  assert.equal((await login(e, "owner", PASSWORD)).res.status, 401);
  // Put back what the check removed, so the other tests can go on.
  for (const row of mine as any[]) table().prepare(`INSERT OR IGNORE INTO sessions (${Object.keys(row).join()}) VALUES (${Object.keys(row).map(() => "?").join()})`).run(...(Object.values(row) as any[]));
  assert.equal((await as(env, owner, ME)).status, 200);
});
test("a login ends after 30 days", async () => {
  const { id } = (await devices(env, meera)).devices.find((d: any) => d.current), { expires }: any = table().prepare("SELECT expires FROM sessions WHERE id = ?").get(id);
  assert.ok(Math.abs(expires - Date.now() - 30 * 864e5) < 6e4);
  const set = (t: number) => table().prepare("UPDATE sessions SET expires = ? WHERE id = ?").run(t, id);
  set(Date.now() - 1); assert.equal((await as(env, meera, "/api/user")).status, 401);
  set(expires); assert.equal((await as(env, meera, "/api/user")).status, 200);
});
test("the owner can choose another username, and 'owner' keeps working", async () => {
  const name = (username: string) => as(env, owner, "/api/admin", "PATCH", { username });
  assert.equal((await name("meera")).status, 409); assert.equal((await name("x")).status, 400); assert.equal((await name("Boss")).status, 200);
  for (const n of ["boss", "owner"]) assert.equal((await login(env, n)).person, "owner", n);
  const sly = await invite(env, owner, "Sly");
  assert.equal((await join(env, sly.token, "owner", RAVI)).res.status, 409);
  await as(env, owner, `/api/admin/invites/${sly.id}`, "DELETE"); assert.equal((await name("owner")).status, 200); await as(env, owner, ME, "DELETE");
});

test("stored accounts hold no password, link or login that could be used", () => {
  const all = table().prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => JSON.stringify(table().prepare(`SELECT * FROM ${t.name}`).all())).join();
  for (const secret of [PASSWORD, RAVI, MEERA, raviInvite.token, ...[owner, ravi, meera].map((p) => p.cookie.match(/session=(\w+)/)![1])]) assert.ok(!all.includes(secret));
  const rows = table().prepare("SELECT salt, hash FROM people WHERE id != 'owner'").all() as any[];
  assert.ok(rows.length >= 2); assert.equal(new Set(rows.map((r) => r.salt)).size, rows.length); assert.ok(rows.every((r) => /^[0-9a-f]{64}$/.test(r.hash)));
});
test("guessing is limited for each account and address, also when many are sent at once", async () => {
  const from = (ip: string) => ({ "CF-Connecting-IP": ip }), guess = (i: number) => login(env, "owner", `guess number ${i}`, from("203.0.113.9"));
  const many = await Promise.all(Array.from({ length: 24 }, (_, i) => guess(i)));
  assert.deepEqual([401, 429].map((s) => many.filter((m) => m.res.status === s).length), [20, 4]);
  assert.equal((await login(env, "owner", PASSWORD, from("203.0.113.9"))).res.status, 429);
  assert.equal((await login(env, "owner", PASSWORD, from("203.0.113.10"))).res.status, 303);
  assert.equal((await login(env, "meera", MEERA, from("203.0.113.9"))).res.status, 303); // others at the same address can still get in
  table().prepare("UPDATE misses SET at = at - 3700000").run();
  assert.equal((await login(env, "owner", PASSWORD, from("203.0.113.9"))).res.status, 303);
  // Logging in to an account of one's own must not wipe out the wrong guesses made at another.
  for (let i = 0; i < 10; i++) await login(env, "owner", "guess", from("203.0.113.11"));
  assert.equal((await login(env, "owner", PASSWORD, from("203.0.113.11"))).res.status, 303);
  const rest = await Promise.all(Array.from({ length: 12 }, () => login(env, "owner", "guess", from("203.0.113.11"))));
  assert.equal(rest.filter((r) => r.res.status === 401).length, 10, "guesses before a good login still count");
  // Trying many names, or many addresses of one range, runs into a higher limit. Noted directly, because guessing is slow.
  const note = table().prepare("INSERT INTO misses (who, wide, at) VALUES (?, ?, ?)"), wide = { "CF-Connecting-IP": "2001:db8:7:ffff::1" };
  for (let i = 0; i < 99; i++) note.run(`2001:db8:7:${i}|name${i}`, "2001:db8:7", Date.now());
  assert.equal((await login(env, "owner", "guess", wide)).res.status, 401);
  assert.equal((await login(env, "owner", PASSWORD, wide)).res.status, 429);
  assert.equal((await login(env, "owner", PASSWORD, { "CF-Connecting-IP": "2001:db8:8::1" })).res.status, 303);
  const [name, pass] = await Promise.all(["nobody", "owner"].map(async (n) => (await (await login(env, n, "nope nope")).res.text()).replace(/nonce[^>]*>|value="[^"]*"/g, "")));
  assert.equal(name, pass); // a wrong name and a wrong password look the same
});
test("a login with the old password at the moment of a reset doesn't last", async () => {
  const e = site(), boss = await login(e), guest = await join(e, (await invite(e, boss, "Guest")).token, "guest", RAVI);
  for (const [i, wait] of [0, 2, 5].entries()) {
    const link: any = await (await as(e, boss, `/api/admin/people/${guest.person}`, "POST", { do: "reset" })).json();
    const [fresh] = await Promise.all([join(e, link.token, "", `${MEERA} ${i}`), new Promise((r) => setTimeout(r, wait)).then(() => login(e, "guest", i ? `${MEERA} ${i - 1}` : RAVI))]);
    assert.equal(fresh.res.status, 303);
    assert.deepEqual((await devices(e, fresh)).devices.map((d: any) => d.current), [true]);
  }
});
test("an answer lost on a bad connection doesn't leave anyone stuck", async () => {
  const e = site(), boss = await login(e), { token } = await invite(e, boss, "Guest"), quick = { Accept: "application/json" };
  await form(e, `/join/${token}`, { username: "guest", password: RAVI }); // the account exists, but the browser never hears of it
  const page = await send(e, `/join/${token}`), text = await page.text();
  assert.equal(page.status, 410); assert.match(text, /already used\. Log in/); assert.match(text, /action="\/login"/); assert.doesNotMatch(text, /value="guest"/);
  const second = await form(e, `/join/${token}`, { username: "guest", password: RAVI }, quick), me = await arrive(e, kept(second));
  assert.equal(second.status, 200); assert.deepEqual(await second.json(), { to: "/" });
  assert.equal((await devices(e, me)).devices.length, 1); // the lost login doesn't take up the one place
  assert.equal((await send(e, `/join/${token}`, { headers: { Cookie: me.cookie } })).headers.get("Location"), "/");
  // Now that the device is in use, the used link gets nobody else in, even with the password
  assert.equal((await form(e, `/join/${token}`, { username: "guest", password: RAVI }, quick)).status, 409);
  const wrong = await form(e, `/join/${token}`, { username: "guest", password: MEERA }, quick);
  assert.equal(wrong.status, 401); assert.match(((await wrong.json()) as any).error, /Wrong username or password/); assert.equal(wrong.headers.getSetCookie().length, 0);
  assert.equal((await devices(e, me)).devices.length, 1);
  // The same for an ordinary login
  await send(e, "/logout", { method: "POST", headers: { Cookie: me.cookie } });
  const lost = kept(await form(e, "/login", { username: "guest", password: RAVI }));
  const again = await login(e, "guest", RAVI);
  assert.equal(again.res.status, 303); assert.equal((await devices(e, again)).devices.length, 1); assert.equal((await login(e, "guest", RAVI)).res.status, 409);
  assert.equal((await as(e, lost, "/api/user")).status, 401); // the one that was replaced opens nothing
  // A removed person's link is dead
  await as(e, boss, `/api/admin/people/${again.person}`, "DELETE");
  assert.equal((await form(e, `/join/${token}`, { username: "guest", password: RAVI }, quick)).status, 410);
});
test("text people type can't become code or extra headers", async () => {
  const evil = `<script>alert(1)</script>"'\r\nSet-Cookie: x=1`, made = await invite(env, owner, evil), page = await send(env, `/join/${made.token}`), text = await page.text();
  assert.equal(page.status, 200); assert.doesNotMatch(text, FOREIGN); assert.match(page.headers.get("Content-Security-Policy")!, /script-src 'self'/);
  assert.equal(page.headers.get("Cache-Control"), "no-store"); assert.equal(page.headers.getSetCookie().length, 0);
  for (const answer of [await form(env, `/join/${made.token}`, { username: evil, password: RAVI }), await form(env, "/login", { username: evil, password: evil, next: evil })]) {
    assert.ok(answer.status === 400 || answer.status === 401); assert.doesNotMatch(await answer.text(), FOREIGN); assert.equal(answer.headers.getSetCookie().length, 0);
  }
  const id = (await devices(env, ravi)).devices.find((d: any) => d.current).id;
  await as(env, ravi, `${ME}/${id}`, "PATCH", { name: `a\u0000\u202e${evil}` });
  const answer = await as(env, ravi, ME), { name } = ((await answer.json()) as any).devices.find((d: any) => d.id === id);
  assert.match(answer.headers.get("Content-Type")!, /json/); assert.equal(answer.headers.get("X-Content-Type-Options"), "nosniff"); assert.ok(name); assert.doesNotMatch(name, /[\u0000-\u001f\u202e]/); assert.ok(name.length <= 40);
  await as(env, owner, `/api/admin/invites/${made.id}`, "DELETE");
});
test("other websites can't log someone in or out, and odd requests get a clear answer", async () => {
  const other = { "Sec-Fetch-Site": "cross-site", Origin: "https://evil.test" };
  assert.equal((await form(env, "/login", { username: "owner", password: PASSWORD }, other)).status, 403);
  assert.equal((await form(env, `/join/${raviInvite.token}`, { username: "abc", password: RAVI }, other)).status, 403);
  for (const [path, method] of [[ME, "DELETE"], [`${ME}/x`, "PATCH"], ["/logout", "POST"]]) assert.equal((await as(env, ravi, path, method, undefined, other)).status, 403, path);
  assert.equal((await as(env, ravi, ME)).status, 200);
  for (const body of ["", "{", "null", "[]", "5", `"x"`, `{"label":{"a":1}}`, `{"label":" "}`]) assert.equal((await as(env, owner, "/api/admin/invites", "POST", body)).status, 400, body);
  for (const [path, method] of [["/api/admin/people/nobody", "POST"], ["/api/admin/x/y/z", "GET"], [`${ME}/a/b`, "DELETE"]]) assert.ok([400, 404, 405].includes((await as(env, owner, path, method, method === "GET" ? undefined : { do: "block" })).status), path);
  assert.ok([400, 404].includes((await as(env, owner, `/api/admin/people/${ravi.person}`, "POST", { do: "explode" })).status));
  // The account store's own address can't be reached from outside.
  for (const path of ["/accounts", "/api/accounts", "/user"]) assert.doesNotMatch(await (await as(env, ravi, path, "POST", { what: "people" })).text(), /username/);
});

test("devices get a name a person recognises, and a rough place", () => {
  const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36", phone = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
  for (const [ua, name] of [[CHROME, "Chrome on Android"], [mac, "Chrome on Mac"], [`${mac} Edg/147.0.0.0`, "Edge on Mac"], [`${mac} OPR/120.0.0.0`, "Opera on Mac"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15", "Safari on Mac"], [`${phone} Version/26.1 Mobile/15E148 Safari/604.1`, "Safari on iPhone"], [`${phone} CriOS/147.0.0.0 Mobile/15E148 Safari/604.1`, "Chrome on iPhone"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:148.0) Gecko/20100101 Firefox/148.0", "Firefox on Windows"], ["Mozilla/5.0 (Linux; Android 16; SM-S931B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36", "Samsung Internet on Android"],
    ["Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36", "Chrome on Chromebook"], ["curl/8.7.1", "Unknown device"], ["", "Unknown device"]]) assert.equal(deviceOf(ua), name, ua);
  assert.equal(deviceOf(null), "Unknown device");
  const at = (cf?: object) => placeOf(Object.assign(new Request("https://x.test"), { cf }) as Request);
  assert.deepEqual([at({ city: "Delhi", country: "IN" }), at({ country: "US" }), at({ country: "T1" }), at({}), at()], ["Delhi, India", "United States", "", "", ""]);
});
test("addresses of one home count together", () => {
  const at = (ip: string) => addressOf(new Request("https://x.test", { headers: { "CF-Connecting-IP": ip } }));
  assert.equal(at("203.0.113.9"), "203.0.113.9"); assert.equal(addressOf(new Request("https://x.test")), "local");
  assert.equal(at("2001:db8:1:2:aaaa::1"), at("2001:0DB8:0001:0002:ffff:1:2:3")); assert.notEqual(at("2001:db8:1:2::1"), at("2001:db8:1:3::1"));
  assert.equal(at("2001:db8::1"), at("2001:db8:0:0:5::9")); assert.notEqual(at("::1"), at("2001:db8::1"));
});
