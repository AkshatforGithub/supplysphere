"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import Shell, { useDemoUser } from "@/components/shell";
import { Button, Empty, ErrorNote, HazardBand, Loading, Mono, Panel, Table, Tag } from "@/components/ui";
import { date, dateTime, qty } from "@/lib/client";
import { useAction, useApi } from "@/lib/hooks";

type Node = { id: number; lot_no: string; status: string; sku: string; base_unit: string; qty: number; depth: number; supplier_name?: string | null; supplier_lot?: string | null; child?: number; parent?: number };
type Trace = {
  lot: { id: number; lot_no: string; sku: string; item_name: string; kind: string; base_unit: string; status: string; source: string; supplier_name: string | null; supplier_lot: string | null; expiry: string | null; created_at: string };
  inspections: { id: number; plan: string; status: string; sample_size: number | null; defects: number | null; notes: string | null; inspected_at: string | null; inspector: string | null }[];
  balances: { id: number; on_hand: number; reserved: number; bin_code: string; warehouse_code: string }[];
  upstream: Node[];
  downstream: Node[];
  receipt: { gr_no: string; received_at: string; po_no: string; qty: number } | null;
  production: { wo_no: string; qty_good: number; qty_scrap: number; at: string } | null;
  dispatches: { id: number; dispatch_no: string; customer: string; status: string; shipped_at: string | null; qty: number }[];
  ledger: { at: string; reason: string; qty_delta: number; reserved_delta: number; bin_code: string; ref_type: string | null; ref_id: number | null }[];
};

function NodeChip({ n }: { n: Node }) {
  return (
    <Link href={`/lots/${n.id}`} className={`inline-flex items-center gap-2 rounded border bg-paper px-2.5 py-1.5 text-xs hover:border-ink ${n.status === "on_hold" ? "border-ink hazard-soft" : "border-line"}`}>
      <Mono className="font-medium">{n.lot_no}</Mono>
      <span className="text-steel">{n.sku}</span>
      <Mono>{qty(n.qty, n.base_unit)}</Mono>
      {n.status !== "released" && <Tag status={n.status} />}
      {n.supplier_name && <span className="text-dust">{n.supplier_name}</span>}
    </Link>
  );
}

