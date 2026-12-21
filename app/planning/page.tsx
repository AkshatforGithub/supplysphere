"use client";

import { useState } from "react";
import Shell, { useDemoUser } from "@/components/shell";
import { Button, Empty, ErrorNote, Loading, Mono, Panel, Table, Tag } from "@/components/ui";
import { date, qty } from "@/lib/client";
import { useAction, useApi } from "@/lib/hooks";

type Row = { item_id: number; sku: string; kind: string; level: number; gross: number; available: number; scheduled_receipts: number; safety_stock: number; net: number; planned_qty: number; need_date: string | null; release_date: string | null; action: string; late: boolean; sources: string[] };
type Mrp = { took_ms: number; assumptions: string[]; rows: Row[] };
type Reorder = { assumptions: string[]; rows: { item_id: number; sku: string; avg_daily_usage: number; lead_time_days: number; safety_stock: number; suggested_reorder_point: number; current_reorder_point: number; stock_position: number; reorder_now: boolean; suggested_order_qty: number }[] };
type Forecast = { sku: string; history: number[]; level: number; forecast: number[]; mad: number | null; method: string }[];
type Capacity = { assumptions: string[]; centers: { work_center: string; overloaded: boolean; weeks: { week: string; load_hours: number; capacity_hours: number; utilization_pct: number }[] }[] };

function Spark({ values, forecast }: { values: number[]; forecast: number[] }) {
  const all = [...values, ...forecast];
  const max = Math.max(...all, 1);
  const w = 12;
  return (
    <svg width={all.length * w} height={40} role="img" aria-label="weekly demand and forecast">
      {all.map((v, i) => {
        const h = (v / max) * 34;
        const f = i >= values.length;
        return <rect key={i} x={i * w + 1} y={38 - h} width={w - 3} height={Math.max(h, 1)} className={f ? "fill-safety" : "fill-ink/70"} />;
      })}
      <line x1={values.length * w - 1} x2={values.length * w - 1} y1={0} y2={40} className="stroke-dust" strokeDasharray="2 2" />
    </svg>
  );
}

