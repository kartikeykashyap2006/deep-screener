import { useEffect, useState } from "react";

/** A short message with a way back, shown after something is removed. */
export function useUndo() {
  const [note, set] = useState<{ text: string; undo: () => void } | null>(null);
  useEffect(() => { if (!note) return; const t = setTimeout(() => set(null), 10_000); return () => clearTimeout(t); }, [note]);
  const bar = <div role="status" className={note ? "wl-undo" : undefined}>{note && <><span>{note.text}</span><button type="button" onClick={() => { note.undo(); set(null); }}>Undo</button></>}</div>;
  return [bar, (text: string, undo: () => void) => set({ text, undo })] as const;
}
