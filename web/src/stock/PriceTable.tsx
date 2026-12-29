// Past prices as a table, by day, week or month, back to the first one there is.
import { useState } from "react";
import type { Candles } from "../../../shared/types.ts";
import { getJson, useJson } from "../data.ts";
import { fixed, NONE, short } from "../format.ts";
import { Change, downloadCsv, Failed, Loading, Segments } from "../ui.tsx";

const KINDS = [["1d", "Daily"], ["1wk", "Weekly"], ["1mo", "Monthly"]] as const, PAGE = 40;
type Kind = (typeof KINDS)[number][0];
const LABEL: Record<Kind, string> = { "1d": "Day", "1wk": "Week of", "1mo": "Month" };
const money = (v: number) => fixed(v, v < 1 ? 4 : 2);
/** Bars are stamped at the start of trading, New York time, so half a day later is safely on the same date. */
const dayOf = (t: number) => new Date(t * 1000 + 6 * 3600e3), iso = (t: number) => dayOf(t).toISOString().slice(0, 10);

export function PriceTable({ symbol }: { symbol: string }) {
  const [open, setOpen] = useState(false);
  return <details className="stk-more" onToggle={(e) => setOpen(e.currentTarget.open)}><summary>Past prices as a table</summary>{open && <Table symbol={symbol} />}</details>;
}

function Table({ symbol }: { symbol: string }) {
  const [kind, setKind] = useState<Kind>("1d"), [count, setCount] = useState(PAGE), [saving, setSaving] = useState<string>();
  // Five years are quick to fetch. The rest comes once someone asks for older days.
  const [all, setAll] = useState(false), path = (range: string) => `/api/candles/${symbol}?interval=${kind}&range=${range}`;
  const { data, error, retry } = useJson<Candles>(path(all || kind === "1mo" ? "MAX" : "5Y"));
  if (error) return <Failed error={error} retry={retry} />;
  if (!data || data.interval !== kind) return <Loading what="Loading prices…" />;
  const n = data.t.length, rows = Array.from({ length: Math.min(count, n) }, (_, i) => n - 1 - i), whole = all || kind === "1mo";
  const name = (t: number) => dayOf(t).toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "short", ...(kind === "1mo" ? {} : { day: "numeric" }) });
  const save = async () => {
    setSaving("Getting every price…");
    try {
      const d = await getJson<Candles>(path("MAX"));
      downloadCsv(`${symbol}-${KINDS.find(([k]) => k === kind)![1].toLowerCase()}-prices.csv`, [["Date", "Open", "High", "Low", "Close", "Volume"], ...d.t.map((t, i) => [iso(d.e ? d.e[i] - 6 * 3600 : t), ...[d.o[i], d.h[i], d.l[i], d.c[i]].map((v) => Number(v.toFixed(4))), d.v[i]])]);
      setSaving(undefined);
    } catch (e) { setSaving((e as Error).message); }
  };
  return (
    <>
      <div className="controls">
        <Segments label="Prices by" options={KINDS} value={kind} onChange={(k) => { setKind(k); setCount(PAGE); }} />
        <button type="button" onClick={save}>Download all as CSV</button>{saving && <span className="dim small" role="status">{saving}</span>}
      </div>
      <div className="scroll" tabIndex={0} role="region" aria-label={`Past prices of ${symbol}`}>
        <table className="stk-table"><thead><tr><th scope="col">{LABEL[kind]}</th><th scope="col">Close</th><th scope="col">Change</th><th scope="col">Open</th><th scope="col">High</th><th scope="col">Low</th><th scope="col">Volume</th></tr></thead>
          <tbody>{rows.map((i) => <tr key={data.t[i]}><th scope="row">{name(data.t[i])}</th><td>{money(data.c[i])}</td><td><Change value={i ? data.c[i] / data.c[i - 1] - 1 : null} digits={2} /></td><td>{money(data.o[i])}</td><td>{money(data.h[i])}</td><td>{money(data.l[i])}</td><td>{data.v[i] ? short(data.v[i]) : NONE}</td></tr>)}</tbody></table>
      </div>
      {count < n ? <button type="button" onClick={() => setCount((c) => c + PAGE * 5)}>Show older prices</button>
        : !whole ? <button type="button" onClick={() => { setAll(true); setCount((c) => c + PAGE * 5); }}>Show older prices</button> : <p className="dim small">That is every price there is.</p>}
      <p className="dim small">From Yahoo Finance, adjusted for splits but not for dividends.</p>
    </>
  );
}
