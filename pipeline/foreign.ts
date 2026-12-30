// Companies outside the US: builds statements from their 20-F and 40-F facts in their own currency, and
// works out how many ordinary shares one US-listed share stands for.
// `node --env-file=.env pipeline/foreign.ts --fetch` downloads the cover pages this needs (resumable).
import { filerOf, folderOf } from "./listed.ts";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { usdRate } from "./fx.ts";
import { askSec } from "./update.ts";
import { OWN_TAGS, ownLabels } from "./ownlabels.ts";
import { bankParts, ifrsToUs, joinHistory, ownSplits, reportingCurrency, rulebook, usInCurrency } from "./ifrs.ts";
import { mergeFacts, parseInstance, type Report } from "./instance.ts";
import { instanceName } from "./reports.ts";
import { buildStatements, day, type Facts, type Split, type Table } from "./statements.ts";

const RAW = "data/raw", ADR = `${RAW}/adr`, INTERIM = `${ADR}/interim`;
const gz = (f: string) => gunzipSync(readFileSync(f)).toString();

// ---- Cover pages
export type Security = { title: string; symbol?: string };
export type Cover = { accn: string; form: string; filed: string; period: string; securities: Security[]; shares: { member: string; val: number }[]; receiptRatio?: number; text?: string; mentions?: string[]; instance?: Report; checked?: string };

const ENTITIES: Record<string, string> = { amp: "&", nbsp: " ", quot: '"', apos: "'", lt: "<", gt: ">", frac12: "1/2", frac14: "1/4", frac34: "3/4" };
export const plain = (html: string) => html.replace(/<[^>]+>/g, " ")
  .replace(/&#(x?)([\da-f]+);/gi, (_, x, n) => { const c = parseInt(n, x ? 16 : 10); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : " "; })
  .replace(/&(\w+);/g, (m, n) => ENTITIES[n] ?? m)
  .replace(/½/g, " 1/2").replace(/¼/g, " 1/4").replace(/¾/g, " 3/4").replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g, "").replace(/[‐‑–—]/g, "-").replace(/\s+/g, " ").trim();

/** Reads the SEC's own rendering of a cover page (R1.htm): the listed securities and the share counts. */
export function parseCover(html: string): Pick<Cover, "securities" | "shares" | "receiptRatio"> {
  const securities: Security[] = [], shares: Cover["shares"] = [];
  let member = "", titles: (Security | undefined)[] = [], receiptRatio: number | undefined;
  for (const [, row] of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const cell = /<td class="pl[^>]*>([\s\S]*?)<\/td>([\s\S]*)/.exec(row);
    if (!cell) continue;
    const tag = /defref_([\w-]+)/.exec(cell[1])?.[1] ?? "", label = plain(cell[1]);
    const values = [...cell[2].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => plain(m[1]));
    if (/LineItems$|Axis$|Member$/.test(tag) || /\[Member\]$/i.test(label)) {
      titles = [];
      member = /\[Member\]$/i.test(label) ? label.replace(/\s*\[Member\]$/i, "") : member;
    } else if (tag === "dei_Security12bTitle" || tag === "dei_Security12gTitle") {
      titles = values.map((title) => (title ? { title } : undefined));
      if (tag === "dei_Security12bTitle") for (const s of titles) if (s) securities.push(s);
    } else if (tag === "dei_TradingSymbol") {
      values.forEach((v, i) => {
        if (!v) return;
        if (titles[i]) titles[i]!.symbol = v;
        else { const s: Security = { title: "", symbol: v }; titles[i] = s; securities.push(s); }
      });
      // Some covers give the symbol before the title.
      for (const s of titles) if (s && !s.title) { const at = securities.indexOf(s), next = securities[at - 1]; if (next && !next.symbol) { next.symbol = s.symbol; securities.splice(at, 1); } }
    } else if (tag === "dei_EntityCommonStockSharesOutstanding") {
      for (const v of values) { const val = Number(v.replace(/[,\s]/g, "")); if (v && val > 0) shares.push({ member, val }); }
    } else if (tag === "dei_EntityListingDepositoryReceiptRatio") {
      const val = Number(values.find((v) => v)); if (val > 0) receiptRatio = val;
    }
  }
  return { securities, shares, ...(receiptRatio && { receiptRatio }) };
}

const ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "_ _ twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const PARTS: Record<string, number> = { half: 2, halve: 2, third: 3, quarter: 4, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10, fifteenth: 15, twentieth: 20, "twenty-fifth": 25, "twenty fifth": 25, thirtieth: 30, fortieth: 40, fiftieth: 50, hundredth: 100 };
const PART = `(?:${Object.keys(PARTS).sort((a, b) => b.length - a.length).join("|")})s?`;
const WORD = `(?:(?:${[...ONES.slice(1), ...TENS.slice(2)].sort((a, b) => b.length - a.length).join("|")}|hundred|thousand)(?:[\\s-]+(?:and\\s+)?|\\b))+?`;
const NUMBER = new RegExp(`^(?:(?:an?|one)[\\s-]+(${PART})\\b|(${PART})\\b(?=\\s+(?:of|an?)\\b)|(${WORD})[\\s-]*(${PART})\\b|(\\d+)\\s*/\\s*(\\d+)(?:th|rd|nd)?s?|(\\d[\\d,]*(?:\\.\\d+)?|\\.\\d+)(?:th)?|(${WORD}(?=\\W|$)|an?\\b))`, "i");

