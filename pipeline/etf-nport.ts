// Reads a fund's public holdings report (SEC Form N-PORT-P, primary_doc.xml).
export type Holding = {
  name: string; title?: string; cusip?: string; isin?: string; ticker?: string;
  value: number; /** Share of net assets, 0.05 = 5%. */ weight: number;
  asset: string; issuer: string; country?: string;
  /** What a swap, future or option follows, and the size of the contract in the currency given. */
  follows?: string; contract?: number; /** SWP, FUT, OPT, WAR, FWD… */ kind?: string;
  /** Bonds: when it is repaid and the yearly interest rate, 0.04 = 4%. */
  matures?: string; rate?: number;
  short?: boolean;
};
export type Report = { series: string; fund: string; trust: string; period: string; netAssets: number; classes: number; holdings: Holding[] };

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
export const plain = (s: string) => s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (all, dec, hex, name) => {
  const code = dec ? Number(dec) : hex ? parseInt(hex, 16) : 0;
  return code ? (code <= 0x10ffff ? String.fromCodePoint(code) : "") : ENTITIES[name] ?? all;
}).replace(/\s+/g, " ").trim();
const real = (s: string | undefined) => (s && !/^(n\/?a|none|null|0+|x+|-+)$/i.test(s) ? s : undefined);
// Some filers put a namespace in front of every tag.
const tag = (xml: string, name: string) => { const m = xml.match(new RegExp(`<(?:\\w+:)?${name}(?:\\s[^>]*)?>([^<]*)<`)); return m ? plain(m[1]) : undefined; };
const attr = (xml: string, name: string, key: string) => { const m = xml.match(new RegExp(`<(?:\\w+:)?${name}\\s[^>]*?\\b${key}="([^"]*)"`)); return m ? plain(m[1]) : undefined; };

function holding(xml: string): Holding | null {
  const value = Number(tag(xml, "valUSD")), weight = Number(tag(xml, "pctVal")) / 100;
  if (!Number.isFinite(value) || !Number.isFinite(weight)) return null;
  const name = real(tag(xml, "name")), title = real(tag(xml, "title"));
  const asset = tag(xml, "assetCat") ?? attr(xml, "assetConditional", "assetCat") ?? "OTHER";
  const out: Holding = {
    name: name ?? title ?? "Unnamed holding", value, weight, asset,
    issuer: tag(xml, "issuerCat") ?? attr(xml, "issuerConditional", "issuerCat") ?? "",
  };
  if (title && title !== out.name) out.title = title;
  const country = real(tag(xml, "invCountry")), cusip = real(tag(xml, "cusip")), isin = real(attr(xml, "isin", "value")), ticker = real(attr(xml, "ticker", "value"));
  if (country) out.country = country;
  if (cusip?.length === 9) out.cusip = cusip.toUpperCase();
  if (isin?.length === 12) out.isin = isin.toUpperCase();
  if (ticker) out.ticker = ticker.toUpperCase();
  if (tag(xml, "payoffProfile") === "Short") out.short = true;
  const matures = tag(xml, "maturityDt"), rate = tag(xml, "annualizedRt");
  if (matures && /^\d{4}-\d\d-\d\d/.test(matures)) out.matures = matures.slice(0, 10);
  if (rate && Number.isFinite(Number(rate))) out.rate = Number(rate) / 100;
  const at = xml.search(/<(?:\w+:)?derivativeInfo[\s>]/);
  if (at >= 0) {
    const d = xml.slice(at);
    const follows = real(tag(d, "indexName")) ?? real(tag(d, "issueTitle")) ?? real(tag(d, "issuerName"));
    const kind = xml.match(/derivCat="(\w+)"/)?.[1];
    if (kind) out.kind = kind;
    if (follows) out.follows = follows;
    const contract = Math.abs(Number(tag(d, "notionalAmt")));
    if (contract && (tag(d, "curCd") ?? "USD") === "USD") out.contract = contract;
  }
  return out;
}

export function parseReport(xml: string): Report {
  const cut = xml.search(/<(?:\w+:)?invstOrSecs[\s>]/), head = cut < 0 ? xml : xml.slice(0, cut);
  const netAssets = Number(tag(head, "netAssets")), period = tag(head, "repPdDate") ?? "";
  if (!Number.isFinite(netAssets) || !/^\d{4}-\d\d-\d\d$/.test(period)) throw new Error("Not a readable N-PORT report");
  const holdings: Holding[] = [];
  if (cut >= 0) for (const m of xml.slice(cut).matchAll(/<((?:\w+:)?invstOrSec)>([\s\S]*?)<\/\1>/g)) { const h = holding(m[2]); if (h) holdings.push(h); }
  return {
    series: real(tag(head, "seriesId")) ?? "", fund: tag(head, "seriesName") ?? "", trust: tag(head, "regName") ?? "", period, netAssets,
    classes: new Set([...head.matchAll(/<(?:\w+:)?classId>\s*(C\d+)/g)].map((m) => m[1])).size, holdings,
  };
}
