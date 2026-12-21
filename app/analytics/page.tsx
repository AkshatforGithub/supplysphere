"use client";

import Shell from "@/components/shell";
import { Empty, Loading, Mono, Panel, Table } from "@/components/ui";
import { api, money, qty } from "@/lib/client";
import { useApi } from "@/lib/hooks";

type Sup = { code: string; name: string; receipts: number; on_time_pct: number | null; avg_days_late: number | null; lots_inspected: number; reject_pct: number | null; spend_cents: number; overdue_pos: number };
type Aging = { buckets: { bucket: string; qty_lines: number; value_cents: number }[]; expiring_30d: { sku: string; lot_no: string; expiry: string; on_hand: number }[] };
type Yield = { sku: string; name: string; work_orders: number; good: number; scrap: number; yield_pct: number }[];
type Ful = { summary: { shipped: number; on_time_pct: number; avg_days_to_ship: number; late_open: number }; by_customer: { customer: string; dispatches: number; units: number; on_time_pct: number }[] };
type Down = { code: string; name: string; events: number; minutes: number; availability_pct: number; top_reasons: { reason: string; minutes: number }[] | null }[];

function Csv({ report }: { report: string }) {
  return (
    <button className="text-xs underline" onClick={async () => {
      const t = await api<string>(`/analytics/${report}?format=csv`, { raw: true });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([t], { type: "text/csv" }));
      a.download = `${report}.csv`;
      a.click();
    }}>CSV</button>
  );
}

function Bar({ pct, tone = "ink" }: { pct: number; tone?: "ink" | "safety" | "alarm" | "go" }) {
  const c = { ink: "bg-ink/75", safety: "bg-safety", alarm: "bg-alarm", go: "bg-go" }[tone];
  return <div className="h-2 w-full rounded-sm bg-panel ring-1 ring-line"><div className={`h-full rounded-sm ${c}`} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} /></div>;
}

