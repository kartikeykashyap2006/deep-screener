// What a request says about the device it comes from. Only a rough guess, to help a person recognise their own.
const BROWSERS: [RegExp, string][] = [[/EdgA?\/|EdgiOS\//, "Edge"], [/OPR\/|OPiOS\//, "Opera"], [/SamsungBrowser\//, "Samsung Internet"], [/Firefox\/|FxiOS\//, "Firefox"], [/Chrome\/|CriOS\//, "Chrome"], [/Safari\//, "Safari"]];
const SYSTEMS: [RegExp, string][] = [[/iPhone/, "iPhone"], [/iPad/, "iPad"], [/Android/, "Android"], [/Windows/, "Windows"], [/Macintosh/, "Mac"], [/CrOS/, "Chromebook"], [/Linux/, "Linux"]];
const find = (list: [RegExp, string][], ua: string) => list.find(([r]) => r.test(ua))?.[1];

export function deviceOf(ua: string | null): string {
  const browser = find(BROWSERS, ua ?? ""), system = find(SYSTEMS, ua ?? "");
  return browser && system ? `${browser} on ${system}` : browser ?? system ?? "Unknown device";
}
/** City and country, as Cloudflare guesses them from the connection. */
export function placeOf(request: Request): string {
  const { city, country } = ((request as any).cf ?? {}) as { city?: string; country?: string };
  let name = "";
  if (country && /^[A-Z]{2}$/.test(country)) try { name = new Intl.DisplayNames(["en"], { type: "region" }).of(country) ?? ""; } catch { /* not a country, such as Tor */ }
  return [city, name].filter(Boolean).join(", ");
}
/** Tells visitors apart to limit guessing. One home has a whole block of the newer, longer addresses, so those count together. */
export function addressOf(request: Request): string {
  const ip = request.headers.get("CF-Connecting-IP") ?? "local";
  if (!ip.includes(":")) return ip;
  const [head, tail] = ip.split("::"), start = head ? head.split(":") : [], end = tail ? tail.split(":") : [];
  const all = tail === undefined ? start : [...start, ...Array(Math.max(0, 8 - start.length - end.length)).fill("0"), ...end];
  return all.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "").toLowerCase()).join(":");
}
