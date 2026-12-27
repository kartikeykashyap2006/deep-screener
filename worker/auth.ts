// Password login with a signed, 30-day cookie.
const enc = new TextEncoder();
const MAX_AGE = 30 * 86400;
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function sign(secret: string, text: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(text)));
}

function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function passwordMatches(password: string, attempt: string) {
  return same(await sign("compare", `x${password}`), await sign("compare", `x${attempt}`));
}

export async function sessionCookie(password: string, now = Date.now()) {
  const expires = Math.floor(now / 1000) + MAX_AGE;
  return `session=${expires}.${await sign(password, `session:${expires}`)}; Path=/; Max-Age=${MAX_AGE}; HttpOnly; Secure; SameSite=Lax`;
}

export const clearedCookie = "session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax";

export async function isLoggedIn(password: string, cookies: string | null, now = Date.now()) {
  const m = /(?:^|;\s*)session=(\d{1,12})\.([0-9a-f]{64})(?:;|$)/.exec(cookies ?? "");
  if (!m || Number(m[1]) * 1000 < now) return false;
  return same(m[2], await sign(password, `session:${m[1]}`));
}

const isLocal = (host: string) => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
/** Stops other websites from changing things through a logged-in browser. */
export function sameSite(request: Request, url: URL): boolean {
  const site = request.headers.get("Sec-Fetch-Site"), origin = request.headers.get("Origin");
  if (site && site !== "same-origin" && site !== "none") return false;
  if (origin === null) return site !== null || !url.pathname.startsWith("/api/");
  let host: string;
  try { host = new URL(origin).host; } catch { return false; }
  // While developing, the page and the Worker are on two local ports.
  return host === url.host || (isLocal(host) && isLocal(url.host));
}
