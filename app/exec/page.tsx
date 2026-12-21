"use client";

import Link from "next/link";
import Shell from "@/components/shell";
import { CheckRow, type Check } from "@/components/checks";
import { ErrorNote, Loading, Mono, Panel, Stat, Tag } from "@/components/ui";
import { date, money, qty } from "@/lib/client";
import { useApi } from "@/lib/hooks";

type K = { open_po_cents: number; pos_awaiting_approval: number; overdue_pos: number; inventory_cents: number; open_work_orders: number; late_work_orders: number; lots_on_hold: number; pending_inspections: number; pending_adjustments: number; on_time_delivery_pct: number | null; yield_pct: number | null };
type WO = { id: number; wo_no: string; sku: string; qty: number; status: string; due_date: string; priority: number };
type Short = { sku: string; planned_qty: number; action: string; release_date: string | null; urgency: string };

export default function Exec() {
  const k = useApi<K>("/analytics/kpis");
  const checks = useApi<{ healthy: boolean; checks: Check[] }>("/ops/checks");
  const wos = useApi<WO[]>("/work-orders?status=planned,released,in_progress");
  const shortages = useApi<Short[]>("/planning/shortages");
  const aging = useApi<{ buckets: { bucket: string; value_cents: number }[] }>("/analytics/inventory-aging");
  const d = k.data;
  const issues = checks.data?.checks.filter((c) => c.severity !== "ok") ?? [];
  const total = aging.data?.buckets.reduce((s, b) => s + b.value_cents, 0) ?? 0;

  return (
    <Shell title="Plant dashboard" kicker="Pune Pump Works · today">
      <ErrorNote error={k.error} />
      {!d ? <Loading rows={3} /> : (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Stat label="On-time delivery" value={`${d.on_time_delivery_pct ?? "—"}%`} hint="shipments, 90 days" tone={(d.on_time_delivery_pct ?? 0) < 85 ? "warn" : "go"} />
          <Stat label="Production yield" value={`${d.yield_pct ?? "—"}%`} hint="good ÷ total, 90 days" tone="go" />
          <Stat label="Inventory value" value={money(d.inventory_cents)} hint="at standard cost" />
          <Stat label="Open PO commitment" value={money(d.open_po_cents)} hint={`${d.pos_awaiting_approval} awaiting approval`} />
          <Stat label="Work orders open" value={d.open_work_orders} hint={`${d.late_work_orders} late`} tone={d.late_work_orders ? "alarm" : "plain"} />
          <Stat label="Quality" value={`${d.lots_on_hold} hold`} hint={`${d.pending_inspections} awaiting inspection`} tone={d.lots_on_hold ? "alarm" : "plain"} />
        </div>
      )}

      <div className="grid gap-5 xl:grid-cols-[3fr_2fr] [&>*]:min-w-0">
        <Panel title="Incident checks" subtitle={checks.data ? (checks.data.healthy ? `No critical issues · ${issues.length} warning${issues.length === 1 ? "" : "s"}` : "Critical issue open") : undefined}
          actions={<Link href="/ops" className="text-sm underline">Open console</Link>}>
          {checks.isLoading ? <Loading rows={5} /> : (
            <div className="space-y-2">{checks.data?.checks.map((c) => <CheckRow key={c.id} c={c} />)}</div>
          )}
        </Panel>
        <div className="space-y-5">
          <Panel title="Material signals" subtitle="MRP: what must be bought or made" actions={<Link href="/planning" className="text-sm underline">MRP</Link>}>
            {shortages.isLoading ? <Loading /> : (
              <ul className="divide-y divide-line/70 text-sm">
                {shortages.data?.slice(0, 6).map((s) => (
                  <li key={s.sku} className="flex items-center justify-between gap-2 py-1.5">
                    <span><Mono className="font-medium">{s.sku}</Mono> <span className="text-steel">{s.action} {qty(s.planned_qty)}</span></span>
                    <span className="flex items-center gap-2"><Mono className="text-xs">{date(s.release_date)}</Mono><Tag status={s.urgency === "late" ? "late" : s.urgency === "this week" ? "warn" : "planned"} label={s.urgency} /></span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="Open work orders">
            {wos.isLoading ? <Loading /> : (
              <ul className="divide-y divide-line/70 text-sm">
                {wos.data?.map((w) => (
                  <li key={w.id} className="flex items-center justify-between gap-2 py-1.5">
                    <span><Mono className="font-medium">{w.wo_no}</Mono> {w.sku} × <Mono>{qty(w.qty)}</Mono></span>
                    <span className="flex items-center gap-2"><Mono className="text-xs">{date(w.due_date)}</Mono><Tag status={w.status} /></span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="Stock by age">
            {aging.data && (
              <div className="flex h-6 w-full overflow-hidden rounded-sm ring-1 ring-line">
                {aging.data.buckets.map((b, i) => (
                  <div key={b.bucket} title={`${b.bucket}: ${money(b.value_cents)}`} className={["bg-ink/80", "bg-ink/55", "bg-safety", "bg-alarm"][i]} style={{ width: `${(b.value_cents / total) * 100}%` }} />
                ))}
              </div>
            )}
            <div className="mt-2 flex flex-wrap gap-3 text-xs text-steel">{aging.data?.buckets.map((b) => <span key={b.bucket}>{b.bucket}: <Mono>{money(b.value_cents)}</Mono></span>)}</div>
          </Panel>
        </div>
      </div>
    </Shell>
  );
}
