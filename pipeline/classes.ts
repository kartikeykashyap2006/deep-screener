// Companies with several share classes give earnings per share and share counts per class, which the
// SEC's combined file leaves out. These come from the yearly reports themselves.
import { filerOf, folderOf } from "./listed.ts";
import type { ClassFact, Report } from "./instance.ts";
import type { Fact, Facts } from "./statements.ts";

const DILUTED = ["WeightedAverageNumberOfDilutedSharesOutstanding", "WeightedAverageNumberOfShareOutstandingBasicAndDiluted", "WeightedAverageNumberOfSharesOutstandingBasicAndDiluted", "WeightedAverageNumberOfSharesOutstandingBasic", "WeightedAverageLimitedPartnershipUnitsOutstandingDiluted", "WeightedAverageLimitedPartnershipUnitsOutstanding"];
const EPS = ["EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted", "EarningsPerShareBasic", "NetIncomeLossNetOfTaxPerOutstandingLimitedPartnershipUnitDiluted", "NetIncomeLossPerOutstandingLimitedPartnershipUnitBasicNetOfTax"];
export const CLASS_TAGS = new Set([...DILUTED, ...EPS]);
const PROFIT = ["NetIncomeLossAvailableToCommonStockholdersDiluted", "NetIncomeLossAvailableToCommonStockholdersBasic", "NetIncomeLoss"];
const isYear = (f: { start?: string; end: string }) => !!f.start && Math.abs((Date.parse(f.end) - Date.parse(f.start)) / 864e5 - 364) < 12;

/** True when recent yearly reports give no company-wide diluted share count. */
export function needsClassHistory(gaap: Facts): boolean {
  const years = (tags: string[]) => tags.flatMap((t) => Object.values(gaap[t]?.units ?? {}).flat()).filter((f) => isYear(f) && /^10-K/.test(f.form)).map((f) => f.end).sort();
  const profit = years(["NetIncomeLoss", "ProfitLoss"]).at(-1), shares = years(DILUTED.slice(0, 4)).at(-1) ?? "";
  return !!profit && shares < profit;
}

export type Get = { text: (file: string, url: string) => Promise<void>; json: (url: string) => Promise<any> };
/** Saves the newest 10-K and every third one before it: each covers three years, or only two of what is owned and owed (`balances`). */
export async function classReports(raw: string, cik: number, recent: any, get: Get, abroad = false, balances = false): Promise<Report[]> {
  const filings = recent.form.map((form: string, i: number) => ({ form, i })).filter((x: any) => x.form === "10-K" || (abroad && /^[24]0-F$/.test(x.form)))
    .filter((x: any, n: number) => n % (x.form === "40-F" || balances ? 2 : 3) === 0).slice(0, balances ? 7 : 5) // each covers three years, a Canadian one two;
  const saved: Report[] = [];
  for (const { form, i } of filings) {
    const accn = recent.accessionNumber[i], filed = recent.filingDate[i], folder = folderOf(filerOf(recent, i, cik), accn);
    if (filed < "2011-06") break;
    try {
      let doc = recent.primaryDocument[i].replace(/\.html?$/, "_htm.xml");
      if (filed < "2019-09" || !recent.isInlineXBRL?.[i]) {
        const names: string[] = (await get.json(`${folder}/index.json`)).directory.item.map((x: any) => x.name);
        doc = names.find((n) => /-\d{8}\.xml$/.test(n)) ?? names.find((n) => n.endsWith("_htm.xml")) ?? "";
      }
      if (!doc) continue;
      await get.text(`${raw}/reports/${accn}.xml.gz`, `${folder}/${doc}`);
      saved.push({ accn, form, filed });
    } catch { /* an old report without machine-readable figures */ }
  }
  return saved;
}

/** Adds company-wide yearly EPS and share counts worked out from the classes, only where they square with profit. */
export function fillFromClasses(gaap: Facts, list: ClassFact[], symbol: string): void {
  const wanted = /-([A-Z])$/.exec(symbol)?.[1] ?? "A", own = new RegExp(`Class${wanted}|CommonStockMember|CommonUnit|LimitedPartner|CommonShares`);
  // Berkshire's older reports give class A figures only. One of those is 1,500 of the B shares we price.
  if (symbol === "BRK-B") {
    for (const tag of [...DILUTED, ...EPS]) for (const list of Object.values(gaap[tag]?.units ?? {})) for (const f of list) {
      if (EPS.includes(tag) ? Math.abs(f.val) > 300 : f.val < 1e7) f.val *= EPS.includes(tag) ? 1 / 1500 : 1500;
    }
  }
  const have = new Set(DILUTED.slice(0, 4).flatMap((t) => gaap[t]?.units.shares ?? []).map((f) => `${f.start}|${f.end}`));
  const periods = new Map<string, ClassFact[]>();
  for (const f of list) if (isYear(f)) { const key = `${f.start}|${f.end}`; periods.set(key, [...(periods.get(key) ?? []), f]); }
  for (const [key, facts] of periods) {
    if (have.has(key)) continue;
    const [start, end] = key.split("|"), newest = facts.map((f) => f.filed).sort().at(-1)!, accn = facts.find((f) => f.filed === newest)!.accn;
    const now = facts.filter((f) => f.accn === accn);
    const value = (tags: string[], member: string) => { for (const t of tags) { const f = now.find((x) => x.tag === t && x.member === member); if (f) return f.val; } return null; };
    const profit = PROFIT.flatMap((t) => { const f = (gaap[t]?.units.USD ?? []).filter((x) => x.start === start && x.end === end).sort((a, b) => a.filed.localeCompare(b.filed)).at(-1); return f ? [f.val] : []; });
    const squares = (eps: number, shares: number) => profit.some((p) => Math.abs(p / eps / shares - 1) < 0.1);
    const rows = [...new Set(now.map((f) => f.member))].map((member) => ({ member, eps: value(EPS, member), shares: value(DILUTED, member) })).filter((r) => r.eps && !/preferred|restricted/i.test(r.member));
    if (!rows.length) continue;
    const whole = rows.find((r) => own.test(r.member) && r.shares && squares(r.eps!, r.shares));
    const same = rows.length > 1 && rows.every((r) => r.shares && Math.abs(r.eps! / rows[0].eps! - 1) < 0.02), sum = rows.reduce((s, r) => s + (r.shares ?? 0), 0);
    const pick = whole ? { eps: whole.eps!, shares: whole.shares! } : same && squares(rows[0].eps!, sum) ? { eps: rows[0].eps!, shares: sum } : null;
    if (!pick) continue;
    const add = (tag: string, unit: string, val: number) => {
      const fact: Fact = { start, end, val, accn, fy: null, fp: null, form: "10-K", filed: newest };
      ((gaap[tag] ??= { units: {} }).units[unit] ??= []).push(fact);
    };
    add(DILUTED[0], "shares", pick.shares);
    if (!(gaap.EarningsPerShareDiluted?.units["USD/shares"] ?? []).some((f) => f.start === start && f.end === end)) add(EPS[0], "USD/shares", pick.eps);
  }
}
