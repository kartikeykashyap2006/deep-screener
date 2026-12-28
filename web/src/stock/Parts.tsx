// What the company does, and where its sales come from: by product, business or region. Both from its yearly reports.
import { memo, useState } from "react";
import type { Company, PartsBy, Value } from "../../../shared/types.ts";
import { Bars } from "../Bars.tsx";
import { date, NONE, percent, short } from "../format.ts";
import { Change, Segments } from "../ui.tsx";

/** `revenue` and `income` are the last 12 months in dollars. */
export const AboutCompany = memo(function AboutCompany({ company, revenue, income }: { company: Company; revenue: Value; income: Value }) {
  const { about: a, annual } = company, staff = a?.staff, end = annual.ends.at(-1);
  if (!a) return null;
  const facts: [string, string][] = [
    ...(staff ? [["Employees", staff.toLocaleString("en-US")], ...(staff >= 10 && revenue ? [["Revenue per employee", short(revenue / staff, "$", 0)]] : []), ...(staff >= 10 && income ? [["Profit per employee", short(income / staff, "$", 0)]] : [])] as [string, string][] : []),
    ...(end ? [["Fiscal year ends", new Date(`${end}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" })] as [string, string]] : []),
  ];
  const link = `https://www.sec.gov/Archives/edgar/data/${company.cik}/${a.accn.replaceAll("-", "")}/${a.accn}-index.htm`;
  return (
    <section className="stk-section stk-about" aria-labelledby="about-company">
      <h2 id="about-company">What it does</h2>
      {a.text && <p>{a.text}</p>}
      <dl>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <p className="dim small">{a.text ? "In the company's own words, shortened, from" : "From"} its <a href={link} target="_blank" rel="noreferrer">{/^(10-K|20-F|40-F)/.test(a.form) ? "yearly report" : /^[SF]-4/.test(a.form) ? "merger papers" : "prospectus"}</a> of {date(a.filed)}.</p>
    </section>
  );
});

const KINDS: [keyof PartsBy, string][] = [["product", "Products"], ["business", "Businesses"], ["region", "Regions"]];
const REST = { product: "Not split up", business: "Other, and sales between businesses", region: "Everywhere else" };
const FEW = 8;

export const SalesParts = memo(function SalesParts({ c }: { c: Company }) {
  const kinds = KINDS.filter(([k]) => c.parts?.[k]?.rows.length), [picked, setPicked] = useState<keyof PartsBy | null>(null), [open, setOpen] = useState<string | null>(null), [all, setAll] = useState(false);
  // "Products" against "Services" says little, so the businesses come first then.
  const plain = c.parts?.product?.rows.every((r) => /^(?:net )?(?:products?|services?|subscriptions?|goods|other)\b/i.test(r.name)) && (c.parts.business?.rows.length ?? 0) > 1;
  const kind = kinds.find(([k]) => k === (picked ?? (plain ? "business" : "product")))?.[0] ?? kinds[0]?.[0], part = kind && c.parts?.[kind];
  if (!kind || !part) return null;

  const n = part.ends.length - 1, year = (end: string) => c.annual.labels[c.annual.ends.findIndex((e) => Math.abs(Date.parse(e) - Date.parse(end)) < 9 * 864e5)] ?? end.slice(0, 4);
  const rows = [...part.rows.map((r) => ({ ...r, rest: false })), ...(part.rest?.[n] ? [{ name: REST[kind], values: part.rest, profit: undefined, rest: true }] : [])];
  const total = rows.reduce((a, r) => a + (r.values[n] ?? 0), 0), most = Math.max(...rows.map((r) => r.values[n] ?? 0));
  const now = rows.filter((r) => r.values[n] !== null), shown = all || now.length <= FEW + 1 ? now : now.slice(0, FEW);
  const growth = (v: Value[]): Value => { const a = v[n - 1], b = v[n]; return a != null && b != null && a > 0 && b >= 0 ? b / a - 1 : null; };
  /** Average yearly change from the first year a line was reported, when that is three years back or more. */
  const since = (v: Value[]) => {
    const i = v.findIndex((x) => x !== null && x > 0), a = v[i], b = v[n], years = i < 0 ? 0 : (Date.parse(part.ends[n]) - Date.parse(part.ends[i])) / 3.15576e10;
    return years > 2.5 && a != null && b != null && b > 0 ? <p className="dim small"><Change value={(b / a) ** (1 / Math.round(years)) - 1} digits={1} /> a year since {year(part.ends[i])}.</p> : null;
  };
  return (
    <section className="stk-section" aria-labelledby="sales-parts">
      <div className="controls"><h2 id="sales-parts">Where the sales come from</h2>
        {kinds.length > 1 && <Segments label="Split sales by" options={kinds} value={kind} onChange={(k) => { setPicked(k); setOpen(null); setAll(false); }} />}
      </div>
      <p className="dim small">{year(part.ends[n])}, to {date(part.ends[n])}: sales, share of all sales, and change from the year before. Select a line for its history.</p>
      <ul className="stk-parts">
        {shown.map((r) => {
          const v = r.values[n]!, gain = r.profit?.[n], on = open === r.name;
          return (
            <li key={r.name}>
              <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : r.name)}>
                <span className="stk-part">{r.name}{gain != null && <small>{gain < 0 ? "Loss" : "Profit"} {short(Math.abs(gain), "$")}{gain > 0 && v > 0 ? `, ${percent(gain / v, 0)} of its sales` : ""}</small>}</span>
                <span className="stk-bar" aria-hidden="true"><i style={{ width: `${most > 0 ? Math.max(0, v / most) * 100 : 0}%` }} /></span>
                <b>{short(v, "$")}</b>
                <span>{total > 0 ? percent(v / total, v / total < 0.0995 ? 1 : 0) : NONE}</span>
                {r.rest ? <span /> : <Change value={growth(r.values)} digits={1} />}
              </button>
              {on && <div className="stk-parts-open">{!r.rest && since(r.values)}<div className={r.profit ? "stk-two" : undefined}>
                <Bars small name="Sales" labels={part.ends.map(year)} values={r.values} format={(x) => short(x, "$")} tick={(x) => short(x, "$", 0)} />
                {r.profit && <Bars small name="Profit" labels={part.ends.map(year)} values={r.profit} format={(x) => short(x, "$")} tick={(x) => short(x, "$", 0)} />}
              </div></div>}
            </li>
          );
        })}
      </ul>
      {now.length > shown.length && <button type="button" onClick={() => setAll(true)}>Show {now.length - shown.length} more</button>}
      <p className="dim small">Names and splits are the company's own, from its yearly reports to the SEC. {kind === "business" && now.some((r) => r.profit) ? "Profit is before costs the company doesn't assign to a business." : ""}</p>
    </section>
  );
});
