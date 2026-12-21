"use client";

import { useEffect, useRef } from "react";
import { ApiFailure } from "@/lib/client";

type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: "primary" | "dark" | "ghost" | "danger" | "go"; busy?: boolean };

export function Button({ tone = "primary", busy, className = "", children, disabled, ...rest }: BtnProps) {
  const tones = {
    primary: "bg-safety text-ink hover:bg-safety-deep shadow-[inset_0_-2px_0_rgba(0,0,0,0.18)]",
    dark: "bg-ink text-paper hover:bg-cab-2",
    ghost: "border border-line bg-paper text-ink hover:border-ink",
    danger: "bg-alarm text-white hover:brightness-110",
    go: "bg-go text-white hover:brightness-110",
  };
  return (
    <button className={`btn ${tones[tone]} ${className}`} disabled={disabled || busy} {...rest}>
      {busy && <span className="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />}
      {children}
    </button>
  );
}

const TAG_TONES: Record<string, string> = {
  // neutral / waiting
  draft: "bg-stone-200 text-steel",
  planned: "bg-stone-200 text-steel",
  pending: "bg-amber-100 text-amber-900",
  pending_approval: "bg-amber-100 text-amber-900",
  quarantine: "bg-amber-100 text-amber-900",
  labelled: "bg-sky-100 text-sky-900",
  // moving
  approved: "bg-sky-100 text-sky-900",
  sent: "bg-sky-100 text-sky-900",
  acknowledged: "bg-indigo-100 text-indigo-900",
  released: "bg-emerald-100 text-emerald-900",
  in_progress: "bg-sky-100 text-sky-900",
  partially_received: "bg-indigo-100 text-indigo-900",
  // done
  received: "bg-emerald-100 text-emerald-900",
  completed: "bg-emerald-100 text-emerald-900",
  closed: "bg-stone-300 text-ink",
  shipped: "bg-emerald-100 text-emerald-900",
  pass: "bg-emerald-100 text-emerald-900",
  applied: "bg-emerald-100 text-emerald-900",
  done: "bg-emerald-100 text-emerald-900",
  ok: "bg-emerald-100 text-emerald-900",
  // bad
  on_hold: "hazard-soft bg-amber-50 text-ink ring-1 ring-ink/70",
  hold: "hazard-soft bg-amber-50 text-ink ring-1 ring-ink/70",
  rejected: "bg-red-100 text-alarm",
  fail: "bg-red-100 text-alarm",
  failed: "bg-red-100 text-alarm",
  dead: "bg-alarm text-white",
  critical: "bg-alarm text-white",
  warn: "bg-amber-100 text-amber-900",
  cancelled: "bg-stone-200 text-dust line-through",
  late: "bg-red-100 text-alarm",
};

/** Status chip styled like a floor tag: punched hole + label. */
export function Tag({ status, label }: { status: string; label?: string }) {
  const tone = TAG_TONES[status] ?? "bg-stone-200 text-steel";
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-[3px] py-0.5 pl-1.5 pr-2 text-[11px] font-semibold uppercase tracking-wider ${tone}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-current opacity-60" aria-hidden />
      {label ?? status.replace(/_/g, " ")}
    </span>
  );
}

