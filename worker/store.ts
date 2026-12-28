// Saved data, so the laptop and phone share watchlists and screens. Each person has their own store, one more holds
// the accounts, and another keeps parsed SEC filings,
// because reading them again for every visit would be slow and waste requests.
import { Accounts } from "./accounts.ts";
import type { Range } from "../shared/types.ts";
import { Plain } from "./http.ts";
import { candles, type Env } from "./market.ts";
import { filings, insiders, type Keep } from "./sec.ts";

export const MAX_BYTES = 500_000;
type Rows = { toArray(): any[] };
type Ctx = { storage: { sql: { exec(query: string, ...values: unknown[]): Rows } } };

// ---- Checking what a browser sends before it is stored
type Check = (v: any) => boolean;
const text = (max: number): Check => (v) => typeof v === "string" && v.length <= max;
const num: Check = (v) => typeof v === "number" && Number.isFinite(v);
const maybe = (c: Check): Check => (v) => v === null || c(v);
const opt = (c: Check): Check => (v) => v === undefined || c(v);
const list = (c: Check, max: number): Check => (v) => Array.isArray(v) && v.length <= max && v.every(c);
const plain: Check = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const shape = (parts: Record<string, Check>): Check => (v) => plain(v) && Object.entries(parts).every(([k, c]) => c(v[k]));
const ticker: Check = (v) => typeof v === "string" && /^[A-Z0-9^][A-Z0-9.^=-]{0,11}$/.test(v);
const oneOf = (...all: unknown[]): Check => (v) => all.includes(v);
const id = text(64), iso: Check = (v) => typeof v === "string" && /^(\d{4}-\d\d-\d\d)?$/.test(v);
const years: Check = (v) => Number.isInteger(v) && v >= 0 && v <= 50;
const FILTERS: Record<string, Check> = {
  range: shape({ id, min: maybe(num), max: maybe(num) }),
  text: shape({ id: oneOf("sector", "industry", "country", "exchange"), any: list(text(200), 1000) }),
  years: shape({ id, test: oneOf("above", "below", "grew", "fell"), than: maybe(num), atLeast: years, of: years }),
};
const filter: Check = (v) => plain(v) && Object.hasOwn(FILTERS, v.type) && FILTERS[v.type](v);
const user = shape({
  version: oneOf(1), updatedAt: num,
  watchlists: list(shape({ id, name: text(200), symbols: list(ticker, 5000) }), 200),
  screens: list(shape({ id, name: text(200), note: opt(text(5000)), filters: list(filter, 100), columns: opt(list(text(64), 200)), sort: opt(shape({ id, desc: oneOf(true, false) })), createdAt: num }), 500),
  notes: (v) => plain(v) && Object.entries(v).every(([k, n]) => ticker(k) && text(50_000)(n)),
  holdings: list(shape({ id, symbol: ticker, shares: num, cost: maybe(num), date: opt(iso) }), 5000),
  alerts: list(shape({ id, symbol: ticker, above: maybe(num), below: maybe(num) }), 2000),
  recent: list(ticker, 100),
  settings: shape({ theme: oneOf("system", "light", "dark"), columns: opt(list(text(64), 200)) }),
});
/** No odd keys and no deep nesting, including in fields added after this was written. */
const safe = (v: any, depth = 0): boolean => typeof v !== "object" || v === null || (depth < 10 && Object.entries(v).every(([k, x]) => !["__proto__", "constructor", "prototype"].includes(k) && safe(x, depth + 1)));
export const validUser: Check = (v) => user(v) && safe(v);

const reply = (body: unknown, status = 200) => Response.json(body, { status });
export class Store {
  sql: Ctx["storage"]["sql"]; env: Env; keep: Keep; accounts?: Accounts;
  constructor(ctx: Ctx, env: Env) {
    this.env = env;
    const sql = this.sql = ctx.storage.sql;
    sql.exec("CREATE TABLE IF NOT EXISTS saved (id INTEGER PRIMARY KEY CHECK (id = 1), updatedAt INTEGER NOT NULL, value TEXT NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS kept (key TEXT PRIMARY KEY, until INTEGER NOT NULL, value TEXT NOT NULL)");
    sql.exec("DELETE FROM kept WHERE until < ?", Date.now());
    this.keep = {
      get: (key) => { const row = sql.exec("SELECT value FROM kept WHERE key = ? AND until > ?", key, Date.now()).toArray()[0]; return row && JSON.parse(row.value); },
      set: (key, value, seconds) => { sql.exec("INSERT OR REPLACE INTO kept (key, until, value) VALUES (?, ?, ?)", key, Date.now() + seconds * 1000, JSON.stringify(value)); },
    };
  }
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url), ask = url.searchParams, cik = Number(ask.get("cik")), contact = this.env.SEC_CONTACT ?? "";
    try {
      switch (url.pathname) {
        case "/user":
          if (request.method === "DELETE") { this.sql.exec("DELETE FROM saved"); return reply({}); }
          return request.method === "PUT" ? this.save(await request.text()) : reply(this.saved());
        case "/accounts": {
          const { what, args } = await request.json() as { what: string; args: Record<string, unknown> };
          const { status, body } = await (this.accounts ??= new Accounts(this.sql, this.env.APP_PASSWORD!)).handle(what, args);
          return reply(body, status);
        }
        case "/filings": return reply(await filings(cik, contact, this.keep));
        case "/insiders": return reply(await insiders(cik, contact, this.keep));
        case "/candles": return reply(await candles(ask.get("symbol")!, "1d", ask.get("range") as Range));
      }
      return reply({ error: "Not found" }, 404);
    } catch (e) {
      // Errors lose their type on the way back, so send the safe message as an answer.
      return reply({ error: e instanceof Plain ? e.message : "unexpected problem" }, 502);
    }
  }
  saved() {
    const row = this.sql.exec("SELECT updatedAt, value FROM saved").toArray()[0];
    return { updatedAt: row ? Number(row.updatedAt) : 0, data: row ? JSON.parse(row.value) : null };
  }
  /** Saves only if nothing changed since the sender last looked. Otherwise sends back what is there, to be combined. */
  save(body: string): Response {
    let sent: any;
    try { sent = JSON.parse(body); } catch { return reply({ error: "That isn't valid data." }, 400); }
    if (!plain(sent) || !num(sent.base) || !validUser(sent.data)) return reply({ error: "Some of the saved data isn't in the expected form." }, 400);
    const now = this.saved();
    if (now.updatedAt !== sent.base) return reply({ error: "Changed on another device.", ...now }, 409);
    const updatedAt = Math.max(Date.now(), now.updatedAt + 1);
    this.sql.exec("INSERT OR REPLACE INTO saved (id, updatedAt, value) VALUES (1, ?, ?)", updatedAt, JSON.stringify(sent.data));
    return reply({ updatedAt });
  }
}
