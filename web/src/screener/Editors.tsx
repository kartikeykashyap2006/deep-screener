// The three filter forms: a number, a list of words, and the year-by-year sentence.
import { useId, useMemo, useState, type ReactNode } from "react";
import { METRIC, SERIES, type MetricKind } from "../../../shared/metrics.ts";
import type { ScreenerData, Value } from "../../../shared/types.ts";
import { inclusive, passedYears, seriesOf, TEXT, testYears, yearMarks, type Histories, type RangeFilter, type TextFilter, type YearsFilter } from "../screens.ts";
import { Segments, show } from "../ui.tsx";
import { useWidth } from "../useWidth.ts";
import { editAmount, histogram, parseAmount, type Histogram } from "./numbers.ts";
import { Squares } from "./Years.tsx";

// ---- A number: over, under or between

type Mode = "over" | "under" | "between";
const HINT: Partial<Record<MetricKind, string>> = { percent: "15", money: "2B", price: "20", volume: "1M", count: "9", score: "7" };

function NumberBox({ label, value, onChange, kind, bad }: { label: string; value: string; onChange: (v: string) => void; kind: MetricKind; bad: boolean }) {
  const id = useId(), letters = kind === "money" || kind === "volume";
  return (
    <span className="scr-number">
      <label className="mt-hidden" htmlFor={id}>{label}</label>
      {(kind === "money" || kind === "price") && <i aria-hidden="true">$</i>}
      {/* The number pad has no K, M or B, so money keeps the full keyboard. */}
      <input id={id} inputMode={letters ? "text" : "decimal"} autoComplete="off" value={value} placeholder={`e.g. ${HINT[kind] ?? "10"}`} aria-invalid={bad} onChange={(e) => onChange(e.target.value)} />
      {kind === "percent" && <i aria-hidden="true">%</i>}
    </span>
  );
}

