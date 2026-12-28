// Sums for the Holdings tab, and reading and writing holdings files.
import type { UserData, Value } from "../../../shared/types.ts";
import type { Quotes } from "./quotes.ts";

export type Holding = UserData["holdings"][number];
export type Position = Holding & { price: Value; value: Value; day: Value; gain: Value; gainRatio: Value };

export function positions(holdings: Holding[], quotes: Quotes): Position[] {
  return holdings.map((h) => {
    const q = quotes[h.symbol], value = q ? q.price * h.shares : null;
    const gain = value === null || h.cost === null ? null : value - h.cost * h.shares;
    return { ...h, price: q?.price ?? null, value, day: q ? (q.price - q.previousClose) * h.shares : null, gain, gainRatio: gain !== null && h.cost ? gain / (h.cost * h.shares) : null };
  });
}

/** Gains count only holdings with a cost, and everything counts only holdings with a price. The rest are counted so the page can say so. */
export function totals(rows: Position[]) {
  let value = 0, day = 0, gain = 0, paid = 0;
  for (const r of rows) {
    if (r.value === null) continue;
    value += r.value; day += r.day ?? 0;
    if (r.gain !== null) { gain += r.gain; paid += r.value - r.gain; }
  }
  const priced = rows.filter((r) => r.value !== null), costed = priced.filter((r) => r.gain !== null);
  return {
    value: priced.length ? value : null, day: priced.length ? day : null, dayRatio: value - day > 0 ? day / (value - day) : null,
    gain: costed.length ? gain : null, gainRatio: costed.length && paid > 0 ? gain / paid : null, noPrice: rows.length - priced.length, noCost: priced.length - costed.length,
  };
}

/** Value held in each group, largest first: [name, value, share of the whole]. */
export function split(rows: Position[], groupOf: (symbol: string) => string): [string, number, number][] {
  const sums = new Map<string, number>();
  for (const r of rows) if (r.value) sums.set(groupOf(r.symbol), (sums.get(groupOf(r.symbol)) ?? 0) + r.value);
  const all = [...sums.values()].reduce((a, b) => a + b, 0);
  return [...sums].map(([k, v]): [string, number, number] => [k, v, v / all]).sort((a, b) => b[1] - a[1]);
}

/** Splits a CSV file into cells, whichever separator it uses. */
export function parseCsv(text: string): string[][] {
  // A broker may put the account name above the headings, so look at the heading row itself when there is one.
  const lines = text.split(/\r?\n/), first = lines.find((l) => /(^|[,;\t"\s])(symbol|ticker)/i.test(l) && /[,;\t]/.test(l)) ?? lines[0] ?? "", by = [",", ";", "\t"].reduce((a, b) => (first.split(b).length > first.split(a).length ? b : a));
  const rows: string[][] = [[]];
  let cell = "", quoted = false;
  const end = () => { rows.at(-1)!.push(cell.trim()); cell = ""; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === by) end();
    else if (c === "\n") { end(); rows.push([]); }
    else if (c !== "\r" && c !== "\ufeff") cell += c;
  }
  end();
  return rows.filter((r) => r.some((v) => v !== ""));
}

const amount = (text: string | undefined): Value => {
  const clean = (text ?? "").replace(/[$,\s]/g, "");
  return clean !== "" && Number.isFinite(Number(clean)) ? Number(clean) : null;
};
const day = (text: string | undefined): string | undefined => {
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text ?? ""), iso = us ? `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}` : /^\d{4}-\d{2}-\d{2}/.exec(text ?? "")?.[0];
  return iso && !Number.isNaN(Date.parse(iso)) ? iso : undefined;
};
export const TICKER = /^[A-Z][A-Z0-9-]{0,9}$/;
export const ticker = (text: string) => text.trim().replace(/^'/, "").toUpperCase().replace(/[./]/, "-");

/** Finds tickers, share counts and costs in a file from a broker or from our own export. */
export function readHoldings(text: string): { found: Omit<Holding, "id">[]; skipped: number; problem?: string } {
  const rows = parseCsv(text), column = (head: string[], ...names: RegExp[]) => { for (const n of names) { const i = head.findIndex((h) => n.test(h)); if (i >= 0) return i; } return -1; };
  const at = rows.findIndex((r) => column(r.map((v) => v.toLowerCase()), /^(symbol|ticker)/) >= 0 && r.length > 1);
  if (at < 0) return { found: [], skipped: 0, problem: "The file needs a heading row with Symbol and Shares." };
  const head = rows[at].map((v) => v.toLowerCase());
  const symbol = column(head, /^(symbol|ticker)/), shares = column(head, /^(shares|quantity|qty|units)/, /shares|quantity/);
  const each = column(head, /^(average|avg).*(cost|price)/, /(cost|price).*(per|\/) ?share/, /^(unit cost|purchase price|price paid|cost)$/), whole = column(head, /cost basis|total cost/), bought = column(head, /date/);
  if (shares < 0) return { found: [], skipped: 0, problem: "The file needs a Shares or Quantity column." };
  const found: Omit<Holding, "id">[] = [];
  let skipped = 0;
  for (const r of rows.slice(at + 1)) {
    const s = ticker(r[symbol] ?? ""), n = amount(r[shares]);
    if (!TICKER.test(s) || !n || n < 0) { skipped++; continue; }
    const total = whole < 0 || whole === each ? null : amount(r[whole]), cost = each >= 0 ? amount(r[each]) : total === null ? null : total / n, date = day(r[bought]);
    found.push({ symbol: s, shares: n, cost: cost !== null && cost >= 0 ? cost : null, ...(date && { date }) });
  }
  return { found, skipped, problem: found.length ? undefined : "No holdings could be read from that file." };
}
