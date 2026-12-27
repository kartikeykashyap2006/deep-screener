import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

/**
 * How every price chart is read. Moving reads values. Pressing and dragging compares two dates, and letting go
 * returns to reading. One finger has to press to read at all, so on a touch screen a second one compares.
 * `band` is for bars and candles, where each point owns an equal slice of the width.
 */
export function useReader(count: number, width: number, band = false) {
  const [now, setAt] = useState<number | null>(null);
  // Where a drag began. Set only while the mouse is pressed (or two fingers are down).
  const [pinned, setAnchor] = useState<number | null>(null), fingers = useRef(new Map<number, number>());
  const last = count - 1, clamp = (i: number) => Math.max(0, Math.min(last, i));
  // The chart can get shorter while someone is reading it.
  const at = now === null ? null : clamp(now), anchor = pinned === null ? null : clamp(pinned);

  const under = (e: PointerEvent<SVGSVGElement>) => {
    const part = (e.clientX - e.currentTarget.getBoundingClientRect().left) / width;
    return clamp(band ? Math.floor(part * count) : Math.round(part * last));
  };
  const showFingers = () => {
    const [one, two] = [...fingers.current.values()];
    setAnchor(two === undefined ? null : one);
    setAt(two ?? one ?? null);
  };
  const clear = () => { setAnchor(null); setAt(null); };
  const up = (e: PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === "touch") { fingers.current.delete(e.pointerId); showFingers(); }
    else setAnchor(null);
  };
  return {
    at, anchor, x: (i: number) => (band ? ((i + 0.5) / count) * width : (i / Math.max(1, last)) * width),
    handlers: {
      onPointerDown: (e: PointerEvent<SVGSVGElement>) => {
        if (e.pointerType === "touch") { fingers.current.set(e.pointerId, under(e)); showFingers(); return; }
        if (e.button) return;
        e.currentTarget.setPointerCapture(e.pointerId); // keep following if the drag leaves the chart
        setAnchor(under(e));
        setAt(under(e));
      },
      onPointerMove: (e: PointerEvent<SVGSVGElement>) => {
        if (e.pointerType !== "touch") setAt(under(e));
        else if (fingers.current.has(e.pointerId)) { fingers.current.set(e.pointerId, under(e)); showFingers(); }
      },
      onPointerUp: up, onPointerCancel: up,
      onPointerLeave: () => { if (!fingers.current.size) clear(); },
      onBlur: clear,
      onKeyDown: (e: KeyboardEvent) => {
        const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
        if (step) {
          e.preventDefault();
          const here = at ?? last;
          setAnchor(e.shiftKey ? anchor ?? here : null);
          setAt(clamp(here + step));
        } else if (e.key === "Escape" && at !== null) { e.stopPropagation(); e.preventDefault(); clear(); }
      },
    },
  };
}