export function RangeEditor({ data, filter, onChange }: { data: ScreenerData; filter: RangeFilter; onChange: (f: RangeFilter) => void }) {
  const m = METRIC[filter.id], whole = inclusive(m.id), values = data.values[m.id] ?? [];
  const [mode, setMode] = useState<Mode>(filter.min !== null && filter.max !== null ? "between" : filter.max !== null || (filter.min === null && m.better === "low") ? "under" : "over");
  const [low, setLow] = useState(editAmount(filter.min, m.kind)), [high, setHigh] = useState(editAmount(filter.max, m.kind));
  const bars = useMemo(() => histogram(values, m.kind), [data, m.id]);
  const read = (l: string, h: string, how: Mode) => {
    const min = how === "under" ? null : parseAmount(l, m.kind), max = how === "over" ? null : parseAmount(h, m.kind), ok = (v: Value) => (Number.isNaN(v) ? null : v);
    // "13 to abc" isn't "over 13": nothing can be applied until both read as numbers.
    if (Number.isNaN(min) || Number.isNaN(max)) return onChange({ type: "range", id: m.id, min: null, max: null });
    const a = ok(min), b = ok(max), swap = a !== null && b !== null && a > b;
    onChange({ type: "range", id: m.id, min: swap ? b : a, max: swap ? a : b });
  };
  const set = (l: string, h: string, how = mode) => { setLow(l); setHigh(h); setMode(how); read(l, h, how); };
  const preset = (min: Value, max: Value) => set(editAmount(min, m.kind), editAmount(max, m.kind), min !== null && max !== null ? "between" : min !== null ? "over" : "under");
  const badLow = Number.isNaN(parseAmount(low, m.kind)), badHigh = Number.isNaN(parseAmount(high, m.kind)), blank = values.length - (bars?.known ?? 0);
  return (
    <>
      <p className="dim">{m.help}</p>
      {!!m.presets?.length && <div className="scr-presets">{m.presets.map(([name, min, max]) => <button key={name} type="button" aria-pressed={filter.min === min && filter.max === max} onClick={() => preset(min, max)}>{name}</button>)}</div>}
      <div className="scr-limits">
        <Segments label="Condition" value={mode} options={whole ? [["over", "At least"], ["under", "At most"], ["between", "Between"]] : [["over", "Over"], ["under", "Under"], ["between", "Between"]]}
          onChange={(k) => { const only = low || high; set(k === "over" ? only : low, k === "under" ? high || low : k === "between" && !low ? "" : high, k); }} />
        <span className="scr-boxes">
          {mode !== "under" && <NumberBox label={mode === "between" ? "From" : whole ? "At least" : "Over"} kind={m.kind} value={low} bad={badLow} onChange={(v) => set(v, high)} />}
          {mode === "between" && <span className="dim">and</span>}
          {mode !== "over" && <NumberBox label={mode === "between" ? "To" : whole ? "At most" : "Under"} kind={m.kind} value={high} bad={badHigh} onChange={(v) => set(low, v)} />}
        </span>
      </div>
      {((badLow && mode !== "under") || (badHigh && mode !== "over")) && <p className="small down" role="alert">Type a number, such as {m.kind === "money" ? "2B or 300M" : m.kind === "percent" ? "15 or 7.5" : HINT[m.kind] ?? "10"}.</p>}
      {(m.kind === "money" || m.kind === "volume") && <p className="dim small">K = thousand, M = million, B = billion, T = trillion.</p>}
      {bars && <Spread bars={bars} kind={m.kind} name={m.name} min={filter.min} max={filter.max} total={values.length}
        onPick={(v) => { const t = editAmount(v, m.kind); if (mode === "over") set(t, high); else if (mode === "under") set(low, t); else if (!low || (high && Math.abs(bars.at(v) - bars.at(filter.min ?? v)) < Math.abs(bars.at(v) - bars.at(filter.max ?? v)))) set(t, high); else set(low, t); }} />}
      {bars && <p className="dim small">Half of all companies are between {show(bars.quarters[0], m.kind)} and {show(bars.quarters[1], m.kind)}.{blank > 0 && ` ${blank.toLocaleString("en-US")} have no figure${/^(pe|ps|pb|peg|pfcf|pe10)$/.test(m.id) ? ", because of a loss or missing data" : ""}.`}</p>}
    </>
  );
}

/** All companies as bars, with the chosen part in colour and the middle company marked. */
function Spread({ bars: h, kind, name, min, max, total, onPick }: { bars: Histogram; kind: MetricKind; name: string; min: Value; max: Value; total: number; onPick: (v: number) => void }) {
  const [box, width] = useWidth<HTMLDivElement>(), [at, setAt] = useState<number | null>(null);
  const tall = 72, n = h.bars.length, slot = width / n, top = Math.max(...h.bars), edge = h.edge;
  const from = min === null ? -1 : h.at(min), to = max === null ? 2 : h.at(max), mid = h.at(h.median) * width, chosen = min !== null || max !== null;
  const inside = (i: number) => { const c = (i + 0.5) / n; return chosen && c >= from && c <= to; };
  return (
    <div className="scr-spread" ref={box}>
      <p className="small dim" aria-live="off">{at === null ? `${name}, ${h.known.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} companies. Tap a bar to set the limit.` : `${show(edge(at), kind)}${n > 1 && kind !== "count" ? ` to ${show(edge(at + 1), kind)}` : ""}: ${h.bars[at].toLocaleString("en-US")} companies`}</p>
      {width > 0 && (
        <svg width={width} height={tall + 34} role="img" aria-label={`Spread of ${name}. The middle company is at ${show(h.median, kind)}.`} onPointerLeave={() => setAt(null)}
          onPointerMove={(e) => setAt(Math.max(0, Math.min(n - 1, Math.floor((e.nativeEvent.offsetX / width) * n))))}
          onClick={(e) => { const i = Math.max(0, Math.min(n - 1, Math.floor((e.nativeEvent.offsetX / width) * n))), v = edge(i); onPick(kind === "count" || kind === "year" ? Math.round(v) : neat(v)); }}>
          <rect width={width} height={tall + 34} fill="transparent" />
          {h.bars.map((c, i) => c > 0 && <rect key={i} className={inside(i) ? "in" : at === i ? "over" : undefined} x={i * slot + 0.5} width={Math.max(1, slot - 1)} y={18 + tall - Math.max(2, (c / top) * tall)} height={Math.max(2, (c / top) * tall)} rx={1} />)}
          <line className="scr-median" x1={mid} x2={mid} y1={14} y2={18 + tall} />
          <text x={Math.max(52, Math.min(width - 52, mid))} y={10} textAnchor="middle">Median {show(h.median, kind)}</text>
          <text x={0} y={tall + 32}>{show(h.low, kind)}</text><text x={width} y={tall + 32} textAnchor="end">{show(h.high, kind)}</text>
        </svg>
      )}
    </div>
  );
}
/** Two meaningful digits, so a tapped limit reads like one a person would type. */
const neat = (v: number) => Number(v.toPrecision(2));