const words = (text: string): number => {
  let sum = 0;
  for (const w of text.toLowerCase().split(/[\s-]+/)) {
    if (w === "a" || w === "an") sum += 1;
    else if (w === "hundred") sum = (sum || 1) * 100;
    else if (w === "thousand") sum = (sum || 1) * 1000;
    else if (ONES.includes(w)) sum += ONES.indexOf(w);
    else if (TENS.includes(w)) sum += TENS.indexOf(w) * 10;
  }
  return sum;
};
const part = (w: string) => PARTS[w.toLowerCase()] ?? PARTS[w.toLowerCase().replace(/s$/, "")];

/** Reads a quantity at the start of a phrase: "five", "10", "one-half of one", "1/10th", "0.25", "two (2)". */
export function quantity(text: string): { value: number; rest: string } | null {
  const mixed = new RegExp(`^(\\w+)\\s+and\\s+(?:an?|one)[\\s-]+(${PART})\\b`, "i").exec(text); // "one and one quarter"
  if (mixed && words(mixed[1])) return { value: words(mixed[1]) + 1 / part(mixed[2]), rest: text.slice(mixed[0].length) };
  const m = NUMBER.exec(text);
  if (!m) return null;
  const value = m[1] ? 1 / part(m[1]) : m[2] ? 1 / part(m[2]) : m[4] ? words(m[3]) / part(m[4]) : m[5] ? Number(m[5]) / Number(m[6]) : m[7] ? Number(m[7].replaceAll(",", "")) : words(m[8]);
  return Number.isFinite(value) && value > 0 ? { value, rest: text.slice(m[0].length) } : null;
}

const RECEIPT = "(?:American\\s+Depos[ia]t[ao]ry\\s+(?:Shares?|Receipts?)|ADSs?|ADRs?|depositary\\s+shares?)";
/** How many shares one American depositary share stands for, from a sentence such as "each representing five common shares". */
export function parseRatio(text: string): number | null {
  const found = ratiosIn(text);
  // Every mention has to agree; two classes with different ratios need a person to decide.
  return found.length && found.every((v) => Math.abs(v / found[0] - 1) < 0.001) ? found[0] : null;
}

const SAYS = /\b(?:represent(?:s|ing|ed by)?|equivalent to|equals?|evidenc(?:es|ing)|comprising|corresponding to)\s+/gi;
// The SEC's version of a cover often runs words together: "each representingone share".
const spaced = (text: string) => text.replace(/([a-z\d,)])(represent(?:s|ing)?\b|representing(?=[\da-z]))/gi, "$1 $2").replace(/\brepresenting(?=[a-z\d])/gi, "representing ")
  .replace(/\b(one|two|three|four|five|six|ten|twenty|\d+)(?=(?:ordinary|common|class)\b)/gi, "$1 ");
const ratiosIn = (text: string) => { const t = spaced(text); return [...t.matchAll(SAYS)].map((m) => ratioAt(t, m.index, m[0].length)).filter((v) => v !== null); };

function ratioAt(text: string, index: number, length: number): number | null {
  const before = text.slice(Math.max(0, index - 160), index);
  const near = new RegExp(`${RECEIPT}[^.;]*$|\\beach\\s*(?:of which\\s*)?(?:ADS|ADR)?\\s*(?:\\([^)]*\\)\\s*)?$`, "i").exec(before);
  // Brazilian and Australian receipts are about another exchange.
  if (/\b(?:BDRs?|CDIs?|Brazilian deposit[ao]ry|CHESS)\b/i.test(before.slice(-110))) return null;
  // "each representing 10 CPOs, each CPO representing..." is about the bundle, not the listed share.
  if (!near || /\b(?:units?|CPOs?|certificates?)\b[^.;]*$/i.test(near[0])) return null;
  const after = text.slice(index + length, index + length + 160)
    .replace(/^(?:the\s+)?(?:right\s+to\s+receive|rights?\s+to|an?\s+(?:ownership\s+)?interests?\s+in|beneficial\s+ownership\s+of|ownership\s+of|approximately)\s+/i, "");
  const n = quantity(after);
  if (!n || /^\s*(?:%|per ?cent)/i.test(n.rest)) return null;
  // "one-half of one share", "two (2) shares", "1/10th of a share".
  const rest = n.rest.replace(/^\s*(?:\([^)]{1,30}\)|(?:th|rd)\b)?\s*(?:of\s+(?:an?|one)\s*(?:\(1\))?)?\s*/i, "");
  // Units and certificates that bundle several shares can't be read from this sentence alone.
  if (!/^[^.;,]{0,90}?\b(?:shares?|stock)\b/i.test(rest) || /^[^.;,]{0,60}?\b(?:units?|CPOs?|certificates?|depos[ia]t[ao]ry|warrants?|notes?|preference|receipts?)\b/i.test(rest)) return null;
  // "every ten ADSs representing one share" turns the ratio around.
  const count = new RegExp(`\\b(?:each|every)\\s+([\\w./-]+?(?:\\s*\\(\\d+\\))?)\\s+(?:${RECEIPT}(?:\\s*\\([^)]*\\))?,?\\s*)?(?:each\\s+)?$`, "i").exec(before);
  // So does "13 of which represent 10 shares" and "25,480,585 ADSs equivalent to 50,961,170 shares".
  const many = new RegExp(`(?:^|\\s)([\\d,]+|two|three|four|five|ten|twenty)(?:\\s+of\\s+which|\\s+${RECEIPT})(?:\\s+of\\s+which)?,?\\s*\\(?(?:which\\s+)?$`, "i").exec(before);
  const per = quantity(count?.[1] ?? "")?.value ?? quantity(many?.[1] ?? "")?.value ?? 1;
  if (n.value / per > (/\beach\s*(?:ADS\s*)?$/i.test(before) ? 1e6 : 5000)) return null; // "274,057 ADSs representing 1,370,285 shares" is somebody's holding
  return Math.round((n.value / per) * 1e6) / 1e6;
}

