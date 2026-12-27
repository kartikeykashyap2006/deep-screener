import { useMemo } from "react";
import type { Company, Value } from "../../../shared/types.ts";
import { Bars } from "../Bars.tsx";
import { date, fixed, short } from "../format.ts";
import { Term } from "../ui.tsx";
import { special, today } from "./calc.ts";
import { altman, areas, passed, piotroski, yearly, type Check } from "./checks.ts";
import { Lines } from "./Lines.tsx";
import { ForeignNote, helpFor, useBasics, useSector, useUsual } from "./shared.tsx";

const ZONE = { safer: "Safer zone", grey: "Grey zone", distress: "Distress zone" };

function CheckRow({ check }: { check: Check }) {
  const [mark, word, look] = check.pass === null ? ["–", "Couldn't be checked", "stk-unknown"] : check.pass ? ["✓", "Passed", "stk-yes"] : ["✕", "Not passed", "stk-no"];
  return <li><span className={`stk-mark ${look}`} role="img" aria-label={word}>{mark}</span><span className="stk-what">{check.name}<small>{check.rule}</small></span><span className="stk-numbers">{check.numbers}</span></li>;
}
const count = (list: Check[]) => { const known = list.filter((c) => c.pass !== null), open = list.length - known.length; return `${known.filter((c) => c.pass).length} of ${known.length} checks passed${open ? `, ${open} couldn't be checked` : ""}`; };

export default function Health({ company, price }: { company: Company; price?: number }) {
  const basics = useBasics(company), { c, dividends, error } = basics, usual = useUsual(basics), sector = useSector(company), kind = special(company), lender = kind === "bank" || kind === "insurer";
  const fixedParts = useMemo(() => ({ t: yearly(c), nine: piotroski(c) }), [c]), { t, nine } = fixedParts;
  const { list, z } = useMemo(() => {
    const now = today(c, price, dividends?.paid12 ?? null);
    return { list: areas({ company: c, now, dividends, usual, sector: sector.of }), z: altman(c, now.cap) };
  }, [c, price, dividends, usual, sector]);
  const times = t.ends.map((e) => Date.parse(e)), when = (x: number) => t.labels[times.indexOf(x)] ?? "", row = (k: string): Value[] => t.rows[k] ?? t.ends.map(() => null);
  const some = (k: string) => row(k).filter((v) => v !== null).length > 1;
  // Interest cover can reach the thousands when debt is tiny.
  const line = (key: string, name: string, metric: string, help: string, mark: { at: number; name: string }, limit: number) => some(key) && (
    <div><h3><Term help={helpFor(metric)}>{name}</Term></h3><p className="dim small">{help}</p><Lines name={name} times={times} series={[{ name, values: row(key) }]} format={(v) => fixed(v)} tick={(v) => fixed(v, 1)} mark={mark} limit={limit} fromZero when={when} tall={180} /></div>
  );
  return (
    <section className="stk-tab">
      <div className="controls"><h2>Checks by area</h2></div>
      <p className="dim small">Simple yes-or-no rules, each with the numbers behind it. They describe the past and present, not what happens next, and there is no overall grade on purpose.</p>
      <ForeignNote company={company} />
      {error && <p className="stk-note">Price history didn't load, so checks that need it are left out. {error}</p>}
      <div className="stk-areas">
        {list.map((a) => (
          <section key={a.name} className="card" aria-label={a.name}>
            <h3>{a.name} <span className="dim">{a.about}</span></h3>
            {a.checks.length > 0 && <><p className="stk-count">{count(a.checks)}</p><div className="stk-meter" aria-hidden="true">{a.checks.map((x, i) => <i key={i} className={i < passed(a).yes ? "on" : undefined} />)}</div></>}
            {a.note && <p className="dim small">{a.note}</p>}
            {a.checks.length > 0 && <ul className="stk-checks">{a.checks.map((x) => <CheckRow key={x.name} check={x} />)}</ul>}
          </section>
        ))}
      </div>

      <h2>Debt and cash</h2>
      {some("totalDebt") && !lender ? <Bars name="Cash" labels={t.labels} values={row("cashAndInvestments")} also={{ name: "Debt", values: row("totalDebt") }} format={(v) => short(v, "$")} tick={(v) => short(v, "$", 0)} />
        : <p className="notice">{lender ? "For banks and insurers, borrowing and customers' money are the business itself, so comparing cash with debt would mislead." : `${company.name} doesn't list its total borrowings in a form we can read.`}</p>}
      {!lender && <div className="stk-three">
        {line("debtToEquity", "Debt / equity", "debtToEquity", "Lower means less reliance on borrowing.", { at: 1, name: "Debt equals equity" }, 5)}
        {line("interestCover", "Interest cover", "interestCover", "Higher means profit pays the interest more easily.", { at: 5, name: "5 times" }, 40)}
        {kind !== "reit" && line("currentRatio", "Current ratio", "currentRatio", "Above 1, it can cover the next year's bills.", { at: 1, name: "Just covered" }, 8)}
      </div>}

      <div className="stk-two">
        <section>
          <h2><Term help={helpFor("piotroski")}>Piotroski score</Term></h2>
          <p className="stk-count">{count(nine)}</p>
          <p className="dim small">{t.labels.at(-1)} against the year before.{lender && " Built for ordinary companies: the debt, margin and bills checks mean little for a bank or insurer."}</p>
          <ul className="stk-checks">{nine.map((x) => <CheckRow key={x.name} check={x} />)}</ul>
        </section>
        <section>
          <h2><Term help={helpFor("altmanZ")}>Altman Z-score</Term></h2>
          {z.score === null ? <p className="dim">{z.why}</p> : (
            <>
              <p className="stk-count">{fixed(z.score)}: {ZONE[z.zone!].toLowerCase()}</p>
              <div className="stk-zones" role="img" aria-label={`Score ${fixed(z.score)}. Below 1.8 is the distress zone, 1.8 to 3 the grey zone, above 3 the safer zone.`}>
                <span>Distress<small>under 1.8</small></span><span>Grey<small>1.8 to 3</small></span><span>Safer<small>over 3</small></span>
                <i style={{ left: `${Math.max(1, Math.min(99, z.score < 1.8 ? (z.score / 1.8) * 33.3 : z.score < 3 ? 33.3 + ((z.score - 1.8) / 1.2) * 33.3 : 66.6 + Math.min(1, (z.score - 3) / 5) * 33.3))}%` }} />
              </div>
              <table className="stk-table"><thead><tr><th scope="col">Part</th><th scope="col">Value</th><th scope="col">Weight</th><th scope="col">Adds</th></tr></thead>
                <tbody>{z.parts.map((p) => <tr key={p.name}><th scope="row">{p.name}</th><td>{fixed(p.value)}</td><td>× {p.times}</td><td>{fixed(p.value! * p.times)}</td></tr>)}</tbody></table>
              <p className="dim small">A formula from 1968, built on manufacturers. A high share price lifts it, so read it next to the checks above.</p>
            </>
          )}
        </section>
      </div>
      <p className="dim small">Figures from SEC filings up to {date(company.ttm.ends[0])}. Sector medians use the companies in Deep Screener.</p>
    </section>
  );
}