export default function Analytics() {
  const sup = useApi<Sup[]>("/analytics/suppliers");
  const aging = useApi<Aging>("/analytics/inventory-aging");
  const yld = useApi<Yield>("/analytics/yield");
  const ful = useApi<Ful>("/analytics/fulfillment");
  const down = useApi<Down>("/analytics/downtime");
  const maxAge = Math.max(...(aging.data?.buckets.map((b) => b.value_cents) ?? [1]), 1);

  return (
    <Shell title="Operations analytics" kicker="Last 30–120 days">
      <Panel title="Supplier performance" actions={<Csv report="suppliers" />} subtitle="On time = received on or before the promised date">
        {sup.isLoading ? <Loading /> : (
          <Table>
            <thead><tr><th>Supplier</th><th className="text-right">Receipts</th><th className="w-48">On time</th><th className="text-right">Avg days late</th><th className="text-right">QC reject</th><th className="text-right">Overdue POs</th><th className="text-right">Spend</th></tr></thead>
            <tbody>
              {sup.data?.map((s) => (
                <tr key={s.code}>
                  <td>{s.name}<div className="text-xs text-steel"><Mono>{s.code}</Mono></div></td>
                  <td className="text-right"><Mono>{s.receipts}</Mono></td>
                  <td><Bar pct={s.on_time_pct ?? 0} tone={(s.on_time_pct ?? 0) < 60 ? "alarm" : (s.on_time_pct ?? 0) < 90 ? "safety" : "go"} /><Mono className="text-xs">{s.on_time_pct ?? "—"}%</Mono></td>
                  <td className="text-right"><Mono>{s.avg_days_late ?? "—"}</Mono></td>
                  <td className="text-right"><Mono className={(s.reject_pct ?? 0) > 0 ? "text-alarm" : ""}>{s.reject_pct ?? "—"}%</Mono></td>
                  <td className="text-right"><Mono>{s.overdue_pos}</Mono></td>
                  <td className="text-right"><Mono>{money(s.spend_cents)}</Mono></td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="Inventory aging" actions={<Csv report="inventory-aging" />} subtitle="Stock value by lot age (standard cost)">
          {aging.isLoading ? <Loading /> : (
            <div className="space-y-3">
              {aging.data?.buckets.map((b) => (
                <div key={b.bucket} className="grid grid-cols-[90px_1fr_100px] items-center gap-3 text-sm">
                  <span className="display font-semibold">{b.bucket}</span>
                  <Bar pct={(b.value_cents / maxAge) * 100} tone={b.bucket.startsWith("90") ? "alarm" : b.bucket.startsWith("61") ? "safety" : "ink"} />
                  <Mono className="text-right">{money(b.value_cents)}</Mono>
                </div>
              ))}
              <div className="border-t border-line pt-2 text-sm">
                <div className="label-text">Expiring within 30 days</div>
                {aging.data?.expiring_30d.length ? aging.data.expiring_30d.map((e) => <div key={e.lot_no}><Mono>{e.lot_no}</Mono> · {e.sku} · {qty(e.on_hand)} · <Mono className="text-alarm">{e.expiry}</Mono></div>) : <span className="text-steel">None</span>}
              </div>
            </div>
          )}
        </Panel>
        <Panel title="Production yield" actions={<Csv report="yield" />} subtitle="Good output ÷ (good + scrap), 90 days">
          {yld.isLoading ? <Loading /> : !yld.data?.length ? <Empty>No production</Empty> : (
            <div className="space-y-3">
              {yld.data.map((y) => (
                <div key={y.sku} className="grid grid-cols-[110px_1fr_60px] items-center gap-3 text-sm">
                  <Mono className="font-medium">{y.sku}</Mono>
                  <div><Bar pct={y.yield_pct} tone={y.yield_pct < 92 ? "safety" : "go"} /><div className="mt-0.5 text-[11px] text-steel">{qty(y.good)} good · {qty(y.scrap)} scrap · {y.work_orders} WO</div></div>
                  <Mono className="text-right">{y.yield_pct}%</Mono>
                </div>
              ))}
            </div>
          )}
        </Panel>
        <Panel title="Order fulfilment" actions={<Csv report="fulfillment" />}>
          {ful.isLoading ? <Loading /> : ful.data && (
            <>
              <div className="mb-3 grid grid-cols-4 gap-2 text-center">
                <div><div className="label-text">Shipped</div><Mono className="text-xl">{ful.data.summary.shipped}</Mono></div>
                <div><div className="label-text">On time</div><Mono className="text-xl">{ful.data.summary.on_time_pct ?? "—"}%</Mono></div>
                <div><div className="label-text">Days to ship</div><Mono className="text-xl">{ful.data.summary.avg_days_to_ship ?? "—"}</Mono></div>
                <div><div className="label-text">Late, open</div><Mono className="text-xl">{ful.data.summary.late_open}</Mono></div>
              </div>
              <Table>
                <thead><tr><th>Customer</th><th className="text-right">Dispatches</th><th className="text-right">Units</th><th className="text-right">On time</th></tr></thead>
                <tbody>{ful.data.by_customer.map((c) => <tr key={c.customer}><td>{c.customer}</td><td className="text-right"><Mono>{c.dispatches}</Mono></td><td className="text-right"><Mono>{qty(c.units)}</Mono></td><td className="text-right"><Mono>{c.on_time_pct}%</Mono></td></tr>)}</tbody>
              </Table>
            </>
          )}
        </Panel>
        <Panel title="Downtime" actions={<Csv report="downtime" />} subtitle="30 days; availability vs. scheduled hours">
          {down.isLoading ? <Loading /> : (
            <div className="space-y-3">
              {down.data?.map((d) => (
                <div key={d.code} className="text-sm">
                  <div className="flex items-center justify-between"><span><Mono className="font-medium">{d.code}</Mono> <span className="text-steel">{d.name}</span></span><Mono>{d.minutes} min · {d.availability_pct}%</Mono></div>
                  <div className="mt-1 flex flex-wrap gap-1.5">{d.top_reasons?.map((r) => <span key={r.reason} className="rounded bg-panel px-2 py-0.5 text-xs ring-1 ring-line">{r.reason} · <Mono>{r.minutes}m</Mono></span>)}</div>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>
    </Shell>
  );
}