export default function Planning() {
  const user = useDemoUser();
  const mrp = useApi<Mrp>("/planning/mrp");
  const reorder = useApi<Reorder>("/planning/reorder");
  const forecast = useApi<Forecast>("/planning/forecast");
  const cap = useApi<Capacity>("/planning/capacity");
  const [picked, setPicked] = useState<number[]>([]);
  const raise = useAction<unknown, { po_no: string }[]>(() => setPicked([]));
  const buys = (mrp.data?.rows ?? []).filter((r) => r.action === "buy");

  return (
    <Shell title="Planning & MRP" kicker="Material requirements">
      <Panel
        title="MRP run"
        subtitle={mrp.data ? `Netted ${mrp.data.rows.length} items level by level in ${mrp.data.took_ms} ms` : undefined}
        actions={user?.role === "planner" && buys.length > 0 && (
          <Button disabled={!picked.length} busy={raise.isPending} onClick={() => raise.mutate({ path: "/planning/requisitions", body: { item_ids: picked } })}>
            Raise POs for {picked.length || "selected"} item{picked.length === 1 ? "" : "s"}
          </Button>
        )}
      >
        <ErrorNote error={mrp.error ?? raise.error} />
        {raise.data && <div className="mb-3 rounded border-l-4 border-go bg-emerald-50 px-3 py-2 text-sm">Raised {raise.data.map((p) => p.po_no).join(", ")} and sent for approval.</div>}
        {mrp.isLoading ? <Loading rows={8} /> : (
          <Table>
            <thead><tr>{user?.role === "planner" && <th />}<th>Lvl</th><th>Item</th><th className="text-right">Gross need</th><th className="text-right">Usable</th><th className="text-right">Incoming</th><th className="text-right">Safety</th><th className="text-right">Net</th><th>Action</th><th>Release by</th><th>Driven by</th></tr></thead>
            <tbody>
              {mrp.data?.rows.map((r) => (
                <tr key={r.item_id} className={r.late ? "bg-red-50/60" : ""}>
                  {user?.role === "planner" && <td>{r.action === "buy" && <input type="checkbox" aria-label={`select ${r.sku}`} checked={picked.includes(r.item_id)} onChange={(e) => setPicked(e.target.checked ? [...picked, r.item_id] : picked.filter((x) => x !== r.item_id))} />}</td>}
                  <td className="text-steel">{r.level}</td>
                  <td><Mono className="font-medium">{r.sku}</Mono></td>
                  <td className="text-right"><Mono>{qty(r.gross)}</Mono></td>
                  <td className="text-right"><Mono>{qty(r.available)}</Mono></td>
                  <td className="text-right"><Mono>{qty(r.scheduled_receipts)}</Mono></td>
                  <td className="text-right"><Mono>{qty(r.safety_stock)}</Mono></td>
                  <td className="text-right"><Mono className={r.net > 0 ? "font-semibold" : "text-dust"}>{qty(r.net)}</Mono></td>
                  <td>{r.action === "none" ? <span className="text-xs text-dust">covered</span> : <Tag status={r.action === "buy" ? "pending" : "approved"} label={`${r.action} ${qty(r.planned_qty)}`} />}</td>
                  <td><Mono className={r.late ? "font-semibold text-alarm" : ""}>{date(r.release_date)}</Mono>{r.late && <div className="text-[10px] font-semibold uppercase text-alarm">late</div>}</td>
                  <td className="max-w-[200px] text-xs text-steel">{r.sources.join(", ")}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        {mrp.data && (
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer font-semibold">Assumptions behind these numbers</summary>
            <ul className="mt-1 list-disc pl-5 text-steel">{mrp.data.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
          </details>
        )}
      </Panel>

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="Reorder points" subtitle={reorder.data?.assumptions.join(" · ")}>
          {reorder.isLoading ? <Loading /> : (
            <Table>
              <thead><tr><th>Item</th><th className="text-right">Use / day</th><th className="text-right">Lead</th><th className="text-right">ROP now → suggested</th><th className="text-right">Position</th><th>Order</th></tr></thead>
              <tbody>
                {reorder.data?.rows.map((r) => (
                  <tr key={r.item_id}>
                    <td><Mono>{r.sku}</Mono></td>
                    <td className="text-right"><Mono>{r.avg_daily_usage}</Mono></td>
                    <td className="text-right"><Mono>{r.lead_time_days} d</Mono></td>
                    <td className="text-right"><Mono>{qty(r.current_reorder_point)} → {qty(r.suggested_reorder_point)}</Mono></td>
                    <td className="text-right"><Mono>{qty(r.stock_position)}</Mono></td>
                    <td>{r.reorder_now ? <Tag status="late" label={`order ${qty(r.suggested_order_qty)}`} /> : <span className="text-xs text-dust">ok</span>}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Panel>
        <div className="space-y-5">
          <Panel title="Demand forecast" subtitle="Weekly shipments (dark) and baseline forecast (yellow)">
            {forecast.isLoading ? <Loading /> : !forecast.data?.length ? <Empty>No history</Empty> : (
              <div className="space-y-3">
                {forecast.data.map((f) => (
                  <div key={f.sku} className="flex flex-wrap items-center gap-4">
                    <div className="w-28"><Mono className="font-medium">{f.sku}</Mono><div className="text-xs text-steel">{f.level}/wk · MAD {f.mad ?? "—"}</div></div>
                    <Spark values={f.history} forecast={f.forecast} />
                  </div>
                ))}
                <p className="text-xs text-steel">{forecast.data[0].method}; MAD = mean absolute error of the same method on past weeks.</p>
              </div>
            )}
          </Panel>
          <Panel title="Work center load" subtitle={cap.data?.assumptions.join(" · ")}>
            {cap.isLoading ? <Loading /> : (
              <div className="space-y-3">
                {cap.data?.centers.map((c) => (
                  <div key={c.work_center}>
                    <div className="mb-1 flex items-center gap-2 text-sm"><Mono className="font-medium">{c.work_center}</Mono>{c.overloaded && <Tag status="late" label="overloaded" />}</div>
                    <div className="grid grid-cols-4 gap-2">
                      {c.weeks.map((w) => (
                        <div key={w.week} className="text-[11px]">
                          <div className="h-2 overflow-hidden rounded-sm bg-panel ring-1 ring-line">
                            <div className={`h-full ${w.utilization_pct > 100 ? "hazard" : w.utilization_pct > 80 ? "bg-safety" : "bg-ink/70"}`} style={{ width: `${Math.min(100, w.utilization_pct)}%` }} />
                          </div>
                          <div className="num mt-0.5 text-steel">wk {date(w.week)} · {w.utilization_pct}%</div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>
      </div>
    </Shell>
  );
}
