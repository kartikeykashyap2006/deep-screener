import { memo, useMemo, useState } from "react";
import type { Company, Table, Value } from "../../shared/types.ts";
import { Bars } from "./Bars.tsx";
import { date, fixed, growth, NONE, percent, short } from "./format.ts";
import { LINES, ttmGrowth, withRatios, type Kind, type Line, type PriceAt, type Statement } from "./lines.ts";
import { cellOf, closeNear, today as figuresNow, yearsBefore } from "./stock/calc.ts";
import { ForeignNote, useBasics, useParam } from "./stock/shared.tsx";
import { downloadCsv, Failed, Segments } from "./ui.tsx";

const TITLES: Record<Statement, string> = { income: "Income statement", balance: "Balance sheet", cash: "Cash flow", ratios: "Ratios" };
const cell = (v: Value | undefined, kind: Kind = "money") =>
  v == null ? NONE : kind === "percent" ? percent(v, 1) : kind === "ratio" ? fixed(v) : kind === "perShare" ? fixed(v, Math.abs(v) < 0.1 && v !== 0 ? 3 : 2) : (v / 1e6).toLocaleString("en-US", { maximumFractionDigits: Math.abs(v) < 1e7 ? 1 : 0 });
const label = (v: Value, kind: Kind = "money") => (kind === "money" || kind === "shares" ? short(v) : cell(v, kind));
const tick = (v: Value, kind: Kind = "money") => (kind === "money" || kind === "shares" ? short(v, "", 0) : kind === "percent" ? percent(v, 0) : cell(v, kind));

type Mode = "values" | "growth" | "share";
const PERIODS = [["annual", "Annual"], ["quarterly", "Quarterly"]] as const, YEARS = [["5", "5 years"], ["10", "10 years"], ["all", "All"]] as const;

/** The 12-month (or latest balance) column that sits beside the yearly ones. */
function latest(c: Company, statement: Statement, price?: number): Table | null {
  if (!c.ttm.ends[0] || c.ttm.ends[0] <= (c.annual.ends.at(-1) ?? "")) return null;
  // The share count on the latest report is newer than the 12-month average.
  const shares = c.shares === null ? c.ttm : { ...c.ttm, rows: { ...c.ttm.rows, sharesDiluted: [c.shares], epsDiluted: c.ttm.rows.epsDiluted ?? [c.ttm.rows.netIncome?.[0] == null ? null : c.ttm.rows.netIncome[0] / c.shares] } };
  const t = withRatios(statement === "ratios" ? shares : c.ttm, 1, () => price ?? null);
  t.rows.revenueGrowth = [ttmGrowth(c, "revenue")];
  t.rows.epsGrowth = [ttmGrowth(c, "epsDiluted")];
  // Returns need the balance of a year ago as well, which this single column doesn't have.
  for (const k of ["roe", "roa", "roic"] as const) if (c.latest?.[k] !== undefined) t.rows[k] = [c.latest[k]!];
  t.rows.pe = [figuresNow(c, price).pe];
  return { ...t, labels: [statement === "balance" ? "Latest" : "TTM"] };
}
const BALANCE = new Set(LINES.balance.map((l) => l.key)), AVERAGE = new Set(["sharesBasic", "sharesDiluted"]);
/** Every figure against the same period a year earlier. */
function grown(c: Company, t: Table, keys: string[]): Table {
  const rows = Object.fromEntries(keys.map((k) => [k, t.ends.map((_, i) => {
    if (t.labels[i] === "TTM" && !AVERAGE.has(k)) return ttmGrowth(c, k);
    if (t.labels[i] === "TTM" || t.labels[i] === "Latest") {
      const q = c.quarterly, now = q.ends.indexOf(t.ends[i]), was = now < 0 ? -1 : yearsBefore(q, now, 1);
      return was < 0 ? null : growth(cellOf(q, k, now), cellOf(q, k, was));
    }
    const j = yearsBefore(t, i, 1);
    return j < 0 ? null : growth(cellOf(t, k, i), cellOf(t, k, j));
  })]));
  return { ...t, rows };
}

export const Financials = memo(function Financials({ company, statement, price }: { company: Company; statement: Statement; price?: number }) {
  return statement === "ratios" ? <Ratios company={company} price={price} /> : <Statements company={company} statement={statement} priceAt={none} />;
});
const none: PriceAt = () => null;

function Ratios({ company, price }: { company: Company; price?: number }) {
  const { c, chart, estimated, error, retry } = useBasics(company);
  const priceAt = useMemo<PriceAt>(() => closeNear(chart?.points ?? []), [chart]);
  return <>
    <ForeignNote company={company} />
    {error && <Failed error={`Past prices didn't load, so price ratios are blank for earlier years. ${error}`} retry={retry} />}
    <Statements company={c} statement="ratios" price={price} priceAt={priceAt} estimated={estimated} />
  </>;
}

