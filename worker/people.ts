// The Worker's side of accounts: who is asking, and what they may see and change about logins.
import { OWNER, SESSION_DAYS } from "./accounts.ts";
import type { Answer } from "./api.ts";
import { loginCookies, tokenIn } from "./auth.ts";
import type { Env } from "./market.ts";
import { addressOf, deviceOf, placeOf } from "./visitor.ts";

export type Me = { person: string; session: string };
type Reply = { status: number; body: any };
const store = (env: Env, name: string) => env.STORE!.get(env.STORE!.idFromName(name));
/** The owner's lists are where they were before there were accounts. */
export const listsOf = (person: string) => (person === OWNER ? "user" : `user:${person}`);

async function accounts(env: Env, what: string, args: Record<string, unknown>): Promise<Reply> {
  const res = await store(env, "accounts").fetch("https://store/accounts", { method: "POST", body: JSON.stringify({ what, args }) });
  return { status: res.status, body: await res.json() };
}
const visitor = (request: Request) => ({ device: deviceOf(request.headers.get("User-Agent")), place: placeOf(request) });

// Pages ask for prices every few seconds. Remembering the answer for a moment saves asking about the login each time,
// so a device that is logged out elsewhere can still load prices for up to this long, but never lists or accounts.
const REMEMBER = 20_000;
const known = new Map<string, { until: number; me: Me }>();
export async function whoIs(request: Request, env: Env, fresh: boolean): Promise<Me | null> {
  const token = tokenIn(request.headers.get("Cookie"));
  if (!token) return null;
  const hit = known.get(token);
  if (!fresh && hit && hit.until > Date.now()) return hit.me;
  known.delete(token);
  const { status, body } = await accounts(env, "check", { token, place: placeOf(request) });
  if (status === 401) return null;
  if (status !== 200) throw new Error("login check failed");
  if (known.size > 200) known.clear();
  known.set(token, { until: Date.now() + REMEMBER, me: body });
  return body;
}

export async function leave(request: Request, env: Env) {
  const token = tokenIn(request.headers.get("Cookie"));
  if (!token) return;
  known.delete(token);
  await accounts(env, "logout", { token });
}
type Entered = { cookies?: string[]; status: number; error?: string };
/** Logs in, or uses up an invitation. A login this browser already had ends, so it doesn't stay on the list of devices. */
async function enter(request: Request, env: Env, what: "login" | "accept", args: Record<string, unknown>): Promise<Entered> {
  const before = tokenIn(request.headers.get("Cookie"));
  const { status, body } = await accounts(env, what, { ...args, ...visitor(request), before });
  if (status !== 200) return { status, error: body.error };
  if (before) known.delete(before);
  return { status, cookies: loginCookies(body.token, body.person, SESSION_DAYS) };
}
export const logIn = (request: Request, env: Env, username: string, password: string) => enter(request, env, "login", { username, password, who: addressOf(request) });
export const accept = (request: Request, env: Env, token: string, username: string, password: string) => enter(request, env, "accept", { token, username, password, who: addressOf(request) });
/** What a link is for, or why it no longer works. */
export const invited = async (env: Env, token: string): Promise<{ label: string; username: string | null } | "used" | "gone"> => {
  const { status, body } = await accounts(env, "invited", { token });
  return status === 200 ? body : status === 409 ? "used" : "gone";
};

const bad = (error: string, status = 400): Answer => ({ body: { error }, status });
/** /api/devices for everyone, and /api/admin for the owner. */
export async function peopleApi(request: Request, url: URL, env: Env, me: Me): Promise<Answer> {
  const [, , area, ...path] = url.pathname.split("/"), way = `${request.method} ${path.length}`, id = path.at(-1) ?? "";
  const text = request.method === "GET" || request.method === "DELETE" ? "" : await request.text();
  let sent: any = {};
  if (text.length > 2000) return bad("That's too long.", 413);
  try { sent = (text && JSON.parse(text)) || {}; } catch { return bad("That isn't valid data."); }
  const ask = (what: string, args: Record<string, unknown> = {}): Promise<Answer> => accounts(env, what, { ...args, person: me.person, session: me.session });

  if (area === "devices") switch (way) {
    case "GET 0": return ask("devices");
    case "DELETE 0": return ask("dropOthers");
    case "PATCH 1": return ask("nameDevice", { id, name: sent.name });
    case "DELETE 1": return ask("dropDevice", { id });
    default: return bad("Not found", 404);
  }
  if (me.person !== OWNER) return bad("Only the person who runs this site can do this.", 403);
  switch (`${way} ${path.length > 1 ? path[0] : ""}`.trim()) {
    case "GET 0": return ask("people");
    case "PATCH 0": return ask("rename", { username: sent.username });
    case "POST 1": return id === "invites" ? ask("makeInvite", { label: sent.label }) : bad("Not found", 404);
    case "DELETE 2 invites": return ask("dropInvite", { id });
    case "DELETE 2 devices": return ask("dropAnyDevice", { id });
    case "POST 2 people":
      if (sent.do === "reset") return ask("resetLink", { id });
      if (sent.do === "block" || sent.do === "unblock") return ask("block", { id, on: sent.do === "block" });
      return bad("Not found", 404);
    case "PATCH 2 people": return ask("allow", { id, allowed: sent.allowed });
    case "DELETE 2 people": {
      // Shut out first, then delete the lists, then the account. If a step fails, the person is still listed and it can be tried again.
      const shut = await ask("block", { id, on: true });
      if (shut.status !== 200) return shut;
      const gone = await store(env, listsOf(id)).fetch("https://store/user", { method: "DELETE" });
      return gone.ok ? ask("remove", { id }) : bad("Their lists couldn't be deleted. The account is blocked. Try again.", 502);
    }
    default: return bad("Not found", 404);
  }
}