/** The ratio most of a report's mentions agree on. A few may describe an older ratio. */
function commonRatio(mentions: string[]): number | null {
  const votes = new Map<number, number>();
  for (const v of mentions.flatMap(ratiosIn)) votes.set(v, (votes.get(v) ?? 0) + 1);
  const all = [...votes.values()].reduce((a, b) => a + b, 0), top = [...votes].sort((a, b) => b[1] - a[1])[0];
  return top && top[1] / all >= 0.7 ? top[0] : null;
}

/** The first page lists the securities before any story about past ratios, so its first mention counts. */
const firstRatio = (text: string) => ratiosIn(text)[0] ?? null;

/** Sentences anywhere in a report that say what a depositary share represents. */
export function findMentions(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(SAYS)) {
    if (ratioAt(text, m.index, m[0].length) !== null) out.push(text.slice(Math.max(0, m.index - 160), m.index + 170));
    if (out.length === 15) break;
  }
  return out;
}

// Checked by hand against the annual report, for well-known names whose cover doesn't say it in plain words.
// Mexican and Brazilian ones bundle shares in units: the count is of all the shares inside.
export const HAND: Record<number, number> = {
  1039765: 1, // ING
  924613: 1, // Nokia
  1806524: 32500, // Lion Group: the cover also tells of the older ratio of one
  1342338: 2, // Himax: the report also tells of the older ratio of one
  1383395: 100, // Sequans, since September 2025
  1659494: 60, // 51Talk: the cover gives no number
  1190723: 2, // Tenaris
  1335730: 0.2, // Mizuho: the cover still says two, from before its ten-for-one share consolidation in 2020
  1061736: 50, // Femsa: 10 units of 5 shares
  910631: 80, // Coca-Cola Femsa: 10 units of 8 shares
  1076378: 30, // Cemex: 10 certificates of 3 shares
  912892: 585, // Televisa: 5 certificates of 117 shares
  1347426: 10, // Banco Macro
  1520504: 10, // Volaris: 10 certificates of 1 share
  1471055: 2, // Santander Brasil: 1 unit of 1 common and 1 preferred share
  844551: 1, // Woodside: the cover gives no number
};

const bare = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
const isReceipt = (t: string) => new RegExp(RECEIPT, "i").test(t);
const isCommon = (t: string) => /^(?:(?:registered )?shares$|(?:shares of )?(?:common|ordinary) (?:stock|shares?)\b)/i.test(t.trim()) || /\b(?:ordinary|common|class|subordinate|voting|registered|limited partnership|units?|capital)\b/i.test(t) && /\b(?:shares?|stock|units?)\b/i.test(t) && !/\b(?:notes?|bonds?|debentures?|warrants?|preferred|preference|rights?)\b/i.test(t);

/** Some covers give each symbol just before its title, which puts every symbol one row early. */
function paired(list: Security[]): Security[] {
  if (list.length < 2 || list[0].title || list.at(-1)!.symbol) return list;
  return list.slice(1).map((s, i) => ({ title: s.title, symbol: list[i].symbol }));
}

/** Ordinary shares per US-listed share, or null when the cover page doesn't settle it. */
export function ratioFromCover(cover: Cover | null, symbol: string, form: string): number | null {
  if (!cover) return form === "40-F" ? 1 : null;
  const securities = paired(cover.securities), receipts = securities.filter((s) => isReceipt(s.title));
  // A company that has changed its symbol since the report is still the one common share on the cover.
  const commons = securities.filter((s) => isCommon(s.title));
  const own = securities.find((s) => s.symbol && bare(s.symbol) === bare(symbol)) ?? (commons.length === 1 && !receipts.length && !/-P/.test(symbol) ? commons[0] : undefined);
  // Some covers name only the ordinary share, so the report's own text has the last word when we have it.
  const told = cover.text === undefined ? null : firstRatio(cover.text) ?? commonRatio(cover.mentions ?? []);
  if (own && !isReceipt(own.title) && isCommon(own.title) && !receipts.length) return told ?? 1;
  const titles = own && isReceipt(own.title) ? [own] : receipts;
  const ratios = new Set(titles.map((s) => parseRatio(s.title)).filter((r) => r !== null));
  if (ratios.size === 1) return [...ratios][0];
  if (receipts.length || (cover.text && isReceipt(cover.text))) return told ?? cover.receiptRatio ?? null;
  if (cover.receiptRatio) return cover.receiptRatio;
  if (form === "40-F" || (form === "10-K" && securities.some((s) => isCommon(s.title)))) return 1;
  return cover.text && (/\b(?:ordinary|common)\s+shares?\b/i.test(cover.text) || securities.some((s) => isCommon(s.title))) ? told ?? 1 : null;
}

// Covers that only name an ordinary share get a second look: Pampa and Cresud trade as depositary shares and don't say so there.
const needsText = (c: Cover, symbol: string) => {
  if (c.mentions !== undefined || c.form === "40-F") return false;
  const r = ratioFromCover(c, symbol, c.form), receipts = c.securities.some((s) => isReceipt(s.title));
  return c.form === "10-K" ? r === null && receipts : r === null || (r === 1 && !receipts);
};

