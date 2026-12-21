"use client";

import Link from "next/link";
import { useState } from "react";
import { date, newKey, qty } from "@/lib/client";
import { useAction, useApi } from "@/lib/hooks";
import { Button, Empty, ErrorNote, Field, Loading, Modal, Mono, Table, Tag } from "./ui";

type Req = { component_id: number; sku: string; base_unit: string; qty: number; available: number; short: number };
type Res = { id: number; sku: string; lot_no: string; lot_status: string; bin_code: string; qty: number; status: string; balance_id: number };
type Batch = { id: number; lot_no: string; lot_status: string; qty_good: number; qty_scrap: number; at: string; output_lot_id: number };
export type WO = {
  id: number; wo_no: string; sku: string; item_name: string; item_kind: string; qty: number; status: string; due_date: string; priority: number;
  bom_version: number; work_center_code: string; hours: number; qty_good: number; qty_scrap: number; version: number;
  requirements?: Req[]; reservations?: Res[]; batches?: Batch[];
};
type Bin = { id: number; code: string; kind: string };

export function WorkOrderModal({ id, onClose, role }: { id: number | null; onClose: () => void; role: string }) {
  const wo = useApi<WO>(id ? `/work-orders/${id}` : null);
  const master = useApi<{ bins: Bin[] }>("/master");
  const act = useAction();
  const [good, setGood] = useState("");
  const [scrap, setScrap] = useState("0");
  const [bin, setBin] = useState("");
  const w = wo.data;
  const bins = (master.data?.bins ?? []).filter((b) => (w?.item_kind === "finished" ? b.kind === "finished" : b.kind === "raw"));
  const run = (action: string, body: Record<string, unknown> = {}) => act.mutate({ path: `/work-orders/${id}/${action}`, body: { ...body } });
  const planner = role === "planner";
  const booked = w ? w.qty_good + w.qty_scrap : 0;

  return (
    <Modal open={!!id} onClose={() => { act.reset(); onClose(); }} title={w ? `${w.wo_no} · ${w.sku}` : "Work order"} wide>
      {wo.isLoading && <Loading rows={5} />}
      {w && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
            <Tag status={w.status} />
            <span>{w.item_name}</span>
            <span>Qty <Mono>{qty(w.qty)}</Mono></span>
            <span>Due <Mono>{date(w.due_date)}</Mono></span>
            <span>BOM v{w.bom_version} · {w.work_center_code} · <Mono>{w.hours} h</Mono></span>
          </div>
          <ErrorNote error={act.error} />

          <div>
            <h3 className="label-text">Material requirement (pinned BOM, scrap included)</h3>
            <Table>
              <thead><tr><th>Component</th><th className="text-right">Needed</th><th className="text-right">Free now</th><th>Status</th></tr></thead>
              <tbody>
                {w.requirements?.map((r) => {
                  const reserved = w.reservations?.filter((x) => x.sku === r.sku && x.status !== "released").reduce((s, x) => s + Number(x.qty), 0) ?? 0;
                  return (
                    <tr key={r.component_id}>
                      <td><Mono>{r.sku}</Mono></td>
                      <td className="text-right"><Mono>{qty(r.qty, r.base_unit)}</Mono></td>
                      <td className="text-right"><Mono>{qty(r.available, r.base_unit)}</Mono></td>
                      <td>{reserved > 0 ? <Tag status="released" label={`reserved ${qty(reserved)}`} /> : r.short > 0 ? <Tag status="late" label={`short ${qty(r.short)}`} /> : <Tag status="ok" label="covered" />}</td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </div>

          {!!w.reservations?.length && (
            <div>
              <h3 className="label-text">Reserved lots (first expiry first)</h3>
              <div className="flex flex-wrap gap-2">
                {w.reservations.map((r) => (
                  <span key={r.id} className="rounded border border-line bg-panel px-2 py-1 text-xs">
                    <Mono>{r.lot_no}</Mono> · {r.bin_code} · <Mono>{qty(r.qty)}</Mono> <Tag status={r.status === "active" ? r.lot_status : r.status} />
                  </span>
                ))}
              </div>
            </div>
          )}

          {!!w.batches?.length && (
            <div>
              <h3 className="label-text">Output batches</h3>
              {w.batches.map((b) => (
                <div key={b.id} className="flex items-center gap-3 text-sm">
                  <Link className="underline" href={`/lots/${b.output_lot_id}`}><Mono>{b.lot_no}</Mono></Link>
                  <span>good <Mono>{qty(b.qty_good)}</Mono> · scrap <Mono>{qty(b.qty_scrap)}</Mono></span>
                  <Tag status={b.lot_status} />
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap gap-2 border-t border-line pt-3">
            {w.status === "planned" && planner && <Button busy={act.isPending} onClick={() => run("release", { version: w.version })}>Release &amp; reserve</Button>}
            {["released", "in_progress"].includes(w.status) && w.reservations?.some((r) => r.status === "active") && (role === "planner" || role === "warehouse") && (
              <Button tone="dark" busy={act.isPending} onClick={() => run("issue")}>Issue material to line</Button>
            )}
            {w.status === "in_progress" && planner && booked > 0 && <Button tone="go" busy={act.isPending} onClick={() => run("complete", { version: w.version })}>Complete</Button>}
            {w.status === "completed" && planner && <Button tone="ghost" busy={act.isPending} onClick={() => run("close", { version: w.version })}>Close</Button>}
            {["planned", "released"].includes(w.status) && planner && <Button tone="ghost" busy={act.isPending} onClick={() => run("cancel", { version: w.version })}>Cancel order</Button>}
          </div>

          {w.status === "in_progress" && planner && booked < w.qty && (
            <form
              className="grid gap-3 rounded border border-line bg-panel p-3 sm:grid-cols-4"
              onSubmit={(e) => {
                e.preventDefault();
                run("output", { qty_good: Number(good), qty_scrap: Number(scrap || 0), bin_id: Number(bin || bins[0]?.id), idempotency_key: newKey(`out-${w.id}`) });
              }}
            >
              <Field label="Good qty"><input className="field num" inputMode="decimal" required value={good} onChange={(e) => setGood(e.target.value)} placeholder={String(w.qty - booked)} /></Field>
              <Field label="Scrap qty"><input className="field num" inputMode="decimal" value={scrap} onChange={(e) => setScrap(e.target.value)} /></Field>
              <Field label="Put away to">
                <select className="field" value={bin} onChange={(e) => setBin(e.target.value)}>
                  {bins.map((b) => <option key={b.id} value={b.id}>{b.code}</option>)}
                </select>
              </Field>
              <div className="flex items-end"><Button type="submit" busy={act.isPending} className="w-full">Book output</Button></div>
            </form>
          )}
        </div>
      )}
    </Modal>
  );
}

export function TicketCard({ w, onOpen }: { w: WO; onOpen: () => void }) {
  const late = w.due_date < new Date().toISOString().slice(0, 10) && !["completed", "closed", "cancelled"].includes(w.status);
  const pr = ["", "bg-alarm", "bg-safety", "bg-stone-400", "bg-stone-300", "bg-stone-200"][w.priority];
  return (
    <button onClick={onOpen} className="panel group relative w-full overflow-hidden text-left transition hover:-translate-y-0.5 hover:border-ink hover:shadow-md">
      <span className={`absolute inset-y-0 left-0 w-1.5 ${pr}`} aria-hidden />
      <div className="flex items-center justify-between border-b border-dashed border-line px-3 py-1.5 pl-4">
        <Mono className="font-medium">{w.wo_no}</Mono>
        <span className="text-[10px] font-semibold uppercase tracking-wider text-steel">P{w.priority} · {w.work_center_code}</span>
      </div>
      <div className="px-3 py-2 pl-4">
        <div className="display text-lg font-semibold leading-tight">{w.sku}</div>
        <div className="truncate text-xs text-steel">{w.item_name}</div>
        <div className="mt-2 flex items-center justify-between text-xs">
          <span><Mono>{qty(w.qty)}</Mono> ea{w.qty_good > 0 && <> · <Mono>{qty(w.qty_good)}</Mono> done</>}</span>
          <span className={late ? "font-semibold text-alarm" : "text-steel"}>due {date(w.due_date)}</span>
        </div>
      </div>
    </button>
  );
}

export function CreateWorkOrder({ open, onClose }: { open: boolean; onClose: () => void }) {
  const master = useApi<{ items: { id: number; sku: string; name: string; kind: string }[] }>("/master");
  const [f, setF] = useState({ item_id: "", qty: "", due_date: "", priority: "3" });
  const act = useAction(() => { onClose(); setF({ item_id: "", qty: "", due_date: "", priority: "3" }); });
  const makeable = (master.data?.items ?? []).filter((i) => i.kind !== "raw");
  return (
    <Modal open={open} onClose={onClose} title="New work order">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          act.mutate({ path: "/work-orders", body: { item_id: Number(f.item_id), qty: Number(f.qty), due_date: f.due_date, priority: Number(f.priority) } });
        }}
      >
        <ErrorNote error={act.error} />
        <Field label="Item to make">
          <select className="field" required value={f.item_id} onChange={(e) => setF({ ...f, item_id: e.target.value })}>
            <option value="">Choose…</option>
            {makeable.map((i) => <option key={i.id} value={i.id}>{i.sku} · {i.name}</option>)}
          </select>
        </Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Quantity"><input className="field num" required inputMode="decimal" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></Field>
          <Field label="Due"><input className="field" type="date" required value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} /></Field>
          <Field label="Priority">
            <select className="field" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>
              {[1, 2, 3, 4, 5].map((p) => <option key={p} value={p}>P{p}</option>)}
            </select>
          </Field>
        </div>
        <p className="text-xs text-steel">The order pins the item&apos;s active BOM version. Material is reserved when you release it.</p>
        <div className="flex justify-end"><Button type="submit" busy={act.isPending}>Create order</Button></div>
      </form>
    </Modal>
  );
}

export function EmptyColumn() {
  return <Empty>Nothing here</Empty>;
}
