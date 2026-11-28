"use client";
/* Menus and small dialogs for posts. A menu opens over the page (not inside the feed's
   box, which would cut it off), below its button, or above when there is no room below,
   and closes on a click outside, Escape, scroll or resize. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

export function Popover({ anchor, onClose, align = "left", children, label }: { anchor: HTMLElement | null; onClose: () => void; align?: "left" | "right"; children: React.ReactNode; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; up: boolean } | null>(null);

  useLayoutEffect(() => {
    const place = () => {
      if (!anchor || !box.current) return;
      const a = anchor.getBoundingClientRect();
      const w = box.current.offsetWidth;
      const h = box.current.offsetHeight;
      const up = a.bottom + 6 + h > window.innerHeight - 8 && a.top - 6 - h > 8;
      const left = Math.min(Math.max(8, align === "right" ? a.right - w : a.left), window.innerWidth - w - 8);
      setPos({ top: up ? a.top - 6 - h : a.bottom + 6, left, up });
    };
    place();
  }, [anchor, align]);

  useEffect(() => {
    const away = (e: Event) => {
      if (box.current?.contains(e.target as Node) || anchor?.contains(e.target as Node)) return;
      onClose();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const gone = () => onClose();
    document.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", key);
    window.addEventListener("scroll", gone, true);
    window.addEventListener("resize", gone);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", key);
      window.removeEventListener("scroll", gone, true);
      window.removeEventListener("resize", gone);
    };
  }, [anchor, onClose]);

  return createPortal(
    <div
      ref={box}
      role="menu"
      aria-label={label}
      style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999 }}
      className={`fixed z-[75] min-w-56 overflow-hidden rounded-xl border border-border bg-surface p-1 shadow-2xl shadow-black/60 ${pos ? (pos.up ? "menu-up" : "menu-down") : "invisible"}`}
      onClick={(e) => e.stopPropagation()}
    >
      {children}
    </div>,
    document.body,
  );
}

export function MenuItem({ icon, label, hint, onClick, danger = false, on = false }: { icon: React.ReactNode; label: string; hint?: string; onClick: () => void; danger?: boolean; on?: boolean }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={`flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none ${danger ? "text-negative" : on ? "text-positive" : "text-text"}`}
    >
      <span className="mt-0.5 shrink-0">{icon}</span>
      <span className="min-w-0">
        <span className="block text-sm font-medium">{label}</span>
        {hint && <span className="mt-0.5 block text-xs font-normal text-muted">{hint}</span>}
      </span>
    </button>
  );
}

export function MenuLine() {
  return <div className="mx-2 my-1 h-px bg-border" role="separator" />;
}

/** A small dialog over the page, closed by Escape or a click outside. */
export function SmallDialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[85] flex items-end justify-center bg-black/70 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className="fade-up w-full max-w-sm overflow-hidden rounded-t-2xl border border-border bg-surface sm:rounded-2xl">
        <header className="flex items-center justify-between border-b border-border px-5 py-3">
          <h2 className="text-base font-medium text-text">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="flex size-8 items-center justify-center rounded-full text-text-2 hover:bg-surface-2 hover:text-text">
            <X size={16} strokeWidth={1.5} />
          </button>
        </header>
        <div className="p-5">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

const REASONS = ["Scam or fake coin", "Spam", "Abuse or hate", "Pump and dump", "Something else"];

/** Reporting a post: a reason picked (and a note), then sent. */
export function ReportDialog({ onSend, onClose }: { onSend: (reason: string) => Promise<void>; onClose: () => void }) {
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!reason || busy) return;
    setBusy(true);
    try {
      await onSend(note.trim() ? `${reason}: ${note.trim()}` : reason);
      onClose();
    } finally {
      setBusy(false);
    }
  };
  return (
    <SmallDialog title="Report this post" onClose={onClose}>
      <p className="text-sm text-text-2">Kixo looks at every report. Five reports hide a post until it is checked</p>
      <div className="mt-4 flex flex-col gap-1.5" role="radiogroup" aria-label="Reason">
        {REASONS.map((r) => (
          <button
            key={r}
            type="button"
            role="radio"
            aria-checked={reason === r}
            onClick={() => setReason(r)}
            className={`h-10 rounded-lg border px-3 text-left text-sm transition-colors ${reason === r ? "border-emerald/50 bg-emerald/10 text-text" : "border-border text-text-2 hover:bg-surface-2 hover:text-text"}`}
          >
            {r}
          </button>
        ))}
      </div>
      <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={150} rows={2} placeholder="Anything else (optional)" className="mt-3 w-full resize-none rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text outline-none placeholder:text-muted focus:border-emerald/50" />
      <button type="button" onClick={() => void send()} disabled={!reason || busy} className="mt-4 h-10 w-full rounded-full bg-text text-sm font-medium text-bg disabled:opacity-40">
        {busy ? "Sending" : "Send report"}
      </button>
    </SmallDialog>
  );
}

/** Asking before something that cannot be undone. */
export function ConfirmDialog({ title, body, action, onConfirm, onClose }: { title: string; body: string; action: string; onConfirm: () => Promise<void>; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <SmallDialog title={title} onClose={onClose}>
      <p className="text-sm text-text-2">{body}</p>
      <div className="mt-5 grid grid-cols-2 gap-2">
        <button type="button" onClick={onClose} className="h-10 rounded-full border border-border text-sm text-text hover:bg-surface-2">
          Cancel
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onConfirm();
              onClose();
            } finally {
              setBusy(false);
            }
          }}
          className="h-10 rounded-full bg-negative text-sm font-medium text-white disabled:opacity-50"
        >
          {busy ? "Working" : action}
        </button>
      </div>
    </SmallDialog>
  );
}
