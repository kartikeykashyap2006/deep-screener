// Company filings and insider trades, straight from the SEC.
import type { Filing, InsiderTrade } from "../shared/types.ts";
import { getJson, getText, Plain } from "./http.ts";
import { decode, tag } from "./news.ts";

/** Where parsed answers are kept: the Durable Object when there is one, otherwise memory. */
export type Keep = { get(key: string): any; set(key: string, value: unknown, seconds: number): void };
const DAY = 864e5, YEAR = 366 * DAY;

// The SEC allows 10 requests a second. One every 300 ms leaves plenty of room.
let next = 0;
async function turn() {
  const now = Date.now(), at = Math.max(now, next);
  next = at + 300;
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
}
const headers = (contact: string) => ({ "User-Agent": `Deep Screener ${contact}` });

const ITEMS: Record<string, string> = {
  "1.01": "New major agreement", "1.02": "Major agreement ended", "1.03": "Bankruptcy or receivership", "1.04": "Mine safety notice", "1.05": "Cybersecurity incident",
  "2.01": "Purchase or sale of a business completed", "2.02": "Quarterly results", "2.03": "New debt or similar obligation", "2.04": "Debt may be due early", "2.05": "Restructuring costs", "2.06": "Asset write-down",
  "3.01": "Stock listing notice", "3.02": "Private sale of shares", "3.03": "Change to shareholder rights", "4.01": "Change of auditor", "4.02": "Past financial statements should not be relied on",
  "5.01": "Change of control", "5.02": "Leadership change", "5.03": "Change to bylaws or fiscal year", "5.04": "Employee plan trading pause", "5.05": "Ethics code change", "5.07": "Shareholder vote results", "5.08": "Director nominations",
  "7.01": "Information for investors", "8.01": "Other company news",
};
const FORMS: Record<string, string> = {
  "10-K": "Annual report", "10-KT": "Annual report (changed fiscal year)", "10-Q": "Quarterly report", "20-F": "Annual report (foreign company)", "40-F": "Annual report (Canadian company)", "6-K": "Company update (foreign company)", "8-K": "Company news",
  "DEF 14A": "Proxy statement: annual meeting, pay and votes", "DEFA14A": "Extra proxy material", "PRE 14A": "Draft proxy statement", "DEFM14A": "Proxy statement about a merger", "ARS": "Annual report to shareholders",
  "3": "Insider's first report of shares held", "4": "Insider trade", "5": "Insider's yearly report", "144": "Notice of a planned insider sale",
  "SC 13G": "Large shareholder report", "SCHEDULE 13G": "Large shareholder report", "SC 13D": "Large shareholder report (active investor)", "SCHEDULE 13D": "Large shareholder report (active investor)",
  "S-1": "Plan to sell shares to the public", "S-3": "Registration to sell securities later", "S-3ASR": "Registration to sell securities later", "S-4": "Shares issued for a merger", "S-8": "Shares for employee plans", "F-3": "Registration to sell securities later",
  "424B2": "Details of a securities sale", "424B3": "Details of a securities sale", "424B5": "Details of a securities sale", "FWP": "Terms of a securities sale", "11-K": "Employee savings plan report", "SD": "Conflict minerals report", "13F-HR": "Quarterly list of the company's own stock holdings",
  "NT 10-K": "Annual report will be late", "NT 10-Q": "Quarterly report will be late", "25-NSE": "Security removed from an exchange", "8-A12B": "Security registered on an exchange", "UPLOAD": "Letter from the SEC", "CORRESP": "Letter to the SEC", "10-D": "Report on asset-backed payments", "IRANNOTICE": "Notice about Iran-related business",
};
export function titleOf(form: string, items = ""): string {
  const fixed = form.endsWith("/A"), base = fixed ? form.slice(0, -2) : form;
  const known = items.split(",").map((i) => ITEMS[i.trim()]).filter(Boolean);
  const title = base === "8-K" && known.length ? [...new Set(known)].join(", ") : FORMS[base] ?? `Form ${base}`;
  return fixed ? `${title} (corrected)` : title;
}
/** `accepted` is the moment the SEC received it. `items` are the parts of an 8-K. */
export type FilingRow = Filing & { accepted?: string; items?: string[] };
export const INSIDER = new Set(["3", "4", "5", "144"]);