export const coverOf = (cik: number): Cover | null => {
  const file = `${ADR}/${cik}.json`;
  try { return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null; } catch { return null; }
};
/** For companies that file 10-Ks but trade as American depositary shares, too: the ratio from the saved cover page. */
export const savedAdrRatio = (cik: number, symbol: string, form: string) => HAND[cik] ?? ratioFromCover(coverOf(cik), symbol, form);

// ---- Statements
const BANK = /^(602|603|6199|6211)/;
const sicOf = (cik: number): string => {
  const file = `${RAW}/submissions/${cik}.json.gz`;
  try { return existsSync(file) ? JSON.parse(gz(file)).sic ?? "" : ""; } catch { return ""; }
};
const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];

/** Reads one report's own figures; parseInstance only knows US labels, so IFRS ones borrow that name. */
export function parseForeignInstance(xml: string, report: Report, symbol = ""): Record<string, Facts> {
  const ifrs = parseInstance(xml.replace(/<(\/?)us-gaap:/g, "<$1skip:").replace(/<(\/?)ifrs-full:/g, "<$1us-gaap:"), report).facts["us-gaap"];
  return { ...parseInstance(xml, report, "", ownLabels(symbol)).facts, "ifrs-full": ifrs };
}

/** An interim report's figures up to its own balance sheet date. What it says about the weeks after that is no quarter. */
export function upToBalance(all: Record<string, Facts>): Record<string, Facts> {
  const last = ["ifrs-full", "us-gaap"].flatMap((ns) => ["Assets", "EquityAndLiabilities", "LiabilitiesAndStockholdersEquity"].flatMap((t) => Object.values(all[ns]?.[t]?.units ?? {}).flat())).reduce((a, f) => (f.end > a ? f.end : a), "");
  if (!last) return all;
  return Object.fromEntries(Object.entries(all).map(([ns, tags]) => [ns, Object.fromEntries(Object.entries(tags).map(([t, { units }]) => [t, { units: Object.fromEntries(Object.entries(units).map(([u, l]) => [u, l.filter((f) => !f.start || day(f.end) - day(last) < 5)])) }]))]));
}

/** Some companies (Canadian National, for one) attach their tagged yearly accounts to a 6-K instead of the annual report. */
function yearlySixK(facts: Facts): Facts {
  const flows = ["ProfitLoss", "NetIncomeLoss", "CashFlowsFromUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivities"].flatMap((t) => Object.values(facts[t]?.units ?? {}).flat());
  const full = (f: { start?: string; end: string }) => !!f.start && day(f.end) - day(f.start) > 340 && day(f.end) - day(f.start) < 385;
  const annual = flows.filter((f) => /^(10-K|20-F|40-F)/.test(f.form) && full(f)).reduce((a, f) => (f.end > a ? f.end : a), "2000-01-01");
  const newest = new Map<string, string>();
  for (const f of flows) if (/^6-K/.test(f.form) && f.end > (newest.get(f.accn) ?? "")) newest.set(f.accn, f.end);
  // Novo Nordisk did so until 2021: years that no annual report here has count too, when they end in the same month.
  const had = new Set(flows.filter((f) => /^(10-K|20-F|40-F)/.test(f.form) && full(f)).map((f) => f.end)), months = new Set([...had].map((e) => e.slice(5, 7)));
  const yearly = new Set(flows.filter((f) => full(f) && newest.get(f.accn) === f.end && (day(f.end) - day(annual) > 300 || (!had.has(f.end) && months.size === 1 && months.has(f.end.slice(5, 7))))).map((f) => f.accn));
  // Two such reports ending in different months would mean rolling 12-month figures, not fiscal years.
  if (!yearly.size || new Set([...yearly].map((a) => newest.get(a)!.slice(5, 7))).size > 1) return facts;
  return Object.fromEntries(Object.entries(facts).map(([tag, { units }]) => [tag, { units: Object.fromEntries(Object.entries(units).map(([u, l]) => [u, l.map((f) => (yearly.has(f.accn) ? { ...f, form: "40-F" } : f))])) }]));
}

const SLIPS = [1e3, 1e6, 1e-3, 1e-6];
const SHARE_ROWS = ["WeightedAverageNumberOfSharesOutstandingBasic", "WeightedAverageNumberOfDilutedSharesOutstanding"];
const annualOnly = (t: Table): Table => ({ labels: [], ends: [], rows: Object.fromEntries(Object.keys(t.rows).map((k) => [k, []])) });
const KEY_ROWS = ["revenue", "netIncome", "operatingCashFlow", "totalAssets", "equity"];

export type Foreign = { annual: Table; quarterly: Table; ttm: Table; shares: number | null; currency: string; usdRate: number | null; adrRatio: number | null; grew?: Record<string, number>; notes?: string[] };

