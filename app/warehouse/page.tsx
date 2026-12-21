"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import Shell, { useDemoUser } from "@/components/shell";
import { type PO } from "@/components/po";
import { Button, Empty, ErrorNote, Field, Loading, Modal, Mono, Panel, Stat, Table, Tag } from "@/components/ui";
import { date, dateTime, newKey, qty } from "@/lib/client";
import { useAction, useApi } from "@/lib/hooks";

type Receipt = { id: number; gr_no: string; received_at: string; po_no: string; supplier_name: string; received_by: string; lines: { sku: string; qty: number; lot_no: string; lot_status: string }[] };
type Bin = { id: number; code: string; warehouse_id: number };

function ReceiveModal({ poId, onClose, bins }: { poId: number | null; onClose: () => void; bins: Bin[] }) {
  const po = useApi<PO>(poId ? `/purchase-orders/${poId}` : null);
  // one key per opened form: a double click or a retried request cannot book the delivery twice
  const key = useMemo(() => (poId ? newKey(`gr-${poId}`) : ""), [poId]);
  const [lines, setLines] = useState<Record<number, { qty: string; bin: string; lot: string; expiry: string }>>({});
  const act = useAction<unknown, { duplicate: boolean; gr_no: string }>();
  const p = po.data;
  const done = act.data;
  const set = (id: number, k: string, v: string) => {
    const blank = { qty: "", bin: String(bins[0]?.id ?? ""), lot: "", expiry: "" };
    setLines({ ...lines, [id]: { ...(lines[id] ?? blank), [k]: v } });
  };

  return (
    <Modal open={!!poId} onClose={() => { act.reset(); setLines({}); onClose(); }} title={p ? `Receive ${p.po_no} · ${p.supplier_name}` : "Receive"} wide>
      {po.isLoading && <Loading />}
      {done ? (
        <div className="space-y-3 text-sm">
          <div className="rounded border-l-4 border-go bg-emerald-50 px-3 py-2">
            {done.duplicate ? "This delivery was already booked; nothing changed." : <>Booked as <Mono>{done.gr_no}</Mono>. Lots are in quarantine until quality inspects them.</>}
          </div>
          <Button onClick={() => { act.reset(); setLines({}); onClose(); }}>Done</Button>
        </div>
      ) : p && (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const body = {
              po_id: p.id,
              idempotency_key: key,
              lines: Object.entries(lines)
                .filter(([, v]) => Number(v.qty) > 0)
                .map(([id, v]) => ({ po_line_id: Number(id), qty: Number(v.qty), bin_id: Number(v.bin || bins[0]?.id), supplier_lot: v.lot || undefined, expiry: v.expiry || undefined })),
            };
            act.mutate({ path: "/receipts", body });
          }}
        >
          <ErrorNote error={act.error} />
          {p.lines?.map((l) => {
            const open = Number(l.qty) - Number(l.received_qty);
            const v = lines[l.id];
            return (
              <div key={l.id} className="rounded border border-line bg-panel p-3">
                <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2 text-sm">
                  <span><Mono className="font-medium">{l.sku}</Mono> <span className="text-steel">{l.item_name}</span></span>
                  <span className="text-xs text-steel">ordered <Mono>{qty(l.qty, l.base_unit)}</Mono> · outstanding <Mono className="font-semibold text-ink">{qty(open, l.base_unit)}</Mono></span>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <Field label={`Qty (${l.base_unit})`}><input className="field num" inputMode="decimal" disabled={open <= 0} value={v?.qty ?? ""} onChange={(e) => set(l.id, "qty", e.target.value)} placeholder={String(open)} /></Field>
                  <Field label="Bin">
                    <select className="field" value={v?.bin ?? ""} onChange={(e) => set(l.id, "bin", e.target.value)}>
                      {bins.map((b) => <option key={b.id} value={b.id}>{b.code}</option>)}
                    </select>
                  </Field>
                  <Field label="Supplier lot"><input className="field" value={v?.lot ?? ""} onChange={(e) => set(l.id, "lot", e.target.value)} /></Field>
                  <Field label="Expiry"><input className="field" type="date" value={v?.expiry ?? ""} onChange={(e) => set(l.id, "expiry", e.target.value)} /></Field>
                </div>
              </div>
            );
          })}
          <div className="flex items-center justify-between">
            <span className="num text-[11px] text-dust">key {key}</span>
            <Button type="submit" busy={act.isPending}>Book receipt</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

export default function Warehouse() {
  const user = useDemoUser();
  const pos = useApi<PO[]>("/purchase-orders?status=sent,acknowledged,partially_received&limit=100");
  const receipts = useApi<Receipt[]>("/receipts?limit=12");
  const master = useApi<{ bins: (Bin & { warehouse_code: string })[]; warehouses: { id: number; code: string }[] }>("/master");
  const [open, setOpen] = useState<number | null>(null);
  const myWh = master.data?.warehouses.find((w) => w.code === user?.warehouse_code);
  const bins = (master.data?.bins ?? []).filter((b) => !myWh || b.warehouse_id === myWh.id);
  const due = (pos.data ?? []).filter((p) => !myWh || p.warehouse_code === myWh.code);
  const today = new Date().toISOString().slice(0, 10);

  return (
    <Shell title="Receiving dock" kicker={`Warehouse · ${user?.warehouse_code ?? ""} store`}>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Deliveries expected" value={due.length} />
        <Stat label="Due today or late" value={due.filter((p) => (p.promised_date ?? p.expected_date ?? "9999") <= today).length} tone="warn" />
        <Stat label="Receipts (latest 12)" value={receipts.data?.length ?? "…"} />
        <Stat label="Lots in quarantine" value={(receipts.data ?? []).flatMap((r) => r.lines ?? []).filter((l) => l.lot_status === "quarantine").length} hint="waiting for quality" />
      </div>
      {myWh?.code === "FG" && (
        <div className="panel px-4 py-3 text-sm">Finished goods store: inbound comes from production. Go to <Link className="underline" href="/dispatch">Dispatch</Link> to pick and ship.</div>
      )}
      <div className="grid gap-5 xl:grid-cols-[3fr_2fr] [&>*]:min-w-0">
        <Panel title="Expected deliveries" subtitle="Open a PO to receive against it">
          <ErrorNote error={pos.error} />
          {pos.isLoading ? <Loading /> : due.length === 0 ? <Empty>No open deliveries for this store</Empty> : (
            <div className="space-y-2">
              {due.map((p) => {
                const when = p.promised_date ?? p.expected_date;
                const late = when && when < today;
                return (
                  <div key={p.id} className="flex flex-wrap items-center gap-3 rounded border border-line bg-panel px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2"><Mono className="font-medium">{p.po_no}</Mono><Tag status={p.status} />{late && <Tag status="late" label="late" />}</div>
                      <div className="text-sm text-steel">{p.supplier_name}</div>
                    </div>
                    <div className="text-right text-xs text-steel">{p.promised_date ? "promised" : "expected"}<div className={`num text-sm ${late ? "text-alarm" : "text-ink"}`}>{date(when)}</div></div>
                    <Button disabled={user?.role !== "warehouse" || (myWh && p.warehouse_code !== myWh.code)} onClick={() => setOpen(p.id)}>Receive</Button>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>
        <Panel title="Recent receipts">
          {receipts.isLoading ? <Loading /> : !receipts.data?.length ? <Empty>No receipts yet</Empty> : (
            <Table>
              <thead><tr><th>GR</th><th>When</th><th>Lots</th></tr></thead>
              <tbody>
                {receipts.data.map((r) => (
                  <tr key={r.id}>
                    <td><Mono>{r.gr_no}</Mono><div className="text-xs text-steel">{r.po_no}</div></td>
                    <td className="whitespace-nowrap text-xs">{dateTime(r.received_at)}<div className="text-steel">{r.received_by}</div></td>
                    <td className="space-y-1">{r.lines?.map((l) => <div key={l.lot_no} className="text-xs"><Mono>{l.lot_no}</Mono> {qty(l.qty)} <Tag status={l.lot_status} /></div>)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Panel>
      </div>
      <ReceiveModal poId={open} onClose={() => setOpen(null)} bins={bins} />
    </Shell>
  );
}
