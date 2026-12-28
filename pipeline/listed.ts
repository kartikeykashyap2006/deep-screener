// Which listed names are operating companies, and what kind of report they file.

/** The company's yearly form. The newest one wins, for companies that switched. A company too new to have filed one gets the kind it will file, going by its other reports. Null for funds and for anyone who files no financial reports. */
export function formOf(forms: string[]): string | null {
  const yearly = forms.find((f) => f === "10-K" || f === "20-F" || f === "40-F");
  if (yearly) return yearly;
  if (forms.some((f) => /^(N-|NPORT|497|485|24F)/.test(f))) return null;
  return forms.includes("10-Q") ? "10-K" : forms.includes("6-K") ? "20-F" : null;
}

type Recent = Record<string, unknown[]>;
/** The SEC keeps a filing under the number of the entity that made it. */
export const folderOf = (cik: number, accn: string) => `https://www.sec.gov/Archives/edgar/data/${cik}/${accn.replaceAll("-", "")}`;
/** The entity behind filing `i`: an older one for filings added by joinFilings. */
export const filerOf = (recent: any, i: number, cik: number): number => recent.filer?.[i] || cik;

/** Adds the older entity's filings since a day to the newer one's, newest first. False when there was nothing to add. */
export function joinFilings(recent: Recent, older: Recent | undefined, since: string, filer: number): boolean {
  const has = new Set(recent.accessionNumber), add = (older?.accessionNumber ?? []).flatMap((a, i) => (has.has(a) || String(older!.filingDate[i]) < since ? [] : [i]));
  if (!add.length) return false;
  const count = recent.accessionNumber.length, all = [...Array.from({ length: count }, (_, i) => ({ from: recent, i })), ...add.map((i) => ({ from: older!, i }))].sort((a, b) => String(b.from.filingDate[b.i]).localeCompare(String(a.from.filingDate[a.i])));
  older!.filer = older!.accessionNumber.map(() => filer);
  recent.filer ??= recent.accessionNumber.map(() => 0);
  for (const key of Object.keys(recent)) recent[key] = all.map(({ from, i }) => from[key]?.[i] ?? "");
  return true;
}