export async function buildForeign({ facts: given, company, splits }: { facts: Record<string, any>; company: { cik: number; symbol: string; name: string; form: string }; splits: Split[] }): Promise<Foreign | null> {
  const notes: string[] = [], cover = coverOf(company.cik);
  let facts: Record<string, Facts> = given;
  // The SEC's combined file can miss the newest annual report; add it from the report itself.
  if (cover?.instance && existsSync(`${ADR}/${cover.instance.accn}.xml.gz`)) {
    facts = {};
    mergeFacts(facts, given);
    mergeFacts(facts, parseForeignInstance(gz(`${ADR}/${cover.instance.accn}.xml.gz`), cover.instance));
  }
  const interim: Report[] = existsSync(`${INTERIM}/${company.cik}.json`) ? JSON.parse(readFileSync(`${INTERIM}/${company.cik}.json`, "utf8")) : [];
  if (interim.length) {
    if (facts === given) { facts = {}; mergeFacts(facts, given); }
    for (const { accn } of interim) mergeFacts(facts, JSON.parse(gz(`${INTERIM}/${accn}.json.gz`)));
  }
  const ifrs = yearlySixK(facts["ifrs-full"] ?? {}), gaap = yearlySixK(facts["us-gaap"] ?? {});
  const { main, since } = rulebook(ifrs, gaap);
  const currency = reportingCurrency([main === "ifrs" ? ifrs : gaap]);
  if (!currency) return null;
  const bank = BANK.test(sicOf(company.cik));
  const own = main === "ifrs" ? ifrsToUs(ifrs, currency, bank) : usInCurrency(gaap, currency);
  const older = main === "ifrs" ? usInCurrency(gaap, currency) : ifrsToUs(ifrs, currency, bank);
  const us = joinHistory(own, older, since);
  for (const tag of OWN_TAGS) if (gaap[tag]) Object.assign(us, usInCurrency({ [tag]: gaap[tag] }, currency));

  // Share counts a thousand or a million times too small or too large by mistake: earnings per share shows the real size.
  const implied = new Map<string, number>();
  for (const f of us.NetIncomeLoss?.units.USD ?? []) {
    const eps = us.EarningsPerShareBasic?.units["USD/shares"]?.find((e) => e.end === f.end && e.start === f.start)?.val;
    if (eps && f.val) implied.set(`${f.start}|${f.end}`, Math.abs(f.val / eps));
  }
  const coverTotal = coverCounts(cover)[0];
  for (const tag of SHARE_ROWS) for (const f of us[tag]?.units.shares ?? []) {
    const size = implied.get(`${f.start}|${f.end}`) ?? coverTotal;
    if (!size || !f.val) continue;
    for (const by of SLIPS) if (size / (f.val * by) > 0.5 && size / (f.val * by) < 2) f.val *= by;
  }

  const listed = ownSplits(us, splits);
  const lastFiled = Math.max(...["NetIncomeLoss", "Assets", "EarningsPerShareBasic"].flatMap((t) => Object.values(us[t]?.units ?? {}).flat()).map((f) => day(f.filed)), 0);
  const build = () => buildStatements(us, listed, bank, false, sicOf(company.cik).startsWith("6"));
  let built = build();
  // Nothing stated for years, or only a sliver smaller than the profit.
  if (bank && main === "ifrs" && built?.annual.rows.revenue.every((v, i, all) => i < all.length - 3 || v === null || (built!.annual.rows.netIncome?.[i] ?? 0) > 1.5 * v)) {
    const parts = bankParts(ifrs, currency);
    if (parts.length) { us.Revenues = { units: { USD: parts } }; built = build(); }
  }
  if (!built || !built.annual.labels.length) return null;
  const { annual } = built;
  // Growth over the 12 months before, taken before any change of share basis below.
  const grew = Object.fromEntries(["revenue", "epsDiluted"].flatMap((k) => { const now = built.ttm.rows[k]?.[0], was = built.before[k]?.[0]; return now != null && was != null && was >= 0.01 ? [[k, now / was - 1]] : []; }));
  let { quarterly, ttm } = built;
  const last = annual.labels.length - 1;

  // Keep quarters only when the company really reports them; a lone half-year or year end isn't a quarterly history.
  const recent = quarterly.rows.netIncome.slice(-5), sales = quarterly.rows.revenue.slice(-5);
  const hasQuarters = quarterly.labels.length >= 4 && recent.filter((v, i) => v !== null || sales[i] !== null).length >= 4;
  if (!hasQuarters) { quarterly = annualOnly(quarterly); notes.push("Only yearly figures are available."); }
  // A half-year update that leaves out key lines would blank or mix the latest column, so fall back to the full year.
  if (KEY_ROWS.some((k) => ttm.rows[k]?.[0] == null && annual.rows[k]?.[last] != null) || (!hasQuarters && ttm.ends[0] <= annual.ends[last])) {
    ttm = { labels: ["TTM"], ends: [annual.ends[last]], rows: Object.fromEntries(Object.entries(annual.rows).map(([k, r]) => [k, [r[last]]])) };
  }
  for (const k of ["sharesBasic", "sharesDiluted"]) if (ttm.rows[k]?.[0] == null) ttm.rows[k] = [annual.rows[k]?.[last] ?? null];

  const told: number | null = HAND[company.cik] ?? ratioFromCover(cover, company.symbol, company.form) ?? facts.dei?.EntityListingDepositoryReceiptRatio?.units.pure?.at(-1)?.val ?? (company.form === "10-K" ? 1 : null);
  // A split of the US-listed share since the last report: the same ordinary shares are now spread over more (or fewer) of them.
  const sinceReport = splits.filter((s) => day(s.date) > Math.max(lastFiled, cover ? day(cover.filed) : 0)).reduce((n, s) => n * s.ratio, 1);
  const adrRatio = told === null ? null : told / sinceReport;

  // Put per-share figures on an ordinary-share basis when a company tags them per American depositary share.
  const tables = [annual, quarterly, ttm];
  // LATAM has 600 billion shares earning a fraction of a cent, which looks like a unit slip to the shared builder. Undo that.
  for (const t of tables) t.labels.forEach((_, i) => {
    const per = t.rows.epsBasic?.[i] ?? t.rows.epsDiluted?.[i], net = t.rows.netIncome?.[i];
    if (!per || !net || net / per <= 0) return;
    for (const k of ["sharesBasic", "sharesDiluted"]) { const v = t.rows[k]?.[i]; if (v) for (const by of SLIPS) if (net / per / v / by > 0.6 && net / per / v / by < 1.6) t.rows[k][i] = v * by; }
  });
  const agree = annual.labels.map((_, i) => (annual.rows.epsBasic[i] ?? NaN) * (annual.rows.sharesBasic[i] ?? NaN) / (annual.rows.netIncome[i] || NaN)).filter((v) => Number.isFinite(v) && v > 0).slice(-6);
  if (told && Math.abs(told - 1) > 0.05 && agree.length) {
    const per = median(agree), same = (v: number) => Math.abs(v / told - 1) < 0.12;
    const average = annual.rows.sharesBasic[last];
    const sharesAsReceipts = !!average && Math.abs(per - 1) < 0.15 && coverCounts(cover).some((n) => same(n / average));
    if (same(per) || sharesAsReceipts) {
      for (const t of tables) for (const k of ["epsBasic", "epsDiluted"]) t.rows[k] = t.rows[k].map((v) => (v === null ? null : v / told));
      if (sharesAsReceipts) for (const t of tables) for (const k of ["sharesBasic", "sharesDiluted"]) t.rows[k] = t.rows[k].map((v) => (v === null ? null : v * told));
      notes.push("Per-share figures were converted from American depositary shares to ordinary shares.");
    }
  }
  for (const t of tables) t.labels.forEach((_, i) => {
    const v = (k: string) => t.rows[k]?.[i] ?? null;
    const net = v("netIncome"), n = v("sharesBasic");
    // Left untagged by some (Vale, for one), but it's simply profit divided by the average share count.
    if (net !== null && n) {
      const basic = net / n;
      if (v("epsBasic") === null && v("epsDiluted") === null) { t.rows.epsBasic[i] = basic; t.rows.epsDiluted[i] = net / (v("sharesDiluted") ?? n); }
      // Ten times out from profit per share is a tagging slip, not a real figure.
      else for (const k of ["epsBasic", "epsDiluted"]) { const e = v(k); if (e !== null && e * basic < 0 && Math.abs(e / basic + 1) < 0.15) t.rows[k][i] = -e; // a loss written without its minus sign
      else if (e !== null && Math.abs(basic) > 0 && (Math.abs(e / basic) > 8 || Math.abs(e / basic) < 0.05)) t.rows[k][i] = null; }
    }
    // Dividends per share often tag just the final dividend, or next year's proposal. Keep those the cash paid out bears out.
    const paid = v("dividendsPaid"), dps = v("dividendPerShare");
    if (dps !== null && n && paid !== null && (dps * n > paid * 1.7 || dps * n < paid * 0.6)) t.rows.dividendPerShare[i] = null;
  });

  if (older && since && annual.ends[0] < since && Object.keys(older).length) notes.push(`Years before ${annual.labels[annual.ends.findIndex((e) => e >= since)] ?? since} follow ${main === "ifrs" ? "US" : "international"} accounting rules, so they may not compare exactly.`);
  let shares = sharesNow(facts, us, listed, cover, annual.rows.sharesBasic[last], ttm.rows.sharesBasic[0]);
  // No count beats a wrong market cap: a handful of founding shares, a symbol that is really a bond or preferred
  // share, or a big reverse split since the report, which small companies tend to follow with a flood of new shares.
  const listedAs = cover && paired(cover.securities).find((s) => s.symbol && bare(s.symbol) === bare(company.symbol))?.title;
  if ((shares !== null && shares < 1e5) || (sinceReport < 0.2 && told === 1) || (listedAs && !isReceipt(listedAs) && !isCommon(listedAs) && /\b(?:notes?|bonds?|debentures?|debt)\b|(?:%|\bseries|cumulative|perpetual).*\bprefer/i.test(listedAs))) shares = null;
  return { annual, quarterly, ttm, shares, currency, usdRate: await usdRate(currency), adrRatio: adrRatio === null ? null : Math.round(adrRatio * 1e6) / 1e6, grew: built.rebased === undefined ? grew : {}, ...(notes.length && { notes }) };
}