// ---- A list of words

export function TextEditor({ data, filter, onChange, within }: { data: ScreenerData; filter: TextFilter; onChange: (f: TextFilter) => void; within: number[] }) {
  const [find, setFind] = useState("");
  const options = useMemo(() => {
    const all = new Set(data[filter.id].filter(Boolean)), count = new Map<string, number>();
    for (const i of within) { const v = data[filter.id][i]; if (v) count.set(v, (count.get(v) ?? 0) + 1); }
    return [...all].map((name) => ({ name, n: count.get(name) ?? 0 })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  }, [data, filter.id, within]);
  const q = find.trim().toLowerCase(), on = new Set(filter.any), shown = options.filter((o) => !q || o.name.toLowerCase().includes(q));
  const set = (any: string[]) => onChange({ ...filter, any });
  return (
    <>
      <p className="dim">{filter.id === "sector" ? "Pick one or more. A company in any of them counts." : "Pick one or more. A company that has any of them counts."}</p>
      {options.length > 12 && <input className="scr-find" type="search" placeholder={`Find ${filter.id === "industry" ? "an" : "a"} ${TEXT[filter.id].toLowerCase()}`} aria-label={`Find ${TEXT[filter.id].toLowerCase()}`} value={find} onChange={(e) => setFind(e.target.value)} />}
      <p className="scr-quick">
        <button type="button" className="quiet" onClick={() => set([...new Set([...filter.any, ...shown.map((o) => o.name)])].slice(0, 60))}>Tick all{q ? " shown" : ""}</button>
        <button type="button" className="quiet" disabled={!on.size} onClick={() => set([])}>Clear</button>
        <span className="dim small">{on.size ? `${on.size} chosen` : "None chosen"}</span>
      </p>
      <ul className="scr-options">
        {shown.map((o) => (
          <li key={o.name}><label><input type="checkbox" checked={on.has(o.name)} onChange={() => set(on.has(o.name) ? filter.any.filter((x) => x !== o.name) : [...filter.any, o.name])} /><span>{o.name}</span><span className="dim">{o.n.toLocaleString("en-US")}</span></label></li>
        ))}
        {!shown.length && <li className="dim">Nothing called that.</li>}
      </ul>
    </>
  );
}

// ---- Year by year, as a sentence to fill in

type Verb = "grew" | "grewBy" | "held" | "kept" | "fell" | "above" | "below" | "positive";
const verbOf = (f: YearsFilter): Verb => f.test === "grew" ? (f.than === null ? "grew" : f.than === 0 ? "held" : f.than > 0 ? "grewBy" : "kept") : f.test === "above" && f.than === 0 && signed(f.id) ? "positive" : f.test;
const signed = (id: string) => { const k = seriesOf(id)?.kind; return k === "money" || (k === "price" && id !== "dividendPerShare"); };
const VERBS: [Verb, string][] = [["grew", "grew"], ["grewBy", "grew by at least"], ["held", "didn't fall"], ["kept", "fell by no more than"], ["fell", "fell"], ["above", "was above"], ["below", "was below"], ["positive", "was positive"]];
/** A sensible level to start from. */
const LEVEL: Record<string, number> = { roe: 0.15, roic: 0.12, grossMargin: 0.4, operatingMargin: 0.1, netMargin: 0.1, debtToEquity: 1, pe: 20, revenue: 1e9, netIncome: 1e8, freeCashFlow: 1e8, epsDiluted: 1, dividendPerShare: 1, sharesDiluted: 1e9 };
const SPANS = [3, 5, 7, 10, 14, 15, 19], MOST = 0.7;
const almost = (of: number) => (of <= 10 ? Math.max(1, of - 1) : Math.round(of * 0.9)), most = (of: number) => Math.ceil(of * MOST);

export function YearsEditor({ data, filter: f, onChange, histories, failed, retry }: { data: ScreenerData; filter: YearsFilter; onChange: (f: YearsFilter) => void; histories: Histories; failed: boolean; retry: () => void }) {
  // The verb is kept here, so typing "0.5" doesn't switch to "was positive" at the 0.
  const [verb, setChosen] = useState<Verb>(verbOf(f)), s = seriesOf(f.id)!, level = verb === "above" || verb === "below", needs = level || verb === "grewBy" || verb === "kept", points = s.kind === "percent";
  // Falling by points for margins and returns, per cent for everything else; both are typed as plain numbers.
  const kind: MetricKind = level ? s.kind : "percent", shown = f.than === null ? null : verb === "kept" ? -f.than : f.than;
  const [text, setText] = useState(editAmount(shown, kind)), [custom, setCustom] = useState(![f.of, almost(f.of), most(f.of)].includes(f.atLeast));
  const typed = parseAmount(text, kind), history = histories[f.id];
  const start = (v: Verb, id: string): Value => v === "grewBy" ? 0.05 : v === "kept" ? -0.05 : v === "held" || v === "positive" ? 0 : v === "above" || v === "below" ? LEVEL[id] ?? 0 : null;
  const setVerb = (v: Verb, id = f.id) => {
    setChosen(v);
    const than = start(v, id), k = v === "above" || v === "below" ? seriesOf(id)!.kind : "percent";
    setText(editAmount(than === null ? null : Math.abs(than), k));
    onChange({ ...f, id, test: v === "fell" || v === "above" || v === "below" ? v : v === "positive" ? "above" : "grew", than });
  };
  const setSeries = (id: string) => { const keep = verb === "positive" && !signed(id) ? "above" : verb; if (keep === "above" || keep === "below" || keep !== verb) setVerb(keep, id); else onChange({ ...f, id }); };
  const setOf = (of: number) => onChange({ ...f, of, atLeast: f.atLeast === f.of ? of : f.atLeast === almost(f.of) ? almost(of) : f.atLeast === most(f.of) ? most(of) : Math.min(of, f.atLeast) });
  const setThan = (t: string) => { setText(t); const v = parseAmount(t, kind); 
    // "Grew by at least -5%" is allowed and means it never fell by more than that. Without a readable number there's nothing to apply.
    onChange({ ...f, than: v === null || Number.isNaN(v) ? NaN : verb === "kept" ? 0 - Math.abs(v) : v }); };
  const strict = custom ? "custom" : f.atLeast === f.of ? "every" : f.atLeast === almost(f.of) ? "almost" : f.atLeast === most(f.of) ? "most" : "custom";
  const pick = (k: string) => { setCustom(k === "custom"); if (k !== "custom") onChange({ ...f, atLeast: k === "every" ? f.of : k === "almost" ? almost(f.of) : most(f.of) }); };
  const moves = f.test === "grew" || f.test === "fell", need = f.of + (moves ? 1 : 0);
  const enough = useMemo(() => history?.filter((r) => r.slice(0, need).filter((v) => v !== null).length === need).length, [history, need]);
  const examples = useMemo(() => {
    if (!history || history.length !== data.symbol.length) return [];
    // The largest company, then the largest that passes and the largest that doesn't.
    const answer = (i: number) => testYears(history[i], f), first = (want: number) => { for (let i = 0; i < history.length; i++) if (answer(i) === want) return i; return -1; };
    return [...new Set([0, first(1), first(0)])].filter((i) => i >= 0 && yearMarks(history[i], f).some((m) => m !== null)).map((i) => ({ i, marks: yearMarks(history[i], f), pass: answer(i) }));
  }, [history, data, f]);
  const word = (value: string, on: (v: string) => void, options: (readonly [string, string])[], label: string) => (
    <select className="scr-word" aria-label={label} value={value} onChange={(e) => on(e.target.value)}>{options.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
  );
  const rule: ReactNode = moves
    ? points ? "Compares each fiscal year with the one before, in percentage points: from 10% to 12% is 2 points." : "Compares each fiscal year with the one before. A rise from a loss or from zero isn't counted, because growth from there has no meaningful percentage."
    : "Looks at each fiscal year on its own.";
  return (
    <>
      <div className="scr-sentence">
        {word(f.id, setSeries, SERIES.map((x) => [x.id, x.name] as const), "Figure")}
        {word(verb, (v) => setVerb(v as Verb), VERBS.filter(([v]) => v !== "positive" || signed(f.id)), "What it did")}
        {needs && <NumberBox label="How much" kind={kind} value={text} bad={Number.isNaN(typed)} onChange={setThan} />}
        {needs && !level && points && <span>points</span>}
        <span>in</span>
        {custom || strict === "custom" ? <><span>at least</span>{word(String(f.atLeast), (v) => onChange({ ...f, atLeast: Number(v) }), Array.from({ length: f.of }, (_, i) => [String(i + 1), String(i + 1)] as const), "How many years")}</> : <b>{f.atLeast === f.of ? "every one" : `at least ${f.atLeast}`}</b>}
        <span>of the last</span>
        {word(String(f.of), (v) => setOf(Number(v)), [...new Set([...SPANS, f.of])].sort((a, b) => a - b).map((n) => [String(n), String(n)] as const), "Number of years")}
        <span>years.</span>
      </div>
      {needs && Number.isNaN(typed) && <p className="small down" role="alert">Type a number, such as {kind === "percent" ? "15" : HINT[kind] ?? "1"}.</p>}
      <Segments label="How strict" value={strict} options={[["every", "Every year"], ["almost", "Almost every"], ["most", "Most years"], ["custom", "Custom"]]} onChange={pick} />
      <div className="scr-examples" aria-live="polite">
        {failed ? <p>The yearly figures couldn't be loaded. <button type="button" onClick={retry}>Try again</button></p>
          : !history ? <p className="dim">Loading yearly figures…</p>
          : examples.map(({ i, marks, pass }) => {
            const known = marks.filter((m) => m !== null).length;
            return <p key={i}><b>{data.symbol[i]}</b><Squares marks={marks} size={15} /><span>{passedYears(marks)} of {known}{known < f.of ? ` (only ${known} ${known === 1 ? "year" : "years"} known)` : ""}</span><span className={pass === 1 ? "scr-yes" : "dim"}>{pass === 1 ? "✓ passes" : pass === 0 ? "✗ doesn't pass" : "not enough years"}</span></p>;
          })}
        <p className="dim small scr-key"><Squares marks={[true]} /> did it <Squares marks={[false]} /> didn't <Squares marks={[null]} /> no data. Oldest year on the left.</p>
      </div>
      <p className="dim small">{rule} Growth per year can hide bad years; this checks each year separately.</p>
      {enough !== undefined && <p className="dim small">{enough.toLocaleString("en-US")} of {data.symbol.length.toLocaleString("en-US")} companies have all {need} years of figures this needs{moves ? ` (${f.of} yearly changes)` : ""}.</p>}
    </>
  );
}
