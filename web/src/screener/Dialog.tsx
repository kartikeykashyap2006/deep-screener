import { useEffect, useId, useRef, type ReactNode } from "react";

/** A window over the page; on a phone it's a sheet from the bottom. The browser keeps focus inside and closes it on Escape. */
export function Dialog({ title, onClose, children, foot, wide, onBack }: { title: ReactNode; onClose: () => void; children: ReactNode; foot?: ReactNode; wide?: boolean; onBack?: () => void }) {
  const box = useRef<HTMLDialogElement>(null), id = useId();
  useEffect(() => {
    const d = box.current!, from = document.activeElement as HTMLElement | null;
    if (!d.open) d.showModal();
    // The browser would pick the close button.
    (d.querySelector<HTMLElement>("[data-focus]") ?? d).focus();
    // The page behind shouldn't scroll.
    const was = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => { document.documentElement.style.overflow = was; d.close(); if (from?.isConnected) from.focus({ preventScroll: true }); };
  }, []);
  return (
    <dialog ref={box} className={wide ? "scr-dialog scr-wide" : "scr-dialog"} aria-labelledby={id} tabIndex={-1} onCancel={(e) => { e.preventDefault(); onClose(); }} onPointerDown={(e) => { if (e.target === box.current) onClose(); }}>
      <div className="scr-dialog-in">
        <header>
          {onBack && <button type="button" className="scr-back" onClick={onBack} aria-label="Back to the list">‹</button>}
          <h2 id={id}>{title}</h2>
          <button type="button" className="scr-x" onClick={onClose} aria-label="Close">×</button>
        </header>
        <div className="scr-dialog-body">{children}</div>
        {foot && <footer>{foot}</footer>}
      </div>
    </dialog>
  );
}