/** Ways to read the cover's share counts, likeliest first. Rows can be classes that add up, or a total followed by its classes. */
export function coverCounts(cover: Cover | null): number[] {
  if (!cover?.shares.length) return [];
  // Some list the receipts next to the shares they stand for, which would count those twice.
  const real = cover.shares.filter((s) => !/deposit[ao]ry/i.test(s.member ?? ""));
  if (real.length && real.length < cover.shares.length) cover = { ...cover, shares: real };
  const sum = (l: Cover["shares"]) => l.reduce((n, s) => n + s.val, 0);
  const plainRows = cover.shares.filter((s) => !s.member), classes = cover.shares.filter((s) => s.member);
  const all = sum(cover.shares), total = plainRows.length === 1 && classes.length > 1 && Math.abs(sum(classes) / plainRows[0].val - 1) < 0.02 ? plainRows[0].val : all;
  return [...new Set([total, all, ...(classes.length ? [sum(classes)] : []), ...cover.shares.map((s) => s.val)])];
}

/** Ordinary shares today: the newest cover page, as long as it's in line with the average the company used for its earnings per share. */
function sharesNow(facts: Record<string, Facts>, us: Facts, splits: Split[], cover: Cover | null, yearly: number | null, latest: number | null): number | null {
  const average = latest ?? yearly;
  type Count = { end: string; filed: string; val: number };
  const counts: Count[] = [...Object.values(facts.dei?.EntityCommonStockSharesOutstanding?.units ?? {}).flat(), ...(us.CommonStockSharesOutstanding?.units.shares ?? []), ...(facts["ifrs-full"]?.NumberOfSharesOutstanding?.units.shares ?? [])];
  if (cover?.shares.length) {
    // Several rows are usually share classes that add up, but can include preference shares, so also try each alone.
    for (const val of coverCounts(cover)) counts.push({ end: cover.period, filed: cover.filed, val });
  }
  const now = counts.map((c) => ({ ...c, val: splits.reduce((n, s) => (s.date > c.filed ? n * s.ratio : n), c.val) })).filter((c) => c.val > 0);
  if (!now.length) return average;
  const newest = now.reduce((a, c) => (c.end > a ? c.end : a), "");
  const close = now.filter((c) => day(newest) - day(c.end) < 200).sort((a, b) => (a.end < b.end ? 1 : -1));
  if (average === null) return coverCounts(cover)[0] ?? close[0].val;
  const off = (v: number) => Math.abs(Math.log(v / average));
  const good = close.filter((c) => off(c.val) < Math.log(1.6));
  // Small companies can issue many times their old share count in months, so a far larger new count is believed
  // unless it looks like a slip by a thousand. A far smaller one is a slip or a single class (Alibaba dropped a digit in 2026).
  if (!good.length) return close.filter((c) => c.end === newest).map((c) => c.val).filter((v) => v > average && (v < average * 100 || average < 1e5)).sort((a, b) => a - b)[0] ?? average;
  return good.filter((c) => c.end === good[0].end).sort((a, b) => off(a.val) - off(b.val))[0].val;
}

