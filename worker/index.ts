import { clearedCookie, isLoggedIn, passwordMatches, sameSite, sessionCookie } from "./auth.ts";
import { loginPage } from "./login-page.ts";
import { api } from "./api.ts";
import type { Env } from "./market.ts";
export { Store } from "./store.ts";

const PRIVATE = {
  "Cache-Control": "no-store", "X-Robots-Tag": "noindex", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin",
};
/** Only our own scripts run, and the page can only talk to our own server. Pictures in news may come from elsewhere. */
const policy = (style: string) => `default-src 'none'; script-src 'self'; style-src ${style}; img-src 'self' https: data:; connect-src 'self'; font-src 'self'; manifest-src 'self'; worker-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`;
const html = (body: string, status = 200) => new Response(body, { status, headers: { ...PRIVATE, "Content-Type": "text/html; charset=utf-8" } });
const login = (next: string, message = "", status = 200) => {
  const nonce = crypto.randomUUID(), res = html(loginPage(message, nonce, next), status);
  res.headers.set("Content-Security-Policy", policy(`'nonce-${nonce}'`));
  return res;
};
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: PRIVATE });
const go = (to: string, cookie: string) => new Response(null, { status: 303, headers: { ...PRIVATE, Location: to, "Set-Cookie": cookie } });

/** Where to go after logging in: a page of this app, never another website. */
function pageOf(text: string, url: URL): string {
  try {
    const to = new URL(text, url), path = to.pathname + to.search;
    return to.origin !== url.origin || path.startsWith("//") || /^\/(login|logout|api|data|assets)(\/|$)/.test(to.pathname) ? "/" : path;
  } catch { return "/"; }
}

// Needed before login so the phone can install the app and show its icon.
const OPEN = new Set(["/manifest.webmanifest", "/icon.svg", "/icon-192.png", "/icon-512.png"]);

const YEARS_2 = "max-age=63072000";

async function answer(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url), path = url.pathname;
  if (OPEN.has(path)) return env.ASSETS.fetch(request);
  // Price data is for personal use only, so nothing else is served without a password.
  if (!env.APP_PASSWORD) return html("APP_PASSWORD is not set.", 503);

  if (request.method !== "GET" && request.method !== "HEAD" && !sameSite(request, url)) return json({ error: "Not allowed from another website" }, 403);
  if (path === "/login" && request.method === "POST") {
    const form = await request.formData().catch(() => new FormData()), next = pageOf(String(form.get("next") ?? "/"), url);
    const who = request.headers.get("CF-Connecting-IP") ?? "local";
    if (env.LOGIN_LIMIT && !(await env.LOGIN_LIMIT.limit({ key: who })).success) {
      return login(next, "Too many attempts. Wait a minute and try again.", 429);
    }
    const attempt = String(form.get("password") ?? "");
    if (!(await passwordMatches(env.APP_PASSWORD, attempt))) return login(next, "Wrong password.", 401);
    return go(next, await sessionCookie(env.APP_PASSWORD));
  }
  if (!(await isLoggedIn(env.APP_PASSWORD, request.headers.get("Cookie")))) {
    return path.startsWith("/api/") || path.startsWith("/data/") ? json({ error: "Log in first" }, 401) : login(pageOf(path + url.search, url));
  }
  if (path === "/logout" && request.method === "POST") {
    const out = go("/", clearedCookie);
    // Pages and prices the browser kept to load faster go too.
    out.headers.set("Clear-Site-Data", '"cache"');
    return out;
  }
  // Left in the address bar after a wrong password.
  if (path === "/login" || path === "/logout") return new Response(null, { status: 303, headers: { ...PRIVATE, Location: "/" } });

  if (path.startsWith("/api/")) {
    const { body, ready, status } = await api(request, url, env);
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
  if (out.headers.get("Content-Type")?.includes("html")) out.headers.set("Content-Security-Policy", policy("'self'"));
  return out;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const res = await answer(request, env);
    if (new URL(request.url).protocol !== "https:") return res;
    const out = new Response(res.body, res);
    out.headers.set("Strict-Transport-Security", YEARS_2);
    return out;
  },
};
