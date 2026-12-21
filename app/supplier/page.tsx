"use client";

import { useState } from "react";
import Shell, { useDemoUser } from "@/components/shell";
import { PoModal, PoTable, type PO } from "@/components/po";
import { Empty, ErrorNote, Loading, Panel, Stat, Table, Tag, Mono } from "@/components/ui";
import { date } from "@/lib/client";
import { useApi } from "@/lib/hooks";

type Lot = { id: number; lot_no: string; sku: string; status: string; supplier_lot: string | null; created_at: string; on_hand: number; base_unit: string };

export default function SupplierPortal() {
  const user = useDemoUser();
  const pos = useApi<PO[]>("/purchase-orders?limit=100");
  const lots = useApi<Lot[]>("/lots?limit=50");
  const [open, setOpen] = useState<number | null>(null);
  const d = (pos.data ?? []).filter((p) => p.status !== "cancelled");
  const toAck = d.filter((p) => p.status === "sent");
  const delivered = lots.data ?? [];
  const rejected = delivered.filter((l) => l.status === "rejected").length;

  return (
    <Shell title={user?.supplier_name ?? "Supplier portal"} kicker="Supplier portal">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Waiting for your acknowledgement" value={toAck.length} tone={toAck.length ? "warn" : "plain"} />
        <Stat label="Open orders" value={d.filter((p) => ["acknowledged", "partially_received", "sent"].includes(p.status)).length} />
        <Stat label="Past your promised date" value={d.filter((p) => p.overdue).length} tone={d.some((p) => p.overdue) ? "alarm" : "plain"} />
        <Stat label="Lots rejected by QC" value={`${rejected} / ${delivered.length}`} tone={rejected ? "alarm" : "go"} />
      </div>
      <Panel title="Purchase orders from Pune Pump Works" subtitle="Open an order to acknowledge it and promise a delivery date">
        <ErrorNote error={pos.error} />
        {pos.isLoading ? <Loading /> : d.length ? <PoTable rows={d} onOpen={setOpen} /> : <Empty>No orders yet</Empty>}
      </Panel>
      <Panel title="Your delivered lots and quality results">
        {lots.isLoading ? <Loading /> : delivered.length === 0 ? <Empty>No deliveries yet</Empty> : (
          <Table>
            <thead><tr><th>Lot</th><th>Your lot ref</th><th>Item</th><th>Received</th><th>Quality</th></tr></thead>
            <tbody>
              {delivered.map((l) => (
                <tr key={l.id}><td><Mono>{l.lot_no}</Mono></td><td><Mono>{l.supplier_lot ?? "—"}</Mono></td><td><Mono>{l.sku}</Mono></td><td>{date(l.created_at)}</td><td><Tag status={l.status === "quarantine" ? "pending" : l.status === "released" ? "pass" : l.status} label={l.status === "quarantine" ? "inspection pending" : l.status === "released" ? "accepted" : undefined} /></td></tr>
              ))}
            </tbody>
          </Table>
        )}
        <p className="mt-2 text-xs text-steel">Quantities on hand and internal routing are not shown to suppliers.</p>
      </Panel>
      <PoModal id={open} onClose={() => setOpen(null)} role="supplier" userId={user?.id} />
    </Shell>
  );
}