export function Panel({ title, actions, children, className = "", subtitle }: { title?: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`panel ${className}`}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
          <div>
            {title && <h2 className="display text-lg font-semibold leading-tight">{title}</h2>}
            {subtitle && <p className="text-xs text-steel">{subtitle}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Stat({ label, value, hint, tone = "plain" }: { label: string; value: React.ReactNode; hint?: React.ReactNode; tone?: "plain" | "warn" | "alarm" | "go" }) {
  const bar = { plain: "bg-line", warn: "bg-safety", alarm: "bg-alarm", go: "bg-go" }[tone];
  return (
    <div className="panel relative overflow-hidden px-4 pb-3 pt-4">
      <span className={`absolute inset-x-0 top-0 h-1 ${bar}`} aria-hidden />
      <div className="label-text">{label}</div>
      <div className="num text-2xl font-medium leading-tight">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-steel">{hint}</div>}
    </div>
  );
}

/** Bin gauge: on-hand bar with the reserved part hatched. */
export function Gauge({ onHand, reserved, max, unit }: { onHand: number; reserved: number; max: number; unit?: string }) {
  const pct = max > 0 ? Math.min(100, (onHand / max) * 100) : 0;
  const resPct = onHand > 0 ? Math.min(100, (reserved / onHand) * 100) : 0;
  return (
    <div className="w-full" title={`${onHand} on hand, ${reserved} reserved`}>
      <div className="h-3 w-full overflow-hidden rounded-sm border border-line bg-panel">
        <div className="relative h-full bg-ink/80" style={{ width: `${pct}%` }}>
          <div className="hazard absolute inset-y-0 right-0 opacity-90" style={{ width: `${resPct}%` }} />
        </div>
      </div>
      <div className="num mt-0.5 flex justify-between text-[11px] text-steel">
        <span>{Number(onHand).toLocaleString("en-US", { maximumFractionDigits: 2 })} {unit}</span>
        {reserved > 0 && <span>{Number(reserved).toLocaleString("en-US", { maximumFractionDigits: 2 })} reserved</span>}
      </div>
    </div>
  );
}

export function HazardBand({ children }: { children: React.ReactNode }) {
  return (
    <div className="overflow-hidden rounded-md border-2 border-ink bg-paper">
      <div className="hazard h-2" aria-hidden />
      <div className="px-4 py-2.5 text-sm">{children}</div>
    </div>
  );
}

export function Loading({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-2" role="status" aria-label="Loading">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-5 animate-pulse rounded bg-line/60" style={{ width: `${90 - i * 12}%` }} />
      ))}
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="rounded border border-dashed border-line px-4 py-6 text-center text-sm text-steel">{children}</div>;
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  const e = error as ApiFailure;
  const details = Array.isArray(e.details)
    ? (e.details as unknown[])
    : e.details && typeof e.details === "object"
      ? ((e.details as Record<string, unknown>).shortages as unknown[]) ?? ((e.details as Record<string, unknown>).problems as unknown[]) ?? ((e.details as Record<string, unknown>).lots as unknown[]) ?? []
      : [];
  return (
    <div role="alert" className="rounded border-l-4 border-alarm bg-red-50 px-3 py-2 text-sm text-ink">
      <div className="font-medium">{e.message ?? String(error)}</div>
      {details.length > 0 && (
        <ul className="mt-1 list-disc pl-5 text-xs text-steel">
          {details.map((d, i) => (
            <li key={i}>
              {typeof d === "string"
                ? d
                : (d as { sku?: string; short?: number }).sku
                  ? `${(d as { sku: string }).sku}: need ${(d as { required: number }).required}, available ${(d as { available: number }).available}, short ${(d as { short: number }).short}`
                  : `${(d as { path?: string }).path ?? ""} ${(d as { message?: string }).message ?? JSON.stringify(d)}`}
            </li>
          ))}
        </ul>
      )}
      {e.requestId && <div className="num mt-1 text-[10px] text-dust">request {e.requestId}</div>}
    </div>
  );
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    ref.current?.querySelector<HTMLElement>("input,select,textarea,button")?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/50 p-0 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} className={`panel max-h-[92vh] w-full overflow-y-auto rounded-b-none sm:rounded-md ${wide ? "sm:max-w-3xl" : "sm:max-w-lg"}`}>
        <div className="hazard h-1.5" aria-hidden />
        <header className="flex items-center justify-between border-b border-line px-4 py-2.5">
          <h2 className="display text-lg font-semibold">{title}</h2>
          <button onClick={onClose} className="rounded px-2 text-xl leading-none text-steel hover:text-ink" aria-label="Close">×</button>
        </header>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="label-text">{label}</span>
      {children}
      {hint && <span className="mt-0.5 block text-[11px] text-dust">{hint}</span>}
    </label>
  );
}

export function Table({ children }: { children: React.ReactNode }) {
  return (
    <div className="-mx-4 overflow-x-auto px-4">
      <table className="w-full border-collapse text-sm [&_td]:border-b [&_td]:border-line/70 [&_td]:px-2 [&_td]:py-2 [&_th]:border-b-2 [&_th]:border-ink [&_th]:px-2 [&_th]:py-1.5 [&_th]:text-left [&_th]:text-[11px] [&_th]:font-semibold [&_th]:uppercase [&_th]:tracking-wider [&_th]:text-steel">
        {children}
      </table>
    </div>
  );
}

export function Mono({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <span className={`num whitespace-nowrap text-[13px] ${className}`}>{children}</span>;
}
