import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { EtfEntry, IndexEntry } from "../../../shared/types.ts";
import { getJson, useJson } from "../data.ts";
import { match } from "../Search.tsx";
import "./picker.css";

/** Every company and fund we can name. Funds may be missing, which is fine. */
export function useCatalog(): IndexEntry[] {
  const { data: companies } = useJson<IndexEntry[]>("/data/index.json");
  const { data: funds } = useJson<EtfEntry[]>("/data/etfs.json");
  return useMemo(() => {
    const list = companies ?? [], known = new Set(list.map((c) => c.symbol));
    const extra = (Array.isArray(funds) ? funds : []).filter((f) => !known.has(f.symbol));
    return [...list, ...extra.map((f): IndexEntry => ({ symbol: f.symbol, name: f.name, aliases: [], industry: "", years: 0, kind: "etf" }))];
  }, [companies, funds]);
}
export const stockUrl = (catalog: IndexEntry[], symbol: string) => {
  const entry = catalog.find((c) => c.symbol === symbol || c.aliases.includes(symbol));
  return `/${entry && entry.kind !== "etf" ? "stock" : "etf"}/${symbol}`;
};

/** Search box that hands back a ticker instead of opening a page. With `any`, a ticker we don't list can be used too, once a price for it is found. With `shares`, GOOG is offered as itself rather than as GOOGL, because its price differs. */
export function Picker({ catalog, onPick, label, placeholder = "Add a company or ticker", exclude = [], any, shares, disabled }: { catalog: IndexEntry[]; onPick: (symbol: string) => void; label: string; placeholder?: string; exclude?: string[]; any?: boolean; shares?: boolean; disabled?: boolean }) {
  const [text, setText] = useState(""), [open, setOpen] = useState(false), [at, setAt] = useState(0), [arrows, setArrows] = useState(false), id = useId(), list = useRef<HTMLUListElement>(null);
  const { found, there } = useMemo((): { found: { symbol: string; name: string; unknown?: boolean }[]; there?: string } => {
    const all = match(catalog, text), hits = all.filter((c) => !exclude.includes(c.symbol)).slice(0, 7), typed = text.trim().toUpperCase().replace(".", "-");
    // Typing Apple when it's already there would otherwise offer the next best match as if Apple didn't exist.
    const there = all[0] && exclude.includes(all[0].symbol) ? all[0].symbol : exclude.includes(typed) ? typed : undefined;
    const main = shares && !exclude.includes(typed) && catalog.find((c) => c.aliases.includes(typed));
    if (main) return { found: [{ symbol: typed, name: `${main.name}, another share of it` }, ...hits] };
    const known = exclude.includes(typed) || catalog.some((c) => c.symbol === typed || c.aliases.includes(typed));
    if (!any || known || !/^[A-Z][A-Z0-9-]{0,9}$/.test(typed)) return { found: hits, there };
    // Goes first when nothing we list really starts with what was typed.
    const own = { symbol: typed, name: "Look for this ticker", unknown: true }, near = hits.some((c) => c.symbol.startsWith(typed) || c.name.toUpperCase().split(/\W+/).some((w) => w.startsWith(typed)));
    return { found: near ? [...hits, own] : [own, ...hits], there };
  }, [catalog, text, any, shares, exclude.join()]);
  // With a "already here" note on top, nothing is chosen until the person moves to it.
  const chosen = there && !arrows ? -1 : at;
  useEffect(() => { list.current?.querySelectorAll("[role=option]")[at]?.scrollIntoView({ block: "nearest" }); }, [at]);
  const [miss, setMiss] = useState("");
  const pick = async (c?: { symbol: string; unknown?: boolean }) => {
    if (!c) return;
    if (c.unknown) {
      setMiss(`Looking for ${c.symbol}…`);
      const quotes = await getJson<Record<string, { price?: number }>>(`/api/quotes?symbols=${encodeURIComponent(c.symbol)}`).catch(() => null);
      if (!quotes?.[c.symbol]?.price) return setMiss(quotes ? `No company or fund has the ticker ${c.symbol}.` : `${c.symbol} couldn't be checked right now.`);
    }
    setMiss(""); setText(""); setAt(0); setArrows(false); onPick(c.symbol);
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setArrows(true); setAt((n) => chosen < 0 ? (e.key === "ArrowDown" ? 0 : Math.max(0, found.length - 1)) : (n + (e.key === "ArrowDown" ? 1 : -1) + found.length) % (found.length || 1)); }
    else if (e.key === "Enter") { e.preventDefault(); void pick(found[chosen]); }
    else if (e.key === "Escape" && show) { e.stopPropagation(); e.preventDefault(); setOpen(false); }
  };
  const show = open && text.trim() !== "";
  return (
    <div className="picker">
      <input type="search" role="combobox" aria-label={label} aria-expanded={show} aria-controls={id} aria-activedescendant={show && found[chosen] ? `${id}-${chosen}` : undefined}
        placeholder={placeholder} autoComplete="off" autoCapitalize="characters" spellCheck={false} disabled={disabled} value={text} onKeyDown={key}
        onChange={(e) => { setText(e.target.value); setMiss(""); setOpen(true); setAt(0); setArrows(false); }} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} />
      {show && (
        <ul id={id} ref={list} role="listbox" aria-label="Matches">
          {miss && <li className="none" role="status" onMouseDown={(e) => e.preventDefault()}>{miss}</li>}
          {there && <li className="none" role="presentation" onMouseDown={(e) => e.preventDefault()}>{there} is already here</li>}
          {found.map((c, i) => (
            // mousedown is held back so the box keeps its focus; a click still works after scrolling on a phone.
            <li key={c.symbol} id={`${id}-${i}`} role="option" aria-selected={i === chosen} onMouseDown={(e) => e.preventDefault()} onClick={() => void pick(c)}><b>{c.symbol}</b><span>{c.name}</span></li>
          ))}
          {!there && !found.length && <li className="none">No match</li>}
        </ul>
      )}
    </div>
  );
}
