"use client";

import { useState } from "react";
import { Tag } from "./ui";

export type Check = { id: string; title: string; severity: "ok" | "warn" | "critical"; count: number; hint: string; rows: Record<string, unknown>[] };

const fmt = (v: unknown) => (v === null || v === undefined ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v).replace(/T(\d\d:\d\d).*Z$/, " $1"));

export function CheckRow({ c, defaultOpen = false }: { c: Check; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const bar = { ok: "bg-go", warn: "bg-safety", critical: "hazard" }[c.severity];
  return (
    <div className="overflow-hidden rounded border border-line bg-paper">
      <button className="flex w-full items-center gap-3 px-3 py-2.5 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className={`h-8 w-1.5 shrink-0 rounded-sm ${bar}`} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{c.title}</span>
          <span className="block truncate text-xs text-steel">{c.count ? c.hint : "Nothing found"}</span>
        </span>
        <span className="num text-lg">{c.count}</span>
        <Tag status={c.severity} />
      </button>
      {open && c.rows.length > 0 && (
        <div className="overflow-x-auto border-t border-line bg-panel px-3 py-2">
          <table className="w-full text-xs">
            <thead><tr>{Object.keys(c.rows[0]).map((k) => <th key={k} className="px-1.5 py-1 text-left font-semibold uppercase tracking-wider text-steel">{k.replace(/_/g, " ")}</th>)}</tr></thead>
            <tbody>{c.rows.slice(0, 20).map((r, i) => <tr key={i} className="border-t border-line/60">{Object.values(r).map((v, j) => <td key={j} className="num px-1.5 py-1">{fmt(v)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
