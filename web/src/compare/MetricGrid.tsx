import { useMemo } from "react";
import { GROUPS, METRICS } from "../../../shared/metrics.ts";
import type { ScreenerData } from "../../../shared/types.ts";
import { date } from "../format.ts";
import { indexOf, valueOf } from "../screenerData.ts";
import { show, Term } from "../ui.tsx";
import { differs, strongest } from "./yearly.ts";

/** Every screener number with companies as columns. */
const covered = (data: ScreenerData, symbols: string[]) => symbols.filter((s) => indexOf(data, s) >= 0).length;
export function MetricGrid({ data, symbols, slots, onlyDifferent, onOnlyDifferent }: { data: ScreenerData; symbols: string[]; slots: Record<string, number>; onlyDifferent: boolean; onOnlyDifferent: (v: boolean) => void }) {
  const groups = useMemo(() => {
    const rows = symbols.map((s) => indexOf(data, s)), covered = rows.filter((r) => r >= 0).length;
    return GROUPS.map((group) => ({
      group, metrics: METRICS.filter((m) => m.group === group).map((m) => {
        const values = rows.map((r) => (r < 0 ? null : valueOf(data, m.id, r)));
        // A price against negative profit isn't a low price, so it can't win a valuation row.
        return { m, values, best: strongest(values, m.better, m.group === "Valuation" && m.kind === "ratio") };
      }).filter(({ values }) => values.some((v) => v !== null) && (!onlyDifferent || covered < 2 || differs(values))),
    })).filter((g) => g.metrics.length);
  }, [data, symbols, onlyDifferent]);
  const missing = symbols.filter((s) => indexOf(data, s) < 0);
  const facts: [string, "sector" | "industry" | "country" | "updated"][] = [["Sector", "sector"], ["Industry", "industry"], ["Country", "country"], ["Figures up to", "updated"]];
  if (missing.length === symbols.length) return null;
  return (
    <section aria-labelledby="cmp-numbers">
      <div className="cmp-head"><h2 id="cmp-numbers">All the numbers</h2><label className="check"><input type="checkbox" checked={onlyDifferent} onChange={(e) => onOnlyDifferent(e.target.checked)} /> Only show differences</label></div>
      <p className="dim small">A dot and bold type mark the strongest figure in a row, going by the usual reading. It isn't a verdict: a low price can have a reason.{onlyDifferent && " Rows within 10% of each other are hidden."}</p>
      {symbols.length > 2 && <p className="dim small cmp-swipe">Swipe the table sideways to see all {symbols.length}.</p>}
      <div className="scroll cmp-scroll" tabIndex={0} role="region" aria-label="Metrics by company">
        <table className="cmp-table cmp-metrics">
          <thead><tr><th scope="col">Company</th>{symbols.map((s) => <th key={s} scope="col" className={`ch-${slots[s]}`}><i className="ch-swatch" />{s}</th>)}</tr></thead>
          <tbody>{facts.filter(([, key]) => !onlyDifferent || covered(data, symbols) < 2 || new Set(symbols.map((s) => data[key]?.[indexOf(data, s)]).filter(Boolean)).size > 1).map(([name, key]) => <tr key={key}><th scope="row">{name}</th>{symbols.map((s) => { const v = data[key]?.[indexOf(data, s)]; return <td key={s} className="cmp-text"><span>{v ? (key === "updated" ? date(v) : v) : "–"}</span></td>; })}</tr>)}</tbody>
          {groups.map(({ group, metrics }) => (
            <tbody key={group}>
              <tr className="cmp-group"><th scope="rowgroup">{group}</th>{symbols.map((s) => <td key={s} aria-hidden="true">{s}</td>)}</tr>
              {metrics.map(({ m, values, best }) => (
                <tr key={m.id}><th scope="row"><Term help={m.help}>{m.name}</Term></th>
                  {values.map((v, i) => <td key={symbols[i]} className={best.includes(i) ? "cmp-best" : undefined}>{show(v, m.kind)}{best.includes(i) && <span className="cmp-hidden"> (strongest)</span>}</td>)}</tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      <p className="dim small">Prices as of {date(data.priceDate)}; financials from the latest filings.{missing.length > 0 && ` We have no company figures for ${missing.join(", ")}, so only the price is compared.`}</p>
    </section>
  );
}
