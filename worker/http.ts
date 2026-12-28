// Fetching from other services, with a small in-memory cache so repeat visits don't use up free limits.
/** A message that is safe and useful to show the person. Anything else is replaced by a general one. */
export class Plain extends Error { status?: number }

const UA = { "User-Agent": "Mozilla/5.0" };
async function get(url: string, headers: Record<string, string>) {
  let res: Response;
  try { res = await fetch(url, { headers, signal: AbortSignal.timeout(8000) }); } catch { throw new Plain("no answer in time"); }
  if (!res.ok) { await res.body?.cancel(); throw Object.assign(new Plain(res.status === 429 ? "too many requests, try again in a minute" : `HTTP ${res.status}`), { status: res.status }); }
  return res;
}
export const getJson = async (url: string, headers: Record<string, string> = UA): Promise<any> => {
  const res = await get(url, headers);
  try { return await res.json(); } catch { throw new Plain("unreadable answer"); }
};
export const getText = async (url: string, headers: Record<string, string> = UA) => (await get(url, headers)).text();

const cache = new Map<string, { until: number; value: Promise<any> }>();
export function cached<T>(key: string, seconds: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  cache.delete(key);
  // Oldest first. Keeps memory well under the Worker's 128 MB.
  for (const old of cache.keys()) { if (cache.size < 250) break; cache.delete(old); }
  const value = load();
  cache.set(key, { until: Date.now() + seconds * 1000, value });
  value.catch(() => { if (cache.get(key)?.value === value) cache.delete(key); });
  return value;
}
export const number = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