export default function LotTrace() {
  const { id } = useParams<{ id: string }>();
  const user = useDemoUser();
  const t = useApi<Trace>(`/lots/${id}`);
  const act = useAction();
  const d = t.data;
  const levels = (nodes: Node[]) => [...new Set(nodes.map((n) => n.depth))].sort((a, b) => a - b).map((lv) => nodes.filter((n) => n.depth === lv));

  return (
    <Shell title={d ? d.lot.lot_no : "Lot trace"} kicker="Lot traceability">
      <ErrorNote error={t.error} />
      {t.isLoading && <Loading rows={6} />}
      {d && (
        <>
          {d.lot.status === "on_hold" && (
            <HazardBand>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span><strong>Quality hold.</strong> This lot cannot be issued to production or shipped. {d.inspections.find((i) => i.status === "hold")?.notes}</span>
                {user?.role === "quality" && <Button tone="go" busy={act.isPending} onClick={() => act.mutate({ path: `/lots/${d.lot.id}/release`, body: { reason: "Released after investigation" } })}>Release</Button>}
              </div>
            </HazardBand>
          )}
          <ErrorNote error={act.error} />
          <div className="grid gap-5 lg:grid-cols-[1fr_auto]">
            <Panel title={`${d.lot.sku} · ${d.lot.item_name}`} subtitle={`${d.lot.source === "receipt" ? "Received from supplier" : d.lot.source === "production" ? "Made in plant" : "Opening stock"} · created ${dateTime(d.lot.created_at)}`}>
              <div className="grid gap-4 sm:grid-cols-4">
                <div><div className="label-text">Status</div><Tag status={d.lot.status} /></div>
                <div><div className="label-text">On hand</div><Mono>{qty(d.balances.reduce((s, b) => s + b.on_hand, 0), d.lot.base_unit)}</Mono></div>
                <div><div className="label-text">Where</div>{d.balances.filter((b) => b.on_hand > 0).map((b) => <div key={b.id} className="text-sm">{b.warehouse_code} / {b.bin_code}</div>)}{!d.balances.some((b) => b.on_hand > 0) && "—"}</div>
                <div><div className="label-text">Expiry</div><Mono>{date(d.lot.expiry)}</Mono></div>
              </div>
              {d.receipt && <p className="mt-3 text-sm">From <strong>{d.lot.supplier_name}</strong> (their lot <Mono>{d.lot.supplier_lot ?? "—"}</Mono>) on <Mono>{d.receipt.po_no}</Mono> / <Mono>{d.receipt.gr_no}</Mono>, {dateTime(d.receipt.received_at)}</p>}
              {d.production && <p className="mt-3 text-sm">Made on <Mono>{d.production.wo_no}</Mono>: <Mono>{qty(d.production.qty_good)}</Mono> good, <Mono>{qty(d.production.qty_scrap)}</Mono> scrap, {dateTime(d.production.at)}</p>}
            </Panel>
            <div className="panel flex flex-col items-center justify-center p-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/v1/lots/${d.lot.id}/qr`} alt={`QR label for ${d.lot.lot_no}`} width={150} height={150} />
              <Mono className="mt-1 text-xs">{d.lot.lot_no}</Mono>
              <button className="mt-1 text-xs underline" onClick={() => window.print()}>Print label</button>
            </div>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Panel title="Made from" subtitle="Upstream lots, level by level">
              {d.upstream.length === 0 ? <Empty>{d.lot.source === "receipt" ? "Raw material: the supplier lot is the start of the chain" : "No inputs recorded"}</Empty> : (
                <ol className="space-y-3">
                  {levels(d.upstream).map((lv, i) => (
                    <li key={i}><div className="label-text">Level {i + 1}</div><div className="flex flex-wrap gap-1.5">{lv.map((n) => <NodeChip key={`${n.id}-${n.child}`} n={n} />)}</div></li>
                  ))}
                </ol>
              )}
            </Panel>
            <Panel title="Went into" subtitle="Downstream lots and customer shipments">
              {d.downstream.length === 0 && d.dispatches.length === 0 ? <Empty>Not used yet</Empty> : (
                <div className="space-y-3">
                  {levels(d.downstream).map((lv, i) => (
                    <div key={i}><div className="label-text">Level {i + 1}</div><div className="flex flex-wrap gap-1.5">{lv.map((n) => <NodeChip key={`${n.id}-${n.parent}`} n={n} />)}</div></div>
                  ))}
                  {d.dispatches.length > 0 && (
                    <div><div className="label-text">Shipped to customers</div>
                      <ul className="space-y-1 text-sm">{d.dispatches.map((x) => <li key={x.id}><Mono>{x.dispatch_no}</Mono> · {x.customer} · <Mono>{qty(x.qty)}</Mono> <Tag status={x.status} /> {x.shipped_at && <span className="text-xs text-steel">{dateTime(x.shipped_at)}</span>}</li>)}</ul>
                    </div>
                  )}
                </div>
              )}
            </Panel>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Panel title="Inspections">
              {d.inspections.length === 0 ? <Empty>None</Empty> : (
                <ul className="space-y-2 text-sm">
                  {d.inspections.map((i) => (
                    <li key={i.id} className="flex flex-wrap items-center gap-2"><Tag status={i.status} /> {i.plan}{i.sample_size != null && <span className="text-steel">· {i.defects}/{i.sample_size} defects</span>}{i.inspector && <span className="text-steel">· {i.inspector}, {dateTime(i.inspected_at)}</span>}{i.notes && <div className="w-full text-xs text-steel">{i.notes}</div>}</li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel title="Stock ledger" subtitle="Every movement of this lot (append-only)">
              <Table>
                <thead><tr><th>When</th><th>Movement</th><th>Bin</th><th className="text-right">Qty</th><th className="text-right">Reserved</th></tr></thead>
                <tbody>
                  {d.ledger.map((l, i) => (
                    <tr key={i}><td className="whitespace-nowrap text-xs">{dateTime(l.at)}</td><td className="text-xs">{l.reason}{l.ref_type ? ` · ${l.ref_type} ${l.ref_id ?? ""}` : ""}</td><td className="text-xs">{l.bin_code}</td>
                      <td className="text-right"><Mono className={l.qty_delta < 0 ? "text-alarm" : l.qty_delta > 0 ? "text-go" : "text-dust"}>{l.qty_delta ? (l.qty_delta > 0 ? "+" : "") + qty(l.qty_delta) : "·"}</Mono></td>
                      <td className="text-right"><Mono className="text-steel">{l.reserved_delta ? (l.reserved_delta > 0 ? "+" : "") + qty(l.reserved_delta) : "·"}</Mono></td></tr>
                  ))}
                </tbody>
              </Table>
            </Panel>
          </div>
        </>
      )}
    </Shell>
  );
}
