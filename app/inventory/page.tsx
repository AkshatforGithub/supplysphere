"use client";

import Link from "next/link";
import { useState } from "react";
import Shell, { useDemoUser } from "@/components/shell";
import { Button, Empty, ErrorNote, Field, Gauge, Loading, Modal, Mono, Panel, Table, Tag } from "@/components/ui";
import { date, money, qty } from "@/lib/client";
import { useAction, useApi } from "@/lib/hooks";

type Item = { id: number; sku: string; name: string; kind: string; base_unit: string; reorder_point: number; on_hand: number; reserved: number; available: number; quarantine: number; on_hold: number; rejected: number; on_order: number; value_cents: number };
type Bal = { id: number; sku: string; item_name: string; base_unit: string; on_hand: number; reserved: number; free: number; lot_id: number; lot_no: string; lot_status: string; expiry: string | null; bin_id: number; bin_code: string; warehouse_id: number; warehouse_code: string };
type Bin = { id: number; code: string; warehouse_id: number };

function MoveModal({ bal, mode, onClose, bins }: { bal: Bal | null; mode: "transfer" | "count"; onClose: () => void; bins: Bin[] }) {
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const act = useAction<unknown, { status?: string; value_cents?: number }>(() => { if (mode === "transfer") onClose(); });
  const close = () => { act.reset(); setAmount(""); setReason(""); setTo(""); onClose(); };
  if (!bal) return null;
  const targets = bins.filter((b) => b.warehouse_id === bal.warehouse_id && b.id !== bal.bin_id);
  return (
    <Modal open={!!bal} onClose={close} title={mode === "transfer" ? `Move ${bal.lot_no}` : `Count ${bal.lot_no}`}>
      {act.data && mode === "count" ? (
        <div className="space-y-3 text-sm">
          <div className={`rounded border-l-4 px-3 py-2 ${act.data.status === "applied" ? "border-go bg-emerald-50" : "border-safety bg-amber-50"}`}>
            {act.data.status === "applied" ? "Adjustment applied and written to the ledger." : `Worth ${money(act.data.value_cents)}: sent to finance for approval before stock changes.`}
          </div>
          <Button onClick={close}>Done</Button>
        </div>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (mode === "transfer") act.mutate({ path: "/inventory/transfer", body: { balance_id: bal.id, to_bin_id: Number(to || targets[0]?.id), qty: Number(amount) } });
            else act.mutate({ path: "/adjustments", body: { balance_id: bal.id, counted_qty: Number(amount), reason } });
          }}
        >
          <p className="text-sm text-steel">
            <Mono>{bal.sku}</Mono> in {bal.bin_code}: <Mono>{qty(bal.on_hand, bal.base_unit)}</Mono> on hand, <Mono>{qty(bal.reserved)}</Mono> reserved for work orders.
          </p>
          <ErrorNote error={act.error} />
          {mode === "transfer" ? (
            <div className="grid grid-cols-2 gap-3">
              <Field label="To bin">
                <select className="field" value={to} onChange={(e) => setTo(e.target.value)}>{targets.map((b) => <option key={b.id} value={b.id}>{b.code}</option>)}</select>
              </Field>
              <Field label={`Qty (max ${qty(bal.free)})`}><input className="field num" required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
            </div>
          ) : (
            <>
              <Field label={`Counted quantity (${bal.base_unit})`} hint="The difference is booked as an adjustment"><input className="field num" required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
              <Field label="Reason"><input className="field" required minLength={5} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Cycle count, damage, found stock…" /></Field>
            </>
          )}
          <div className="flex justify-end"><Button type="submit" busy={act.isPending}>{mode === "transfer" ? "Move stock" : "Post count"}</Button></div>
        </form>
      )}
    </Modal>
  );
}