export function toFilings(cik: number, j: any): FilingRow[] {
  const r = j?.filings?.recent, out: FilingRow[] = [];
  if (!Array.isArray(r?.form)) throw new Plain("unreadable answer");
  // Banks file dozens of offers a day, which would push out their yearly and quarterly reports.
  let insider = 0, offers = 0, other = 0;
  for (let i = 0; i < r.form.length; i++) {
    const form = String(r.form[i]), id = String(r.accessionNumber[i]), file = String(r.primaryDocument?.[i] ?? "");
    if (INSIDER.has(form.replace("/A", "")) ? ++insider > 400 : /^(424B|FWP|POS AM|S-3|F-3|N-)/.test(form) ? ++offers > 60 : ++other > 400) continue;
    if (!/^\d{10}-\d\d-\d{6}$/.test(id)) continue;
    const folder = `https://www.sec.gov/Archives/edgar/data/${cik}/${id.replaceAll("-", "")}`, items = String(r.items?.[i] ?? "");
    out.push({
      form, date: r.filingDate[i], title: titleOf(form, items), url: /^[\w./-]+$/.test(file) && !file.includes("..") ? `${folder}/${file}` : `${folder}/${id}-index.htm`,
      ...(r.reportDate?.[i] && { period: r.reportDate[i] }), ...(r.acceptanceDateTime?.[i] && { accepted: r.acceptanceDateTime[i] }), ...(items && { items: items.split(",") }),
    });
  }
  return out;
}
const running = new Map<string, Promise<any>>();
function once<T>(key: string, job: () => Promise<T>): Promise<T> {
  let p = running.get(key);
  if (!p) running.set(key, p = job().finally(() => running.delete(key)));
  return p;
}
export const filings = (cik: number, contact: string, keep: Keep): Promise<FilingRow[]> => once(`f:${cik}`, async () => {
  const hit = keep.get(`f:${cik}`);
  if (hit) return hit;
  await turn();
  const rows = toFilings(cik, await getJson(`https://data.sec.gov/submissions/CIK${String(cik).padStart(10, "0")}.json`, headers(contact)));
  keep.set(`f:${cik}`, rows, 1800);
  return rows;
});

