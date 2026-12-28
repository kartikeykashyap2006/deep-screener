// Passwords, login tokens and cookies.
const enc = new TextEncoder();
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

export async function sign(secret: string, text: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(text)));
}

/** Compares in the same time wherever the difference is. */
export function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
export async function passwordMatches(password: string, attempt: string) {
  return same(await sign("compare", `x${password}`), await sign("compare", `x${attempt}`));
}

const STEPS = 100_000, ROUNDS = 6; // a Worker allows 100,000 steps at a time, and 600,000 is the usual advice
/** Slow on purpose: someone who got hold of the stored text still couldn't try many passwords. */
export async function passwordHash(password: string, salt: string): Promise<string> {
  let text = password;
  for (let i = 0; i < ROUNDS; i++) {
    const key = await crypto.subtle.importKey("raw", enc.encode(`x${text}`), "PBKDF2", false, ["deriveBits"]);
    text = hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode(salt), iterations: STEPS }, key, 256));
  }
  return text;
}

export const newToken = () => hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
export const hashOf = async (token: string) => hex(await crypto.subtle.digest("SHA-256", enc.encode(token)));

const REST = "Path=/; Secure; SameSite=Lax";
/** `session` is the login itself, hidden from the page. `who` only tells the page whose lists to open; the server never trusts it. */
export const loginCookies = (token: string, person: string, days: number) => [`session=${token}; Max-Age=${days * 86400}; HttpOnly; ${REST}`, whoCookie(person, days)];
export const whoCookie = (person: string, days: number) => `who=${person}; Max-Age=${days * 86400}; ${REST}`;
export const clearedCookies = [`session=; Max-Age=0; HttpOnly; ${REST}`, `who=; Max-Age=0; ${REST}`];
export const tokenIn = (cookies: string | null) => /(?:^|;\s*)session=([0-9a-f]{64})(?:;|$)/.exec(cookies ?? "")?.[1];
export const whoIn = (cookies: string | null) => /(?:^|;\s*)who=([\w-]+)(?:;|$)/.exec(cookies ?? "")?.[1];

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
