"use client";

import { useState } from "react";
import { api, date, dateTime, money, qty } from "@/lib/client";
import { useAction, useApi } from "@/lib/hooks";
import { Button, ErrorNote, Field, Loading, Modal, Mono, Table, Tag } from "./ui";

export type PO = {
  id: number; po_no: string; supplier_id: number; supplier_name: string; supplier_code: string; status: string; total_cents: number;
  created_by: string; created_by_name: string; approved_by_name: string | null; expected_date: string | null; promised_date: string | null;
  sent_at: string | null; created_at: string; version: number; overdue: boolean; note: string | null; warehouse_code: string;
  lines?: { id: number; sku: string; item_name: string; qty: number; received_qty: number; base_unit: string; unit_price_cents: number; line_cents: number }[];
  receipts?: { gr_no: string; received_at: string; qty: number; lot_no: string; lot_status: string; sku: string; received_by: string }[];
  integration?: { status: string; attempts: number; last_error: string | null; response: { supplier_ref?: string } | null } | null;
};

export function PoTable({ rows, onOpen }: { rows: PO[]; onOpen: (id: number) => void }) {
  return (
    <Table>
      <thead>
        <tr><th>PO</th><th>Supplier</th><th>Status</th><th className="text-right">Value</th><th>Expected</th><th>Promised</th><th>Raised by</th></tr>
      </thead>
      <tbody>
        {rows.map((p) => (
          <tr key={p.id} className="cursor-pointer hover:bg-panel" onClick={() => onOpen(p.id)}>
            <td><button className="underline-offset-2 hover:underline"><Mono className="font-medium">{p.po_no}</Mono></button></td>
            <td>{p.supplier_name}</td>
            <td><Tag status={p.status} /> {p.overdue && <Tag status="late" label="overdue" />}</td>
            <td className="text-right"><Mono>{money(p.total_cents)}</Mono></td>
            <td><Mono>{date(p.expected_date)}</Mono></td>
            <td><Mono>{date(p.promised_date)}</Mono></td>
            <td className="text-steel">{p.created_by_name}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

export function PoModal({ id, onClose, role, userId }: { id: number | null; onClose: () => void; role: string; userId?: string }) {
  const po = useApi<PO>(id ? `/purchase-orders/${id}` : null);
  const act = useAction();
  const [promise, setPromise] = useState("");
  const p = po.data;
  const run = (action: string, body: Record<string, unknown> = {}) => act.mutate({ path: `/purchase-orders/${id}/${action}`, body: { version: p?.version, ...body } });
  const sendResult = (act.data as { send_result?: string; error?: string } | undefined);
  const canApprove = ["procurement", "finance", "exec"].includes(role) && p?.status === "pending_approval" && p.created_by !== userId;

  return (
    <Modal open={!!id} onClose={() => { act.reset(); onClose(); }} title={p ? `${p.po_no} · ${p.supplier_name}` : "Purchase order"} wide>
      {po.isLoading && <Loading rows={5} />}
      <ErrorNote error={po.error} />
      {p && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
            <Tag status={p.status} />
            {p.overdue && <Tag status="late" label="past promised date" />}
            <span>Total <Mono className="font-medium">{money(p.total_cents)}</Mono></span>
            <span>Expected <Mono>{date(p.expected_date)}</Mono></span>
            <span>Promised <Mono>{date(p.promised_date)}</Mono></span>
            <span className="text-steel">into {p.warehouse_code} · raised by {p.created_by_name}{p.approved_by_name ? ` · approved by ${p.approved_by_name}` : ""}</span>
          </div>
          {p.note && <p className="text-sm text-steel">{p.note}</p>}
          <ErrorNote error={act.error} />
          {sendResult?.send_result === "failed" && (
            <div className="rounded border-l-4 border-safety bg-amber-50 px-3 py-2 text-sm">Supplier API did not accept it: {sendResult.error}. It is queued for retry in the incident console.</div>
          )}

          <Table>
            <thead><tr><th>Item</th><th className="text-right">Ordered</th><th className="text-right">Received</th><th className="text-right">Price</th><th className="text-right">Line</th></tr></thead>
            <tbody>
              {p.lines?.map((l) => (
                <tr key={l.id}>
                  <td><Mono>{l.sku}</Mono> <span className="text-xs text-steel">{l.item_name}</span></td>
                  <td className="text-right"><Mono>{qty(l.qty, l.base_unit)}</Mono></td>
                  <td className="text-right"><Mono>{qty(l.received_qty)}</Mono></td>
                  <td className="text-right"><Mono>{money(l.unit_price_cents)}</Mono></td>
                  <td className="text-right"><Mono>{money(l.line_cents)}</Mono></td>
                </tr>
              ))}
            </tbody>
          </Table>

          {!!p.receipts?.length && (
            <div>
              <h3 className="label-text">Receipts</h3>
              <ul className="space-y-1 text-sm">
                {p.receipts.map((r, i) => (
                  <li key={i}><Mono>{r.gr_no}</Mono> · {dateTime(r.received_at)} · <Mono>{qty(r.qty)}</Mono> {r.sku} → <Mono>{r.lot_no}</Mono> <Tag status={r.lot_status} /></li>
                ))}
              </ul>
            </div>
          )}
          {p.integration && (
            <p className="text-xs text-steel">
              Supplier API: <Tag status={p.integration.status} /> {p.integration.attempts} attempt(s)
              {p.integration.response?.supplier_ref && <> · ref <Mono>{p.integration.response.supplier_ref}</Mono></>}
              {p.integration.last_error && <> · last error: {p.integration.last_error}</>}
            </p>
          )}

          <div className="flex flex-wrap items-end gap-2 border-t border-line pt-3">
            {p.status === "draft" && ["procurement", "planner"].includes(role) && <Button busy={act.isPending} onClick={() => run("submit")}>Submit for approval</Button>}
            {canApprove && <Button tone="go" busy={act.isPending} onClick={() => run("approve")}>Approve</Button>}
            {canApprove && <Button tone="ghost" busy={act.isPending} onClick={() => run("reject", { reason: "Not needed" })}>Reject</Button>}
            {p.status === "pending_approval" && p.created_by === userId && <span className="text-xs text-steel">You raised this PO, so someone else must approve it.</span>}
            {p.status === "approved" && role === "procurement" && <Button tone="dark" busy={act.isPending} onClick={() => run("send")}>Send to supplier</Button>}
            {role === "supplier" && ["sent", "acknowledged", "partially_received"].includes(p.status) && (
              <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); run("ack", { promised_date: promise }); }}>
                <Field label="Promise delivery by"><input className="field" type="date" required value={promise} onChange={(e) => setPromise(e.target.value)} /></Field>
                <Button type="submit" busy={act.isPending}>{p.status === "sent" ? "Acknowledge" : "Update promise"}</Button>
              </form>
            )}
            {role === "procurement" && ["draft", "pending_approval", "approved", "sent", "acknowledged"].includes(p.status) && (
              <Button tone="ghost" busy={act.isPending} onClick={() => run("cancel", { reason: "Cancelled by procurement" })}>Cancel PO</Button>
            )}
            {role !== "supplier" && (
              <Button tone="ghost" onClick={async () => {
                const t = await api<string>(`/purchase-orders/${p.id}/edi`, { raw: true });
                const a = document.createElement("a");
                a.href = URL.createObjectURL(new Blob([t], { type: "text/plain" }));
                a.download = `${p.po_no}.edi`;
                a.click();
              }}>EDI 850</Button>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

type Supplier = { id: number; code: string; name: string; active: boolean; catalog: { item_id: number; sku: string; price_cents: number; purchase_unit: string; lead_time_days: number }[] | null };

export function CreatePo({ open, onClose }: { open: boolean; onClose: () => void }) {
  const suppliers = useApi<Supplier[]>("/suppliers");
  const master = useApi<{ items: { id: number; base_unit: string }[] }>("/master");
  const [supplier, setSupplier] = useState("");
  const [lines, setLines] = useState([{ item_id: "", qty: "", unit: "" }]);
  const [expected, setExpected] = useState("");
  const [submit, setSubmit] = useState(true);
  const act = useAction(() => { onClose(); setLines([{ item_id: "", qty: "", unit: "" }]); setSupplier(""); });
  const s = suppliers.data?.find((x) => String(x.id) === supplier);
  const baseUnit = (id: string) => master.data?.items.find((i) => String(i.id) === id)?.base_unit;
  const total = lines.reduce((sum, l) => {
    const c = s?.catalog?.find((x) => String(x.item_id) === l.item_id);
    return c && l.unit === baseUnit(l.item_id) ? sum + Number(l.qty || 0) * c.price_cents : sum;
  }, 0);

  return (
    <Modal open={open} onClose={onClose} title="New purchase order" wide>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          act.mutate({ path: "/purchase-orders", body: { supplier_id: Number(supplier), expected_date: expected || undefined, submit, lines: lines.filter((l) => l.item_id).map((l) => ({ item_id: Number(l.item_id), qty: Number(l.qty), unit: l.unit || undefined })) } });
        }}
      >
        <ErrorNote error={act.error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Supplier">
            <select className="field" required value={supplier} onChange={(e) => { setSupplier(e.target.value); setLines([{ item_id: "", qty: "", unit: "" }]); }}>
              <option value="">Choose…</option>
              {suppliers.data?.filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </Field>
          <Field label="Needed by"><input className="field" type="date" value={expected} onChange={(e) => setExpected(e.target.value)} /></Field>
        </div>
        {lines.map((l, i) => {
          const c = s?.catalog?.find((x) => String(x.item_id) === l.item_id);
          const units = c ? [...new Set([baseUnit(l.item_id), c.purchase_unit].filter(Boolean))] : [];
          return (
            <div key={i} className="grid grid-cols-[1fr_90px_90px] gap-2">
              <Field label={i === 0 ? "Item" : ""}>
                <select className="field" value={l.item_id} disabled={!s} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, item_id: e.target.value, unit: baseUnit(e.target.value) ?? "" } : x)))}>
                  <option value="">{s ? "Choose item…" : "Pick a supplier first"}</option>
                  {s?.catalog?.map((c2) => <option key={c2.item_id} value={c2.item_id}>{c2.sku} · {money(c2.price_cents)} · {c2.lead_time_days} d</option>)}
                </select>
              </Field>
              <Field label={i === 0 ? "Qty" : ""}><input className="field num" inputMode="decimal" value={l.qty} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} /></Field>
              <Field label={i === 0 ? "Unit" : ""}>
                <select className="field" value={l.unit} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, unit: e.target.value } : x)))}>
                  {units.map((u) => <option key={u} value={u}>{u}</option>)}
                </select>
              </Field>
            </div>
          );
        })}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button type="button" className="text-sm underline" onClick={() => setLines([...lines, { item_id: "", qty: "", unit: "" }])}>+ add line</button>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={submit} onChange={(e) => setSubmit(e.target.checked)} /> Submit for approval now</label>
        </div>
        <div className="flex items-center justify-between border-t border-line pt-3">
          <span className="text-sm text-steel">Estimate {money(total)} (server prices the final total)</span>
          <Button type="submit" busy={act.isPending}>Create PO</Button>
        </div>
      </form>
    </Modal>
  );
}
