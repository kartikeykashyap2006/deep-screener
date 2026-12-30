// Which funds the list shows, in what order, and how that is written in the address.
import type { EtfEntry, Value } from "../../../shared/types.ts";

export const GROUPS: [string, string[]][] = [
  ["US stocks", ["US large blend", "US large growth", "US large value", "US mid cap", "US small cap", "US total market", "Dividend", "US stocks, other"]],
  ["Sectors and themes", ["Technology", "Health care", "Financials", "Energy", "Utilities", "Real estate", "Industrials", "Materials & mining", "Consumer", "Communication", "Theme"]],
  ["Stocks abroad", ["International", "Emerging markets", "Single country", "Global stocks"]],
  ["Bonds and cash", ["US bonds, broad", "Treasury bonds", "Corporate bonds", "High-yield bonds", "Municipal bonds", "Mortgage & asset-backed", "International bonds", "Cash & ultra-short bonds", "Bonds, other"]],
  ["Other kinds", ["Mixed assets", "Commodity", "Crypto", "Currency", "Options income", "Buffered", "Leveraged & inverse", "Volatility & hedging", "Other"]],
];
export const ABOUT: Record<string, string> = {
  "Leveraged & inverse": "These aim for a multiple, or the opposite, of one day's move. Held for longer, the result can be very different from that multiple.",
  "Options income": "These sell options on what they hold. That brings in regular payments, but gives up some of the gains when prices rise.",
  Buffered: "These use options to soften losses down to a set point in return for a cap on gains, usually over a fixed one-year period.",
  Crypto: "These hold digital coins, or contracts on them, rather than shares in companies.",
  Commodity: "These follow goods such as gold or oil, by holding them or through contracts.",
};
export const MIN_ASSETS = [["1e10", "Over $10B"], ["1e9", "Over $1B"], ["1e8", "Over $100M"]] as const;
export const MIN_YIELD = [["0.01", "Over 1%"], ["0.02", "Over 2%"], ["0.04", "Over 4%"], ["0.06", "Over 6%"]] as const;
export const MIN_RETURN = [["1y0", "Up over 1 year"], ["1y0.1", "Over 10% in 1 year"], ["1y0.25", "Over 25% in 1 year"], ["5y0", "Up over 5 years"], ["5y0.08", "Over 8% a year, 5 years"], ["5y0.12", "Over 12% a year, 5 years"]] as const;

export type SortId = "assets" | "symbol" | "dividendYield" | "return1Y" | "return5Y" | "holdings";
export const SORTS: [SortId, string][] = [["assets", "Largest"], ["return1Y", "Return, 1 year"], ["return5Y", "Return, 5 years"], ["dividendYield", "Yield"], ["holdings", "Number of holdings"], ["symbol", "Ticker"]];
export type View = { q: string; kind: string; issuer: string; assets: string; yield: string; ret: string; sort: SortId; desc: boolean };
export const START: View = { q: "", kind: "", issuer: "", assets: "", yield: "", ret: "", sort: "assets", desc: true };

export function readView(p: URLSearchParams): View {
  const sort = SORTS.find(([id]) => id === p.get("sort"))?.[0] ?? "assets", dir = p.get("dir");
  const of = (k: string, list: readonly (readonly [string, string])[]) => (list.some(([v]) => v === p.get(k)) ? p.get(k)! : "");
  return { q: p.get("q") ?? "", kind: GROUPS.some(([g, kinds]) => g === p.get("kind") || kinds.includes(p.get("kind") ?? "")) ? p.get("kind")! : "", issuer: p.get("issuer") ?? "", assets: of("assets", MIN_ASSETS), yield: of("yield", MIN_YIELD), ret: of("ret", MIN_RETURN), sort, desc: dir ? dir === "desc" : sort !== "symbol" };
}
/** Choices in a link that don't exist here. */
export const unknownIn = (p: URLSearchParams): string[] => { const v = readView(p); return [...p].filter(([k, x]) => x && (k === "sort" ? v.sort !== x : k === "dir" ? !["asc", "desc"].includes(x) : !(k in v) || (v as unknown as Record<string, unknown>)[k] !== x)).map(([k, x]) => `${k}=${x}`.slice(0, 60)); };
export function viewUrl(v: View): string {
  const p = new URLSearchParams();
  for (const k of ["q", "kind", "issuer", "assets", "yield", "ret"] as const) if (v[k]) p.set(k, v[k]);
  if (v.sort !== "assets") p.set("sort", v.sort);
  if (v.desc !== (v.sort !== "symbol")) p.set("dir", v.desc ? "desc" : "asc");
  return `/etfs${p.size ? `?${p}` : ""}`;
}

const over = (v: Value, min: string) => !min || (v !== null && v > Number(min));
export function pick<T extends EtfEntry>(list: T[], v: View): T[] {
  const words = v.q.toLowerCase().split(/\s+/).filter(Boolean), group = GROUPS.find(([g]) => g === v.kind)?.[1], ticker = v.q.trim().toUpperCase();
  const [, span, least] = v.ret.match(/^([15])y(.+)$/) ?? [];
  const found = list.filter((e) => {
    if (words.length) { const text = `${e.symbol} ${e.name} ${e.issuer ?? ""} ${e.category ?? ""}`.toLowerCase(); if (!words.every((w) => text.includes(w))) return false; }
    if (v.kind && (group ? !group.includes(e.category ?? "") : e.category !== v.kind)) return false;
    return (!v.issuer || e.issuer === v.issuer) && over(e.assets, v.assets) && over(e.dividendYield, v.yield) && over(span === "5" ? e.return5Y : e.return1Y, least ?? "");
  });
  const sign = v.desc ? -1 : 1;
  return found.sort((a, b) => {
    // An exact ticker is what was meant, whatever the sort.
    if (ticker && (a.symbol === ticker) !== (b.symbol === ticker)) return a.symbol === ticker ? -1 : 1;
    if (v.sort === "symbol") return sign * a.symbol.localeCompare(b.symbol);
    const x = a[v.sort], y = b[v.sort];
    return x === null ? (y === null ? 0 : 1) : y === null ? -1 : sign * (x - y);
  });
}
