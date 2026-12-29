import { SESSION_DAYS } from "./accounts.ts";
import { clearedCookies, sameSite, whoCookie, whoIn } from "./auth.ts";
import { joinPage, loginPage, notePage } from "./login-page.ts";
import { api } from "./api.ts";
import type { Env } from "./market.ts";
import { accept, invited, leave, logIn, peopleApi, whoIs, type Me } from "./people.ts";
import { addressOf } from "./visitor.ts";
export { Store } from "./store.ts";

const PRIVATE = {
  "Cache-Control": "no-store", "X-Robots-Tag": "noindex", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin",
};
/** Only our own scripts run, and the page can only talk to our own server. Pictures in news may come from elsewhere. */
const policy = (style: string) => `default-src 'none'; script-src 'self'; style-src ${style}; img-src 'self' https: data:; connect-src 'self'; font-src 'self'; manifest-src 'self'; worker-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`;
const html = (body: string, status = 200) => new Response(body, { status, headers: { ...PRIVATE, "Content-Type": "text/html; charset=utf-8" } });
/** A page of the Worker's own, whose styles are allowed by a number used once. */
const page = (make: (nonce: string) => string, status = 200) => {
  const nonce = crypto.randomUUID(), res = html(make(nonce), status);
  res.headers.set("Content-Security-Policy", policy(`'nonce-${nonce}'`));
  return res;
};
const login = (next: string, message = "", status = 200, username = "") => page((nonce) => loginPage({ nonce, next, message, username }), status);
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: PRIVATE });
const go = (to: string, cookies: string[] = []) => {
  const res = new Response(null, { status: 303, headers: { ...PRIVATE, Location: to } });
  for (const c of cookies) res.headers.append("Set-Cookie", c);
  return res;
};

/** Where to go after logging in: a page of this app, never another website. */
function pageOf(text: string, url: URL): string {
  try {
    const to = new URL(text, url), path = to.pathname + to.search;
    return to.origin !== url.origin || path.startsWith("//") || /^\/(login|logout|join|api|data|assets)(\/|$)/.test(to.pathname) ? "/" : path;
  } catch { return "/"; }
}

// Needed before login so the phone can install the app and show its icon.
const OPEN = new Set(["/enter.js", "/sw.js", "/manifest.webmanifest", "/icon.svg", "/icon-192.png", "/icon-512.png"]);

const TOO_MANY = "Too many attempts. Wait a minute and try again.";
/** The forms' own script asks for a short answer, which it can ask for again if the connection drops. Without it the form works as usual. */
const short = (request: Request) => request.headers.get("Accept") === "application/json";
const entered = (request: Request, to: string, cookies: string[]) => {
  if (!short(request)) return go(to, cookies);
  const res = json({ to });
  for (const c of cookies) res.headers.append("Set-Cookie", c);
  return res;
};
const tooMany = async (request: Request, env: Env) => !!env.LOGIN_LIMIT && !(await env.LOGIN_LIMIT.limit({ key: addressOf(request) })).success;

/** The page behind an invitation, or behind a link for a new password. */
async function join(request: Request, env: Env, token: string): Promise<Response> {
  const link = /^[0-9a-f]{64}$/.test(token) ? await invited(env, token) : "gone", post = request.method === "POST";
  if (link === "used" && !post) return await whoIs(request, env, true) ? go("/") : login("/", "This link was already used. Log in with the username and password you chose.", 410);
  if (link === "gone") return post && short(request) ? json({ error: "This link has expired or was already used. Ask for a new one." }, 410) : page((nonce) => notePage({ nonce, title: "This link doesn't work any more", text: "It has expired or was already used. Ask the person who sent it for a new one." }), 410);
  const form = (message = "", status = 200, typed = "") => post && short(request) ? json({ error: message }, status) : link === "used" ? login("/", message, status, typed) : page((nonce) => joinPage({ nonce, token, ...link, message, typed }), status);
  if (!post) return form();
  const sent = await request.formData().catch(() => new FormData()), username = String(sent.get("username") ?? "");
  if (await tooMany(request, env)) return form(TOO_MANY, 429, username);
  const { cookies, status, error } = await accept(request, env, token, username, String(sent.get("password") ?? ""));
  return cookies ? entered(request, "/", cookies) : form(error, status, username);
}