// ---- Form 4: insiders report their trades within two business days
/** `planned`: sold or bought under a trading plan set up in advance. `option`: the row is about options or similar, not shares. */
export type Trade = InsiderTrade & { planned?: boolean; option?: boolean };
type Report = { owner: string; amended: boolean; trades: Trade[] };
const KINDS: Record<string, InsiderTrade["kind"]> = { P: "Buy", S: "Sell", A: "Award", M: "Exercise", X: "Exercise", C: "Exercise", O: "Exercise", F: "Tax", G: "Gift" };
const inner = (xml: string, name: string) => tag(tag(xml, name), "value");
const amount = (s: string) => { const n = Number(s.replaceAll(",", "")); return s && Number.isFinite(n) ? n : null; };
const blocks = (xml: string, name: string) => xml.split(new RegExp(`<${name}[\\s>]`)).slice(1).map((b) => b.split(`</${name}>`)[0]);
const yes = (s: string) => s === "1" || s.toLowerCase() === "true";
/** The SEC has names in capitals, last name first. */
export const casing = (s: string) => (s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s.'-])([a-z])/g, (_, a, b) => a + b.toUpperCase()).replace(/\b(Llc|Lp|Ii|Iii|Iv)\b/g, (m) => m.toUpperCase()) : s).replace(/\s+/g, " ").trim().slice(0, 120);

export function parseForm4(xml: string, cik: number, filed: string, url: string): Report {
  const none: Report = { owner: "", amended: false, trades: [] };
  // The same person can report trades in another company they own. Those aren't about this one.
  if (Number(tag(xml, "issuerCik")) !== cik) return none;
  const owners = blocks(xml, "reportingOwner");
  if (!owners.length) return none;
  const first = owners[0], more = owners.length - 1;
  const name = casing(tag(first, "rptOwnerName")) + (more ? ` and ${more} ${more === 1 ? "other" : "others"}` : "");
  const title = tag(first, "officerTitle");
  const role = title && !/^see remarks?$/i.test(title) ? decode(title).slice(0, 80) : yes(tag(first, "isOfficer")) ? "Officer" : yes(tag(first, "isDirector")) ? "Director" : yes(tag(first, "isTenPercentOwner")) ? "Owns over 10%" : "Other";
  const plan = yes(tag(xml, "aff10b5One")), rows = new Map<string, Trade>();
  const read = (block: string, option: boolean) => {
    const code = tag(block, "transactionCode").toUpperCase(), date = inner(block, "transactionDate").slice(0, 10);
    const shares = amount(inner(block, "transactionShares")), price = amount(inner(block, "transactionPricePerShare")), held = amount(inner(block, "sharesOwnedFollowingTransaction"));
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || !shares) return;
    // An option trade is not a purchase or sale of shares, so it never counts as one.
    const kind = option && (code === "P" || code === "S") ? "Other" : KINDS[code] ?? "Other", nature = inner(block, "directOrIndirectOwnership");
    const paid = price && kind !== "Award" && kind !== "Gift" ? price : null, value = paid && !option ? shares * paid : null;
    // One order is often filled in many small pieces. Show it as one trade at the average price.
    const key = [date, kind, option, nature].join(), old = rows.get(key);
    if (!old) { rows.set(key, { date, filed, name, role, kind, shares, price: paid, value, held, url, ...(plan && (kind === "Buy" || kind === "Sell") && { planned: true }), ...(option && { option: true }) }); return; }
    old.shares += shares; old.held = held ?? old.held;
    old.value = old.value !== null && value !== null ? old.value + value : null;
    old.price = old.value !== null ? Math.round((old.value / old.shares) * 1e4) / 1e4 : old.price === paid ? paid : null;
  };
  blocks(xml, "nonDerivativeTransaction").forEach((b) => read(b, false));
  const used = [...rows.values()].some((r) => r.kind === "Exercise");
  // Using options is reported twice: the options given up and the shares received. Keep the shares.
  blocks(xml, "derivativeTransaction").forEach((b) => { if (!used || KINDS[tag(b, "transactionCode").toUpperCase()] !== "Exercise") read(b, true); });
  return { owner: owners.map((o) => tag(o, "rptOwnerCik")).join(), amended: tag(xml, "documentType").endsWith("/A"), trades: [...rows.values()].map((t) => ({ ...t, value: t.value === null ? null : Math.round(t.value) })) };
}
/** A corrected filing replaces the same person's earlier rows of the same day and kind. */
export function assemble(reports: Report[]): Trade[] {
  const newest = [...reports].sort((a, b) => (b.trades[0]?.filed ?? "").localeCompare(a.trades[0]?.filed ?? "") || Number(b.amended) - Number(a.amended));
  const replaced = new Set<string>(), out: Trade[] = [];
  for (const r of newest) {
    const keys = r.trades.map((t) => [r.owner, t.date, t.kind, t.option].join());
    r.trades.forEach((t, i) => { if (!replaced.has(keys[i])) out.push(t); });
    if (r.amended) keys.forEach((k) => replaced.add(k));
  }
  return out.sort((a, b) => b.date.localeCompare(a.date) || b.filed.localeCompare(a.filed));
}
/** `complete` is false while older filings are still being read: ask again to get more. `since` is how far back the list goes. */
export type Insiders = { trades: Trade[]; complete: boolean; since: string; read: number; total: number };
const PER_CALL = 12;
export const insiders = (cik: number, contact: string, keep: Keep, now = Date.now()): Promise<Insiders> => once(`i:${cik}`, async () => {
  const yearAgo = new Date(now - YEAR).toISOString().slice(0, 10);
  const wanted = (await filings(cik, contact, keep)).filter((f) => (f.form === "4" || f.form === "4/A") && f.url.endsWith(".xml")).filter((f, i) => i < 300 && (f.date >= yearAgo || i < 15));
  const old: Record<string, Report> = keep.get(`i:${cik}`) ?? {}, done: Record<string, Report> = {};
  for (const f of wanted) if (old[f.url]) done[f.url] = old[f.url];
  const todo = wanted.filter((f) => !done[f.url]).slice(0, PER_CALL);
  let failure: unknown;
  await Promise.all(todo.map(async (f) => {
    try {
      await turn();
      // The address people open is a styled page. Without that folder it is the plain data.
      const xml = await getText(f.url.replace(/\/xsl[^/]+\//, "/"), headers(contact));
      if (!xml.includes("<ownershipDocument")) throw new Plain("unreadable answer");
      done[f.url] = parseForm4(xml, cik, f.date, f.url);
    } catch (e) { failure = e; }
  }));
  if (todo.length && failure && !Object.keys(done).length) throw failure;
  if (todo.length) keep.set(`i:${cik}`, done, 400 * 86400);
  const missing = wanted.findIndex((f) => !done[f.url]), complete = missing < 0;
  return { trades: assemble(Object.values(done)), complete, since: complete ? yearAgo : wanted[Math.max(0, missing - 1)].date, read: Object.keys(done).length, total: wanted.length };
});
