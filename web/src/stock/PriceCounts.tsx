// Turns a price around: how fast must the company grow for a buyer today to earn a given return?
import { useMemo } from "react";
import type { Company, Value } from "../../../shared/types.ts";
import { fixed, percent } from "../format.ts";
import { Change, Segments, Term } from "../ui.tsx";
import { cellOf, special, today, yearsBefore } from "./calc.ts";
import { neededGrowth } from "./counting.ts";
import { useParam } from "./shared.tsx";

const BASES = [["freeCashFlow", "Free cash flow"], ["epsDiluted", "Earnings"]] as const, WANTED = [["8", "8%"], ["10", "10%"], ["12", "12%"], ["15", "15%"]] as const, EXITS = [["10", "10×"], ["15", "15×"], ["20", "20×"], ["25", "25×"], ["30", "30×"]] as const;
const YEARS = 10;

export function CountingOn({ company, c, price }: { company: Company; c: Company; price?: number }) {
  const lender = special(company), choices = lender === "bank" || lender === "insurer" ? BASES.slice(1) : BASES;
  const now = useMemo(() => today(c, price), [c, price]), able = choices.filter(([k]) => (k === "freeCashFlow" ? now.pfcf : now.pe) !== null);
  const [asked, setBase] = useParam("on", BASES.map(([k]) => k), "freeCashFlow"), [wanted, setWanted] = useParam("want", WANTED.map(([k]) => k), "10"), [exit, setExit] = useParam("exit", EXITS.map(([k]) => k), "15");
  const base = able.find(([k]) => k === asked) ?? able[0];
  if (!price) return null;
  if (!base) return <section className="stk-section"><h2>What growth is this price counting on?</h2><p className="dim">This can only be worked out for a company with a profit or free cash flow. {c.name} had neither over the last 12 months, so the price rests on earnings still to come.</p></section>;

  const [key, name] = base, word = name.toLowerCase(), multiple = (key === "freeCashFlow" ? now.pfcf : now.pe)!, need = neededGrowth(multiple, Number(wanted) / 100, Number(exit), YEARS);
  const t = c.annual, each = (i: number): Value => { const v = cellOf(t, key, i), n = key === "epsDiluted" ? 1 : cellOf(t, "sharesDiluted", i); return v === null || !n ? null : v / n; };
  const past = (years: number): Value => { const i = t.ends.length - 1, j = yearsBefore(t, i, years), a = j < 0 ? null : each(j), b = each(i); return a !== null && b !== null && a > 0 && b > 0 ? (b / a) ** (1 / years) - 1 : null; };
  const rows: [string, Value][] = [["Its last 5 years", past(5)], ["Its last 10 years", past(10)]];
  return (
    <section className="stk-section" aria-labelledby="counting-on">
      <h2 id="counting-on">What growth is this price counting on?</h2>
      <p className="dim small">The sum turned around: pick the yearly return a buyer hopes for, and see how fast {word} per share would have to grow for {YEARS} years to deliver it.</p>
      <div className="stk-asks">
        {able.length > 1 && <div><span className="dim small">Based on</span><Segments label="Based on" options={able} value={key} onChange={setBase} /></div>}
        <div><span className="dim small"><Term help="The yearly gain a buyer at today's price hopes to earn. The S&P 500 has made about 10% a year over the long run.">Return hoped for</Term></span><Segments label="Return hoped for" options={WANTED} value={wanted} onChange={setWanted} /></div>
        <div><span className="dim small"><Term help={`What a buyer pays in ten years for each dollar of ${word}. Slower-growing companies usually get a lower number. The long-run middle for US companies is around 15 to 20.`}>Price in ten years</Term></span><Segments label={`Price in ten years, times ${word}`} options={EXITS} value={exit} onChange={setExit} /></div>
      </div>
      <p className="stk-lead" aria-live="polite">
        {need === null ? <>At ${fixed(price)}, no believable growth rate gives {wanted}% a year.</>
          : <>At ${fixed(price)}, or {fixed(multiple, 1)} times {word}, a return of {wanted}% a year needs {word} per share to {need < 0 ? <>shrink by no more than <b>{percent(-need, 1)}</b></> : <>grow <b>{percent(need, 1)}</b></>} a year for {YEARS} years.</>}
      </p>
      {rows.some(([, v]) => v !== null) && <dl className="stk-stats">{rows.filter(([, v]) => v !== null).map(([k, v]) => <div key={k}><dt>{k}</dt><dd><Change value={v} digits={1} /> a year</dd></div>)}</dl>}
      <p className="dim small">Counts every dollar of {word} as the owner's, whether paid out or kept. A sum to test your own view with, not a forecast or a fair price. One unusual year can bend the result.</p>
    </section>
  );
}
