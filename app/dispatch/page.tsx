"use client";

import { useState } from "react";
import Shell, { useDemoUser } from "@/components/shell";
import { Button, Empty, ErrorNote, Field, Loading, Modal, Mono, Panel, Stat, Table, Tag } from "@/components/ui";
import { date, dateTime, money, qty } from "@/lib/client";
import { useAction, useApi } from "@/lib/hooks";

type D = { id: number; dispatch_no: string; customer: string; address: string; status: string; due_date: string; carrier: string | null; service: string | null; rate_cents: number | null; tracking_no: string | null; shipped_at: string | null; on_time: boolean | null; lines: { sku: string; lot_no: string; lot_status: string; qty: number }[] };
type Detail = D & { weight_kg: number; quotes: { service: string; rate_cents: number; eta_days: number }[] };
type Bal = { id: number; sku: string; item_name: string; kind: string; free: number; lot_no: string; lot_status: string; bin_code: string; warehouse_code: string };

function DispatchModal({ id, onClose, canAct }: { id: number | null; onClose: () => void; canAct: boolean }) {
  const d = useApi<Detail>(id ? `/dispatches/${id}` : null);
  const act = useAction();
  const [service, setService] = useState("road");
  const x = d.data;
  const blocked = x?.lines.some((l) => l.lot_status !== "released");
  return (
    <Modal open={!!id} onClose={() => { act.reset(); onClose(); }} title={x ? `${x.dispatch_no} · ${x.customer}` : "Dispatch"}>
      {d.isLoading && <Loading />}
      {x && (
        <div className="space-y-3 text-sm">
          <div className="flex flex-wrap items-center gap-3"><Tag status={x.status} /> <span>{x.address}</span> <span>due <Mono>{date(x.due_date)}</Mono></span> <span><Mono>{x.weight_kg} kg</Mono></span></div>
          <ul className="space-y-1">
            {x.lines.map((l, i) => <li key={i}><Mono>{l.sku}</Mono> · <Mono>{l.lot_no}</Mono> · <Mono>{qty(l.qty)}</Mono> <Tag status={l.lot_status} /></li>)}
          </ul>
          {blocked && x.status !== "shipped" && <div className="rounded border-2 border-ink"><div className="hazard h-1.5" /><div className="px-3 py-2">A lot on this dispatch is not released by quality. It cannot ship until quality releases it.</div></div>}
          {x.tracking_no && <p>Carrier {x.carrier} ({x.service}) · <Mono>{x.tracking_no}</Mono> · {money(x.rate_cents)}</p>}
          <ErrorNote error={act.error} />
          {canAct && x.status === "draft" && (
            <div className="space-y-2 border-t border-line pt-3">
              <div className="label-text">Sandbox shipping quotes</div>
              <div className="grid grid-cols-2 gap-2">
                {x.quotes.map((q) => (
                  <label key={q.service} className={`cursor-pointer rounded border px-3 py-2 ${service === q.service ? "border-ink bg-amber-50" : "border-line"}`}>
                    <input type="radio" className="sr-only" name="svc" checked={service === q.service} onChange={() => setService(q.service)} />
                    <div className="display font-semibold">{q.service}</div>
                    <div className="num">{money(q.rate_cents)} · {q.eta_days} d</div>
                  </label>
                ))}
              </div>
              <Button busy={act.isPending} onClick={() => act.mutate({ path: `/dispatches/${x.id}/label`, body: { service } })}>Book label</Button>
            </div>
          )}
          <div className="flex gap-2">
            {canAct && x.status === "labelled" && <Button tone="go" busy={act.isPending} onClick={() => act.mutate({ path: `/dispatches/${x.id}/ship` })}>Ship &amp; deduct stock</Button>}
            {canAct && ["draft", "labelled"].includes(x.status) && <Button tone="ghost" busy={act.isPending} onClick={() => act.mutate({ path: `/dispatches/${x.id}/cancel` })}>Cancel</Button>}
          </div>
        </div>
      )}
    </Modal>
  );
}

