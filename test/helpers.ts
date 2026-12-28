// A whole site in memory: the Worker with its stores on Node's own SQLite.
import { DatabaseSync } from "node:sqlite";
import worker, { Store } from "../worker/index.ts";
import type { Env } from "../worker/market.ts";

export const PASSWORD = "test-value-of-the-owner";
export type Site = Env & { dbs: Map<string, DatabaseSync> };
/** Pass `dbs` of an earlier site to start again with the same stored data, for example under another password. */
export function site(part: Partial<Env> = {}, dbs = new Map<string, DatabaseSync>()): Site {
  const stores = new Map<string, Store>();
  const env = { APP_PASSWORD: PASSWORD, ASSETS: { fetch: async () => new Response("<html>", { headers: { "Content-Type": "text/html" } }) }, dbs, ...part } as Site;
  const open = (name: string) => {
    const db = dbs.get(name) ?? new DatabaseSync(":memory:");
    dbs.set(name, db);
    const exec = (q: string, ...v: unknown[]) => { const s = db.prepare(q), rows = /^\s*SELECT|RETURNING/i.test(q) ? s.all(...(v as any[])) : (s.run(...(v as any[])), []); return { toArray: () => rows }; };
    return new Store({ storage: { sql: { exec } } }, env);
  };
  env.STORE = {
    idFromName: (name) => name,
    get: (name) => ({ fetch: async (url, init) => { if (!stores.has(name)) stores.set(name, open(name)); return stores.get(name)!.fetch(new Request(url, init)); } }),
  };
  return env;
}

export const send = (env: Env, path: string, init: RequestInit & { cf?: object } = {}) => {
  const request = new Request(`https://x.test${path}`, init);
  if (init.cf) Object.defineProperty(request, "cf", { value: init.cf });
  return worker.fetch(request, env);
};
export const form = (env: Env, path: string, fields: Record<string, string>, headers: Record<string, string> = {}, cf?: object) => send(env, path, { method: "POST", body: new URLSearchParams(fields), headers, cf });

export type Login = { cookie: string; person: string; res: Response };
/** What a browser would send back after this answer. */
export function kept(res: Response): Login {
  const cookies = res.headers.getSetCookie().map((c) => c.split(";")[0]);
  return { cookie: cookies.join("; "), person: cookies.find((c) => c.startsWith("who="))?.slice(4) ?? "", res };
}
/** A browser opens a page right after logging in. Until it does, the server takes the answer for lost. */
export const arrive = async (env: Env, me: Login): Promise<Login> => { if (me.cookie) await send(env, "/", { headers: { Cookie: me.cookie } }); return me; };
export const login = async (env: Env, username = "owner", password = PASSWORD, headers: Record<string, string> = {}) => arrive(env, kept(await form(env, "/login", { username, password }, headers)));

/** A request the app itself makes while this person is logged in. */
export const as = (env: Env, me: Login, path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) => send(env, path, {
  method, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  headers: { Cookie: me.cookie, "Sec-Fetch-Site": "same-origin", "X-Person": me.person, ...headers },
});
