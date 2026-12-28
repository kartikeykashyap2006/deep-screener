// Finds and saves the filed reports that the SEC's combined file doesn't cover yet.
import { writeFileSync } from "node:fs";
import { classReports, needsClassHistory, type Get } from "./classes.ts";
import { filerOf, folderOf } from "./listed.ts";
import { needsClassShares, type Report } from "./instance.ts";
import type { Facts } from "./statements.ts";

/** The machine-readable file in a report's folder: usually named after the main page, sometimes not. */
export const instanceName = (names: string[]): string | null =>
  names.find((n) => n.endsWith("_htm.xml")) ?? names.find((n) => /-\d{8}\.xml$/.test(n)) ?? null;

/** Saves any of the last four reports whose figures are missing. Returns what couldn't be read. */
export async function saveReports(raw: string, cik: number, recent: any, facts: Record<string, Facts>, get: Get, ownLabels = false, ownDebt = false): Promise<string[]> {
  const have = new Set<string>(), problems: string[] = [];
  for (const tag of ["NetIncomeLoss", "ProfitLoss", "Assets", "StockholdersEquity", "IncomeTaxExpenseBenefit"]) {
    for (const list of Object.values(facts["us-gaap"]?.[tag]?.units ?? {})) for (const f of list) have.add(f.accn);
  }
  const latest = recent.form.map((form: string, i: number) => ({ form, i })).filter((x: any) => /^10-[KQ]$/.test(x.form)).slice(0, 4);
  // Share counts split by class are only in the report itself, so read the newest one for those.
  const wanted = latest.filter(({ i }: any, n: number) => ownLabels || !have.has(recent.accessionNumber[i]) || (n === 0 && needsClassShares(facts)));
  const saved: Report[] = [];
  for (const { form, i } of wanted) {
    const accn = recent.accessionNumber[i], filed = recent.filingDate[i], folder = folderOf(filerOf(recent, i, cik), accn);
    if (filed < "2009-06") continue; // before machine-readable reports
    const save = (doc: string) => get.text(`${raw}/reports/${accn}.xml.gz`, `${folder}/${doc}`);
    try {
      try { await save(recent.primaryDocument[i].replace(/\.html?$/, "_htm.xml")); }
      catch (e) {
        if (!/HTTP 404/.test((e as Error).message)) throw e;
        const doc = instanceName((await get.json(`${folder}/index.json`)).directory.item.map((x: any) => x.name));
        if (!doc) { problems.push(`${form} of ${filed} has no machine-readable figures`); continue; }
        await save(doc);
      }
      saved.push({ accn, form, filed });
    } catch (e) { problems.push((e as Error).message); }
  }
  if (ownLabels || needsClassHistory(facts["us-gaap"] ?? {})) {
    const yearly = await classReports(raw, cik, recent, get, ownLabels, ownDebt);
    saved.push(...yearly.filter((y) => !saved.some((s) => s.accn === y.accn)));
  }
  writeFileSync(`${raw}/reports/${cik}.json`, JSON.stringify(saved));
  return problems;
}