function CreateDispatch({ open, onClose }: { open: boolean; onClose: () => void }) {
  const stock = useApi<Bal[]>("/inventory?warehouse_id=2");
  const [f, setF] = useState({ customer: "", address: "", due_date: "" });
  const [picks, setPicks] = useState<Record<number, string>>({});
  const act = useAction(() => { onClose(); setPicks({}); setF({ customer: "", address: "", due_date: "" }); });
  const rows = (stock.data ?? []).filter((b) => b.kind === "finished");
  return (
    <Modal open={open} onClose={onClose} title="New dispatch" wide>
      <form className="space-y-3" onSubmit={(e) => {
        e.preventDefault();
        act.mutate({ path: "/dispatches", body: { ...f, lines: Object.entries(picks).filter(([, v]) => Number(v) > 0).map(([id, v]) => ({ balance_id: Number(id), qty: Number(v) })) } });
      }}>
        <ErrorNote error={act.error} />
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Customer"><input className="field" required value={f.customer} onChange={(e) => setF({ ...f, customer: e.target.value })} /></Field>
          <Field label="Ship to"><input className="field" required value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
          <Field label="Due"><input className="field" type="date" required value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} /></Field>
        </div>
        <div className="label-text">Pick from finished-goods lots</div>
        <Table>
          <thead><tr><th>Lot</th><th>Bin</th><th>Status</th><th className="text-right">Free</th><th className="w-24">Pick</th></tr></thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.id} className={b.lot_status === "on_hold" ? "hazard-soft" : ""}>
                <td><Mono>{b.sku}</Mono><div className="text-xs text-steel"><Mono>{b.lot_no}</Mono></div></td>
                <td>{b.bin_code}</td>
                <td><Tag status={b.lot_status} /></td>
                <td className="text-right"><Mono>{qty(b.free)}</Mono></td>
                <td><input className="field num" inputMode="decimal" aria-label={`Pick from ${b.lot_no}`} value={picks[b.id] ?? ""} onChange={(e) => setPicks({ ...picks, [b.id]: e.target.value })} /></td>
              </tr>
            ))}
          </tbody>
        </Table>
        <p className="text-xs text-steel">Only quality-released lots can ship; the server re-checks every lot again at shipping time.</p>
        <div className="flex justify-end"><Button type="submit" busy={act.isPending}>Create dispatch</Button></div>
      </form>
    </Modal>
  );
}

export default function Dispatch() {
  const user = useDemoUser();
  const list = useApi<D[]>("/dispatches");
  const [open, setOpen] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const d = list.data ?? [];
  const shipped = d.filter((x) => x.status === "shipped");
  const canAct = user?.role === "warehouse" && user.warehouse_code === "FG";

  return (
    <Shell title="Dispatch" kicker="Finished goods store" actions={canAct ? <Button onClick={() => setCreating(true)}>+ Dispatch</Button> : undefined}>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="To label" value={d.filter((x) => x.status === "draft").length} tone="warn" />
        <Stat label="Ready to ship" value={d.filter((x) => x.status === "labelled").length} />
        <Stat label="Shipped" value={shipped.length} tone="go" />
        <Stat label="On time" value={shipped.length ? `${Math.round((100 * shipped.filter((x) => x.on_time).length) / shipped.length)}%` : "—"} />
      </div>
      {!canAct && <p className="text-sm text-steel">Read-only here: dispatch is run by the finished goods store (Kavya Reddy).</p>}
      <Panel title="Dispatches">
        <ErrorNote error={list.error} />
        {list.isLoading ? <Loading /> : d.length === 0 ? <Empty>No dispatches</Empty> : (
          <Table>
            <thead><tr><th>No.</th><th>Customer</th><th>Lines</th><th>Status</th><th>Due</th><th>Shipped</th><th>Tracking</th></tr></thead>
            <tbody>
              {d.map((x) => (
                <tr key={x.id} className="cursor-pointer hover:bg-panel" onClick={() => setOpen(x.id)}>
                  <td><Mono className="font-medium">{x.dispatch_no}</Mono></td>
                  <td>{x.customer}<div className="text-xs text-steel">{x.address}</div></td>
                  <td className="text-xs">{x.lines?.map((l, i) => <div key={i}><Mono>{l.sku}</Mono> × {qty(l.qty)}</div>)}</td>
                  <td><Tag status={x.status} />{x.status === "shipped" && x.on_time === false && <Tag status="late" label="late" />}</td>
                  <td><Mono>{date(x.due_date)}</Mono></td>
                  <td className="text-xs">{dateTime(x.shipped_at)}</td>
                  <td><Mono>{x.tracking_no ?? "—"}</Mono></td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
      <DispatchModal id={open} onClose={() => setOpen(null)} canAct={canAct} />
      <CreateDispatch open={creating} onClose={() => setCreating(false)} />
    </Shell>
  );
}
