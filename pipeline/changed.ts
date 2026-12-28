// Which companies filed something new, from the SEC's list of each day's filings. Lets an update skip all the others.
const BASE = "https://www.sec.gov/Archives/edgar/daily-index", DAY = 864e5;
/** Reports, news, offers and changes of listing. Not the thousands of insider and fund forms filed every day. */
const TELLING = /^(?:10-|20-F|40-F|6-K|8-K|S-|F-|424B|8-A|25|15-|DEF|N-CSR)/;
/** Further back than this, everything is downloaded again. */
export const REACH = 45;

const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Adds the newest filing day per company from one day's list: `CIK|Company|Form|Date|File`. */
export function readDay(text: string, into: Map<number, string>): void {
  for (const line of text.split("\n")) {
    const [cik, , form, filed] = line.split("|");
    if (!/^\d+$/.test(cik) || !form || !TELLING.test(form)) continue;
    const date = /^\d{8}/.test(filed) ? `${filed.slice(0, 4)}-${filed.slice(4, 6)}-${filed.slice(6, 8)}` : filed.trim();
    if (date > (into.get(Number(cik)) ?? "")) into.set(Number(cik), date);
  }
}

/** A saved copy is still good when nothing was filed on or after the day before it was saved, and it isn't too old to tell. */
export const stillGood = (saved: number, filed: string | undefined, now = Date.now()) => now - saved < (REACH - 2) * DAY && (filed === undefined || filed < dayOf(saved - DAY));

/** The newest filing day of every company that filed in the last `REACH` days. */
export async function filedLately(get: (url: string) => Promise<string>, now = Date.now()): Promise<Map<number, string>> {
  const out = new Map<number, string>(), from = dayOf(now - REACH * DAY).replaceAll("-", "");
  const quarters = new Set([now - REACH * DAY, now].map((ms) => { const d = new Date(ms); return `${d.getUTCFullYear()}/QTR${Math.floor(d.getUTCMonth() / 3) + 1}`; }));
  let read = 0;
  for (const quarter of quarters) {
    // Asking for a day without a list looks the same as being refused, so only take the days the SEC says it has.
    const names: string[] = JSON.parse(await get(`${BASE}/${quarter}/index.json`)).directory.item.map((f: { name: string }) => f.name);
    for (const name of names) {
      const day = /^master\.(\d{8})\.idx$/.exec(name)?.[1];
      if (day && day >= from) { readDay(await get(`${BASE}/${quarter}/${name}`), out); read++; }
    }
  }
  if (read < REACH / 3) throw new Error(`Only ${read} daily lists found, too few to rely on`);
  return out;
}