const YEARS_2 = "max-age=63072000";

async function answer(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url), path = url.pathname;
  if (OPEN.has(path)) {
    const file = await env.ASSETS.fetch(request);
    if (!/\.(svg|png)$/.test(path)) return file;
    // Browsers ask for the icon again on every page.
    const out = new Response(file.body, file); out.headers.set("Cache-Control", "public, max-age=86400");
    return out;
  }
  // Price data is for personal use only, so nothing else is served without a login.
  if (!env.APP_PASSWORD || !env.STORE) return html(`${env.APP_PASSWORD ? "STORE" : "APP_PASSWORD"} is not set.`, 503);

  if (request.method !== "GET" && request.method !== "HEAD" && !sameSite(request, url)) return json({ error: "Not allowed from another website" }, 403);
  if (path === "/login" && request.method === "POST") {
    const form = await request.formData().catch(() => new FormData()), next = pageOf(String(form.get("next") ?? "/"), url);
    const username = String(form.get("username") ?? ""), no = (error = "", status = 401) => short(request) ? json({ error }, status) : login(next, error, status, username);
    if (await tooMany(request, env)) return no(TOO_MANY, 429);
    const { cookies, status, error } = await logIn(request, env, username, String(form.get("password") ?? ""));
    return cookies ? entered(request, next, cookies) : no(error, status);
  }
  if (path.startsWith("/join/")) return join(request, env, path.slice(6));
  const quick = path.startsWith("/data/") || path.startsWith("/assets/") || (path.startsWith("/api/") && !/^\/api\/(user|devices|admin)(\/|$)/.test(path));
  const me: Me | null = await whoIs(request, env, !quick);
  if (!me) {
    return path.startsWith("/api/") || path.startsWith("/data/") ? json({ error: "Log in first" }, 401) : login(pageOf(path + url.search, url));
  }
  if (path === "/logout" && request.method === "POST") {
    await leave(request, env);
    const out = go("/", clearedCookies);
    // Pages and prices the browser kept to load faster go too.
    out.headers.set("Clear-Site-Data", '"cache"');
    return out;
  }
  // Left in the address bar after a wrong password.
  if (path === "/login" || path === "/logout") return go("/");

  if (path.startsWith("/api/")) {
    const { body, ready, status } = await (/^\/api\/(devices|admin)(\/|$)/.test(path) ? peopleApi(request, url, env, me) : api(request, url, env, me));
    return ready === undefined ? json(body, status) : new Response(ready, { status, headers: { ...PRIVATE, "Content-Type": "application/json" } });
  }

  const res = await env.ASSETS.fetch(request);
  // A missing data file would otherwise come back as the app's own page.
  if (path.startsWith("/data/") && !res.headers.get("Content-Type")?.includes("json")) return json({ error: "Not found" }, 404);
  // The same for a file of an older version. Kept for a year as a script, that page would leave the app blank.
  if (path.startsWith("/assets/") && res.headers.get("Content-Type")?.includes("html")) return new Response("Not found", { status: 404, headers: PRIVATE });
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(PRIVATE)) if (k !== "Cache-Control") out.headers.set(k, v);
  out.headers.set("Cache-Control", path.startsWith("/assets/") ? "private, max-age=31536000, immutable" : "private, no-cache");
  // The page reads this to open the right person's lists. Set again if it got lost or was changed.
  if (!quick && whoIn(request.headers.get("Cookie")) !== me.person) out.headers.append("Set-Cookie", whoCookie(me.person, SESSION_DAYS));
  if (out.headers.get("Content-Type")?.includes("html")) { out.headers.set("Content-Security-Policy", policy("'self'")); out.headers.set("X-App", "1"); } // sw.js tells the app from the login page by this
  return out;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // Without an answer about the login nothing is shown, but nobody is logged out either.
    const res = await answer(request, env).catch((e) => (console.error(e), new URL(request.url).pathname.startsWith("/api/") ? json({ error: "Deep Screener has a problem. Try again in a moment." }, 503) : html("Deep Screener has a problem. Try again in a moment.", 503)));
    if (new URL(request.url).protocol !== "https:") return res;
    const out = new Response(res.body, res);
    out.headers.set("Strict-Transport-Security", YEARS_2);
    return out;
  },
};