function Statements({ company, statement, price, priceAt, estimated }: { company: Company; statement: Statement; price?: number; priceAt: PriceAt; estimated?: boolean }) {
  const hasQuarters = company.quarterly.labels.length > 0, ratios = statement === "ratios", whole = statement === "balance" ? "assets" : "revenue";
  const [period, setPeriod] = useParam("period", ["annual", "quarterly"], company.young && !ratios ? "quarterly" : "annual"), quarterly = hasQuarters && period === "quarterly";
  const [asked, setMode] = useParam<Mode>("show", ["values", "growth", "share"], "values"), mode = ratios ? "values" : asked;
  const [years, setYears] = useParam("years", ["5", "10", "all"], "all");
  const [picked, setPicked] = useState<string | null>(null);

  const values = useMemo(() => {
    const own = quarterly ? company.quarterly : company.annual;
    const full = withRatios(own, quarterly ? 4 : 1, priceAt), extra = quarterly ? null : latest(company, statement, price);
    if (!extra) return full;
    const rows: Record<string, Value[]> = {};
    for (const k of new Set([...Object.keys(full.rows), ...Object.keys(extra.rows)])) rows[k] = [...(full.rows[k] ?? full.ends.map(() => null)), extra.rows[k]?.[0] ?? null];
    return { labels: [...full.labels, ...extra.labels], ends: [...full.ends, ...extra.ends], rows };
  }, [company, quarterly, statement, price, priceAt]);

  const { table, lines } = useMemo(() => {
    let shown: Line[] = LINES[statement], t = values;
    if (mode === "growth") {
      shown = shown.filter((l) => l.kind !== "percent" && l.kind !== "ratio").map((l) => ({ ...l, kind: "percent" }));
      t = grown(company, values, shown.map((l) => l.key));
    } else if (mode === "share") {
      const base = values.rows[statement === "balance" ? "totalAssets" : "revenue"] ?? [];
      shown = shown.filter((l) => !l.kind).map((l) => ({ ...l, kind: "percent" }));
      t = { ...values, rows: Object.fromEntries(shown.map((l) => [l.key, (values.rows[l.key] ?? []).map((v, i) => (v === null || base[i] == null || base[i]! <= 0 ? null : v / base[i]!))])) };
    }
    if (years !== "all") {
      const extra = /^(TTM|Latest)$/.test(t.labels.at(-1) ?? "") ? 1 : 0, keep = Number(years) * (quarterly ? 4 : 1) + extra;
      t = { labels: t.labels.slice(-keep), ends: t.ends.slice(-keep), rows: Object.fromEntries(Object.entries(t.rows).map(([k, r]) => [k, r.slice(-keep)])) };
    }
    return { table: t, lines: shown.filter((l) => t.rows[l.key]?.some((v) => v !== null)) };
  }, [values, mode, years, quarterly, statement, company]);

  const line = lines.find((l) => l.key === picked)
    // As a share of itself, the base line would be a flat 100%.
    ?? lines.find((l) => l.strong && !(mode === "share" && /^(revenue|totalAssets)$/.test(l.key))) ?? lines[0];
  const newestFirst = table.labels.map((_, i) => table.labels.length - 1 - i), money = company.currency ?? "USD";
  const what = (l: Line) => (mode === "growth" ? `${l.name}, growth` : mode === "share" ? `${l.name}, % of ${whole}` : l.name);
  const download = () => downloadCsv(`${company.symbol}-${statement}-${quarterly ? "quarterly" : "annual"}${mode === "values" ? "" : `-${mode === "growth" ? "growth" : `percent-of-${whole}`}`}.csv`,
    [["", ...newestFirst.map((i) => table.labels[i])], ["Period ending", ...newestFirst.map((i) => table.ends[i])], ...lines.map((l) => [l.name, ...newestFirst.map((i) => table.rows[l.key][i])])]);

  return (
    <section className="stk-tab">
      <div className="controls">
        <h2>{TITLES[statement]}</h2>
        {hasQuarters && <Segments label="Period" options={PERIODS} value={quarterly ? "quarterly" : "annual"} onChange={setPeriod} />}
        {!ratios && <Segments label="Show figures as" options={[["values", "Values"], ["growth", "Growth"], ["share", `% of ${whole}`]] as const} value={mode} onChange={setMode} />}
        <Segments label="Years shown" options={YEARS} value={years} onChange={setYears} />
        <button onClick={download} disabled={!line}>Download CSV</button>
      </div>
      {!line ? <p className="notice">No {TITLES[statement].toLowerCase()} figures have been reported in a form we can read.</p> : <>
        <Bars name={what(line)} labels={table.labels} values={table.rows[line.key]} format={(v) => label(v, line.kind)} tick={(v) => tick(v, line.kind)} />
        <p className="dim small">
          {ratios ? `Valuations use the share price at the end of the month each period closed in, and today's price for the latest column. Returns on equity, assets and capital use the average of the balance at the start and the end of the year. The payout ratio here is every dividend paid out of the whole profit; the Overview and the screener take the dividend on one ordinary share out of the profit on one share, so the two can differ a little.${estimated ? " Past share counts are estimated from dividends paid, because this company doesn't report one count for all its share classes." : ""}`
            : mode === "growth" ? "Change against the same period a year earlier. Blank when the earlier figure was zero or negative."
            : mode === "share" ? `Each line as a share of ${whole === "assets" ? "total assets" : "revenue"} in the same period.`
            : `Figures in ${money} millions, except per-share figures. Per-share figures are adjusted for stock splits.`}
          {" "}{statement === "balance" ? "Latest means the newest balance sheet." : "TTM means the last 12 months."} Select a row name to chart it. {!hasQuarters && "Only yearly figures are available for this company. "}Source: SEC filings.
        </p>
        <div className="scroll statement-box" tabIndex={0} role="region" aria-label={`${TITLES[statement]} table`}>
          <table className="statement">
            <thead>
              <tr><th scope="col">{quarterly ? "Quarter" : "Fiscal year"}</th>{newestFirst.map((i) => <th key={i} scope="col">{table.labels[i]}<small>{date(table.ends[i])}</small></th>)}</tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.key} className={l.strong ? "strong" : undefined}>
                  <th scope="row"><button aria-pressed={l === line} onClick={() => setPicked(l.key)}>{l.name}</button></th>
                  {newestFirst.map((i) => <td key={i}>{cell(table.rows[l.key][i], l.kind)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>}
    </section>
  );
}