// ---- Download
async function fetchCovers() {
  if (!process.env.SEC_CONTACT) throw new Error("Set SEC_CONTACT in .env (see .env.example)");
  mkdirSync(ADR, { recursive: true });
  const get = async (url: string, limit = Infinity): Promise<string | null> => {
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await askSec(url, 90000);
        if (res.status === 404) return null;
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        // A few annual reports are enormous, so stop reading at some point.
        const decoder = new TextDecoder(), reader = res.body.getReader();
        let text = "";
        for (let r = await reader.read(); !r.done; r = await reader.read()) {
          text += decoder.decode(r.value, { stream: true });
          if (text.length > limit) { await reader.cancel(); break; }
        }
        return text;
      } catch (e) {
        if (attempt === 4) throw new Error(`${url}: ${(e as Error).message}`);
        await new Promise((r) => setTimeout(r, attempt * 8000));
      }
    }
  };
  const save = (file: string, data: string | Buffer) => { writeFileSync(`${file}.tmp`, data); renameSync(`${file}.tmp`, file); };

  const seen = new Set<number>(), queue: { cik: number; filer: number; symbol: string; filing: Omit<Cover, "securities" | "shares">; doc: string; abroad10K: boolean }[] = [];
  let waiting = 0;
  for (const [cik, , symbol, exchange] of JSON.parse(gz(`${RAW}/tickers.json.gz`)).data) {
    if (!["Nasdaq", "NYSE", "CBOE", "TXSE"].includes(exchange) || seen.has(cik)) continue;
    seen.add(cik);
    const file = `${RAW}/submissions/${cik}.json.gz`;
    if (!existsSync(file)) { waiting++; continue; }
    const s = JSON.parse(gz(file)), r = s.filings.recent;
    const i = r.form.findIndex((f: string) => ["10-K", "20-F", "40-F"].includes(f));
    if (i < 0) continue;
    // Some companies abroad file 10-Ks and still trade as depositary shares (BeOne, for one).
    const abroad = [s.stateOfIncorporation, s.addresses?.business?.stateOrCountry, s.addresses?.business?.countryCode].some((c) => /^[A-Z]\d$/.test(c ?? ""));
    if (r.form[i] === "10-K" && !abroad) continue;
    queue.push({ cik, filer: filerOf(r, i, cik), symbol, abroad10K: r.form[i] === "10-K", doc: r.primaryDocument[i], filing: { accn: r.accessionNumber[i], form: r.form[i], filed: r.filingDate[i], period: r.reportDate[i] } });
  }
  queue.sort((a, b) => Number(a.abroad10K) - Number(b.abroad10K));
  console.log(`${queue.length} companies; ${waiting} not looked up yet`);

  let covers = 0, texts = 0, reports = 0, done = 0;
  const failed: string[] = [];
  for (const { cik, filer, symbol, filing, doc, abroad10K } of queue) {
    const folder = folderOf(filer, filing.accn), file = `${ADR}/${cik}.json`;
    try {
      let cover = coverOf(cik);
      if (cover?.accn !== filing.accn) {
        const html = await get(`${folder}/R1.htm`);
        cover = { ...filing, ...(html ? parseCover(html) : { securities: [], shares: [] }) };
        save(file, JSON.stringify(cover)); covers++;
      }
      if (needsText(cover, symbol)) {
        const html = await get(`${folder}/${doc}`, cover.securities.some((s) => isReceipt(s.title)) ? 4e7 : 5e6);
        const body = html ? plain(html.replace(/<ix:header>[\s\S]*?<\/ix:header>/i, " ").replace(/<(head|style|script)\b[\s\S]*?<\/\1>/gi, " ")) : "";
        cover.text = body.slice(0, 8000);
        cover.mentions = findMentions(body);
        save(file, JSON.stringify(cover)); texts++;
      }
      // Has the SEC's combined file caught up with this report yet?
      const factsFile = `${RAW}/facts/${cik}.json.gz`;
      if (!abroad10K && !cover.instance && cover.checked !== filing.accn && existsSync(factsFile)) {
        const facts = JSON.parse(gz(factsFile)).facts ?? {};
        const has = ["Assets", "ProfitLoss", "NetIncomeLoss", "Equity", "StockholdersEquity"].some((t) => ["ifrs-full", "us-gaap"].some((ns) => Object.values(facts[ns]?.[t]?.units ?? {}).flat().some((f: any) => f.accn === filing.accn)));
        if (!has) {
          const xml = await get(`${folder}/${doc.replace(/\.html?$/, "_htm.xml")}`);
          if (xml) { save(`${ADR}/${filing.accn}.xml.gz`, gzipSync(xml)); cover.instance = { accn: filing.accn, form: filing.form, filed: filing.filed }; reports++; }
        }
        cover.checked = filing.accn;
        save(file, JSON.stringify(cover));
      }
    } catch (e) { failed.push(`${symbol}: ${(e as Error).message}`); }
    if (++done % 50 === 0) console.log(`${done}/${queue.length}: ${covers} covers, ${texts} first pages, ${reports} missing reports`);
  }
  console.log(`Done: ${covers} covers, ${texts} first pages, ${reports} missing reports${failed.length ? `\nProblems (${failed.length}):\n${failed.join("\n")}` : ""}`);
}

