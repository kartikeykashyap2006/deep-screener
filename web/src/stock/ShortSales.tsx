// Shares sold short: how many people bet on a fall, count by count since 2021.
import type { Company } from "../../../shared/types.ts";
import { date, fixed, NONE, percent, short } from "../format.ts";
import { Term } from "../ui.tsx";
import { Lines } from "./Lines.tsx";
import { helpFor, useSector } from "./shared.tsx";

export function ShortSales({ company }: { company: Company }) {
  const s = company.shorts, { data, row, of, sector } = useSector(company);
  if (!s) return null;
  const at = (id: string) => (data && row >= 0 ? data.values[id]?.[row] ?? null : null), share = at("shortShare"), usual = of("shortShare"), n = s.days.length;
  const back = (days: number) => { const t = Date.parse(s.days[n - 1]) - days * 864e5, i = s.days.findIndex((d) => Math.abs(Date.parse(d) - t) < 10 * 864e5); return i < 0 || !s.shares[i] ? null : s.shares[n - 1] / s.shares[i] - 1; };
  const facts: [string, string, string][] = [
    ["Shares sold short", "Shares borrowed and sold by people who expect to buy them back cheaper.", short(s.shares[n - 1])],
    ["Share of the company", helpFor("shortShare"), percent(share, 1)],
    ["Days to cover", helpFor("shortCover"), s.cover[n - 1] === null ? NONE : fixed(s.cover[n - 1], 1)],
    ["Since the count before", helpFor("shortChange"), percent(at("shortChange"), 1, true)],
    ["Over a year", "The change in the number of shares sold short, adjusted for splits.", percent(back(365), 1, true)],
  ];
  return (
    <section>
      <h2>Bets against the shares</h2>
      <p>{share === null ? <>{short(s.shares[n - 1])} shares were sold short</> : <><b>{percent(share, 1)}</b> of the company's shares were sold short</>} on {date(s.days[n - 1])}{share !== null && usual !== null && sector ? <>, {share > usual * 1.25 ? "more than" : share < usual * 0.75 ? "less than" : "about"} the usual {percent(usual, 1)} for the {sector} sector</> : null}.</p>
      <dl className="stk-stats">{facts.map(([k, help, v]) => <div key={k}><dt><Term help={help}>{k}</Term></dt><dd>{v}</dd></div>)}</dl>
      {n > 5 && <Lines name="Shares sold short" times={s.days.map((d) => Date.parse(d))} series={[{ name: "Shares sold short", values: s.shares }]} format={(v) => short(v)} tick={(v) => short(v, "", v < 1e7 && v % 1e6 ? 1 : 0)} when={(t) => date(new Date(t).toISOString().slice(0, 10))} fromZero />}
      <p className="dim small">People also sell short to protect another investment, so a high number is not always a bet that the company will do badly. FINRA counts twice a month and publishes about two weeks later. Past counts are adjusted for splits.</p>
    </section>
  );
}
