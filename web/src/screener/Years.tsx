// The year-by-year strip: one square per fiscal year, oldest on the left. Opens to show the figures behind it.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ScreenerData, SeriesHistory, Value } from "../../../shared/types.ts";
import { percent } from "../format.ts";
import { describeFilter, passedYears, seriesOf, yearMarks, type YearsFilter } from "../screens.ts";
import { show } from "../ui.tsx";

export function Squares({ marks, size = 11 }: { marks: (boolean | null)[]; size?: number }) {
  const step = size + 2, line = [...marks].reverse();
  return (
    <svg className="scr-squares" width={line.length * step - 2} height={size} aria-hidden="true">
      {line.map((m, i) => m === null ? <rect key={i} className="none" x={i * step + size / 2 - 2} y={size / 2 - 2} width={4} height={4} rx={2} /> : <rect key={i} className={m ? "yes" : "no"} x={i * step + 0.75} y={0.75} width={size - 1.5} height={size - 1.5} rx={2} />)}
    </svg>
  );
}
const ago = (i: number) => (i === 0 ? "Latest year" : i === 1 ? "1 year before" : `${i} years before`);

/** "9/10" with its squares. Pressing it lists each year's figure. */
export function Strip({ data, row, filter, history }: { data: ScreenerData; row: number; filter: YearsFilter; history?: SeriesHistory }) {
  const [spot, setSpot] = useState<{ left: number; top: number } | null>(null);
  if (!history) return <span className="dim">…</span>;
  const values = history[row], marks = yearMarks(values, filter), known = marks.filter((m) => m !== null).length;
  if (!known) return <span className="dim">–</span>;
  const passed = passedYears(marks), name = seriesOf(filter.id)!.name;
  return (
    <>
      <button type="button" className="scr-strip" aria-expanded={!!spot} aria-label={`${data.symbol[row]}, ${name}: ${passed} of ${known} years passed. Show the figures`}
        onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setSpot(spot ? null : { left: r.left, top: r.bottom + 6 }); }}>
        <span>{passed}/{known}</span><Squares marks={marks} />
      </button>
      {spot && <Detail data={data} row={row} filter={filter} values={values} marks={marks} spot={spot} onClose={() => setSpot(null)} />}
    </>
  );
}

function Detail({ data, row, filter, values, marks, spot, onClose }: { data: ScreenerData; row: number; filter: YearsFilter; values: Value[]; marks: (boolean | null)[]; spot: { left: number; top: number }; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null), [at, setAt] = useState(spot), s = seriesOf(filter.id)!, moves = filter.test === "grew" || filter.test === "fell", points = s.kind === "percent";
  useLayoutEffect(() => {
    const r = box.current!.getBoundingClientRect(), under = innerWidth <= 640 ? 80 : 8;
    setAt({ left: Math.max(8, Math.min(spot.left, innerWidth - r.width - 8)), top: Math.max(8, Math.min(spot.top, innerHeight - r.height - under)) });
  }, [spot]);
  useEffect(() => {
    // Its own button closes it by itself.
    const away = (e: Event) => { const t = e.target as Element; if (!box.current?.contains(t) && !t.closest?.('.scr-strip[aria-expanded="true"]')) onClose(); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    addEventListener("pointerdown", away); addEventListener("scroll", away, true); addEventListener("keydown", esc);
    return () => { removeEventListener("pointerdown", away); removeEventListener("scroll", away, true); removeEventListener("keydown", esc); };
  }, []);
  const change = (i: number) => {
    const now = values[i] ?? null, was = values[i + 1] ?? null;
    if (now === null || was === null) return "–";
    return points ? `${now >= was ? "+" : ""}${((now - was) * 100).toFixed(1)} pts` : was > 0 ? percent(now / was - 1, 1, true) : "from a loss or zero";
  };
  return (
    <div className="scr-detail" ref={box} style={at} role="dialog" aria-label={`${data.name[row]}, ${s.name} by year`}>
      <p><b>{data.symbol[row]}</b> {s.name}</p>
      <p className="dim small">{describeFilter(filter)}</p>
      <table>
        <tbody>
          {marks.map((m, i) => (
            <tr key={i}><th scope="row">{ago(i)}</th><td>{show(values[i], s.kind)}</td>{moves && <td className="dim">{change(i)}</td>}<td className={m ? "scr-yes" : "dim"}>{m === null ? "no data" : m ? "✓ yes" : "✗ no"}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
