import { useSyncExternalStore } from "react";

type Note = { text: string; undo: () => void };
let note: Note | null = null, timer = 0;
const watchers = new Set<() => void>();
const set = (next: Note | null) => { note = next; watchers.forEach((f) => f()); };

/** A short message with a way back, shown on whatever page is open. */
export function tell(text: string, undo: () => void) {
  clearTimeout(timer);
  set({ text, undo });
  timer = window.setTimeout(() => set(null), 10_000);
}
export function UndoBar() {
  const now = useSyncExternalStore((f) => { watchers.add(f); return () => watchers.delete(f); }, () => note);
  return <div role="status" className={now ? "undo" : undefined}>{now && <><span>{now.text}</span><button type="button" onClick={() => { now.undo(); clearTimeout(timer); set(null); }}>Undo</button></>}</div>;
}