/** Half-year and quarterly reports (6-K) with figures that the SEC's combined file leaves out: since early 2026, nearly all of them. */
async function fetchInterim() {
  mkdirSync(INTERIM, { recursive: true });
  const get = async (url: string): Promise<string | null> => {
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await askSec(url);
        if (res.status === 404) return null;
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.text();
      } catch (e) {
        if (attempt === 4) throw new Error(`${url}: ${(e as Error).message}`);
        await new Promise((r) => setTimeout(r, attempt * 8000));
      }
    }
  };
  const queue: { cik: number; filer: number; symbol: string; doc: string; report: Report }[] = [], seen = new Set<number>();
  for (const [cik, , symbol, exchange] of JSON.parse(gz(`${RAW}/tickers.json.gz`)).data) {
    const file = `${RAW}/submissions/${cik}.json.gz`, factsFile = `${RAW}/facts/${cik}.json.gz`;
    if (!["Nasdaq", "NYSE", "CBOE", "TXSE"].includes(exchange) || seen.has(cik) || !existsSync(file) || !existsSync(factsFile)) continue;
    seen.add(cik);
    const r = JSON.parse(gz(file)).filings.recent, from = new Date(Date.now() - 550 * 864e5).toISOString().slice(0, 10);
    const mine = r.form.flatMap((form: string, i: number) => (/^6-K/.test(form) && r.isXBRLNumeric?.[i] && r.filingDate[i] > from ? [i] : []));
    if (!mine.length) continue;
    const have = new Set<string>();
    for (const tags of Object.values(JSON.parse(gz(factsFile)).facts ?? {}) as Facts[]) for (const { units } of Object.values(tags)) for (const list of Object.values(units)) for (const f of list) have.add(f.accn);
    for (const i of mine) if (!have.has(r.accessionNumber[i])) queue.push({ cik, filer: filerOf(r, i, cik), symbol, doc: r.primaryDocument[i], report: { accn: r.accessionNumber[i], form: r.form[i], filed: r.filingDate[i] } });
  }
  const saved = new Map<number, Report[]>(), failed: string[] = [];
  let read = 0, empty = 0;
  const work = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const { cik, filer, symbol, doc, report } = job, file = `${INTERIM}/${report.accn}.json.gz`, folder = folderOf(filer, report.accn);
      try {
        if (!existsSync(file)) {
          let xml = /\.html?$/.test(doc) ? await get(`${folder}/${doc.replace(/\.html?$/, "_htm.xml")}`) : null;
          if (!xml) {
            const names = JSON.parse((await get(`${folder}/index.json`)) ?? "{}").directory?.item?.map((x: { name: string }) => x.name) ?? [], name = instanceName(names);
            xml = name ? await get(`${folder}/${name}`) : null;
          }
          // Only the figures are kept: the full files run to tens of megabytes each.
          writeFileSync(file, gzipSync(JSON.stringify(xml ? upToBalance(parseForeignInstance(xml, report, symbol)) : {}))); read++; if (!xml) empty++;
        }
        saved.set(cik, [...(saved.get(cik) ?? []), report]);
      } catch (e) { failed.push(`${symbol}: ${(e as Error).message}`); }
      if (read && read % 100 === 0) console.log(`${read} interim reports read, ${queue.length} to go`);
    }
  };
  console.log(`${queue.length} interim reports missing from the combined files`);
  await Promise.all([1, 2, 3, 4].map(work));
  for (const [cik, list] of saved) writeFileSync(`${INTERIM}/${cik}.json`, JSON.stringify(list));
  console.log(`Done: ${read} read, ${empty} without figures${failed.length ? `\nProblems (${failed.length}):\n${failed.join("\n")}` : ""}`);
}

if (process.argv[1]?.endsWith("pipeline/foreign.ts") && process.argv.includes("--fetch")) { if (!process.argv.includes("--interim")) await fetchCovers(); await fetchInterim(); }