export default function Inventory() {
  const user = useDemoUser();
  const items = useApi<Item[]>("/inventory/items");
  const master = useApi<{ bins: Bin[]; warehouses: { id: number; code: string; name: string }[] }>("/master");
  const [wh, setWh] = useState<string>("");
  const balances = useApi<Bal[]>(`/inventory${wh ? `?warehouse_id=${wh}` : ""}`);
  const [sel, setSel] = useState<{ bal: Bal; mode: "transfer" | "count" } | null>(null);
  const canMove = (b: Bal) => user?.role === "warehouse" && master.data?.warehouses.find((w) => w.id === b.warehouse_id)?.code === user.warehouse_code;
  const byBin = new Map<string, Bal[]>();
  for (const b of balances.data ?? []) byBin.set(b.bin_code, [...(byBin.get(b.bin_code) ?? []), b]);
  const maxOf = (sku: string) => Math.max(...(balances.data ?? []).filter((b) => b.sku === sku).map((b) => b.on_hand), 1);

  return (
    <Shell title="Stock & bins" kicker="Inventory ledger">
      <Panel title="Items" subtitle="Usable = quality-released minus reserved. Quarantine and holds are not usable.">
        <ErrorNote error={items.error} />
        {items.isLoading ? <Loading rows={6} /> : (
          <Table>
            <thead><tr><th>Item</th><th className="text-right">Usable</th><th className="text-right">Reserved</th><th className="text-right">Quarantine</th><th className="text-right">Hold / rejected</th><th className="text-right">On order</th><th className="text-right">Reorder at</th><th className="text-right">Value</th></tr></thead>
            <tbody>
              {items.data?.map((i) => {
                const low = i.kind === "raw" && i.available <= i.reorder_point;
                return (
                  <tr key={i.id}>
                    <td><Mono className="font-medium">{i.sku}</Mono><div className="text-xs text-steel">{i.name}</div></td>
                    <td className="text-right"><Mono className={low ? "font-semibold text-alarm" : ""}>{qty(i.available, i.base_unit)}</Mono>{low && <div><Tag status="late" label="below reorder" /></div>}</td>
                    <td className="text-right"><Mono>{qty(i.reserved)}</Mono></td>
                    <td className="text-right"><Mono>{i.quarantine ? qty(i.quarantine) : "—"}</Mono></td>
                    <td className="text-right"><Mono>{i.on_hold || i.rejected ? `${qty(i.on_hold)} / ${qty(i.rejected)}` : "—"}</Mono></td>
                    <td className="text-right"><Mono>{i.on_order ? qty(i.on_order) : "—"}</Mono></td>
                    <td className="text-right"><Mono>{i.kind === "raw" ? qty(i.reorder_point) : "—"}</Mono></td>
                    <td className="text-right"><Mono>{money(i.value_cents)}</Mono></td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Panel>

      <Panel
        title="Bins"
        subtitle="Bar = on hand; hatched part is reserved for released work orders"
        actions={
          <select className="field !w-auto" value={wh} onChange={(e) => setWh(e.target.value)} aria-label="Warehouse">
            <option value="">All warehouses</option>
            {master.data?.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        }
      >
        {balances.isLoading ? <Loading rows={6} /> : byBin.size === 0 ? <Empty>No stock</Empty> : (
          <div className="grid gap-4 lg:grid-cols-2">
            {[...byBin.entries()].map(([bin, rows]) => (
              <div key={bin} className="rounded border border-line bg-panel">
                <div className="flex items-center justify-between border-b border-line px-3 py-1.5">
                  <span className="display text-base font-semibold">{bin}</span>
                  <span className="text-[11px] uppercase tracking-wider text-steel">{rows[0].warehouse_code} · {rows.length} lot{rows.length > 1 ? "s" : ""}</span>
                </div>
                <ul className="divide-y divide-line/70">
                  {rows.map((b) => (
                    <li key={b.id} className={`grid grid-cols-[1fr_auto] items-center gap-3 px-3 py-2 ${b.lot_status === "on_hold" ? "hazard-soft" : ""}`}>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                          <Mono className="font-medium">{b.sku}</Mono>
                          <Link href={`/lots/${b.lot_id}`} className="underline-offset-2 hover:underline"><Mono className="text-steel">{b.lot_no}</Mono></Link>
                          {b.lot_status !== "released" && <Tag status={b.lot_status} />}
                          {b.expiry && <span className="text-[11px] text-steel">exp {date(b.expiry)}</span>}
                        </div>
                        <Gauge onHand={b.on_hand} reserved={b.reserved} max={maxOf(b.sku)} unit={b.base_unit} />
                      </div>
                      {canMove(b) && (
                        <div className="flex flex-col gap-1">
                          <button className="text-xs underline" onClick={() => setSel({ bal: b, mode: "transfer" })}>Move</button>
                          <button className="text-xs underline" onClick={() => setSel({ bal: b, mode: "count" })}>Count</button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </Panel>
      <MoveModal key={sel ? `${sel.bal.id}-${sel.mode}` : "none"} bal={sel?.bal ?? null} mode={sel?.mode ?? "transfer"} onClose={() => setSel(null)} bins={master.data?.bins ?? []} />
    </Shell>
  );
}
