"use client";

import { useState } from "react";
import Shell, { useDemoUser } from "@/components/shell";
import { CreatePo, PoModal, PoTable, type PO } from "@/components/po";
import { Button, Empty, ErrorNote, Loading, Panel, Stat } from "@/components/ui";
import { money } from "@/lib/client";
import { useApi } from "@/lib/hooks";

const FILTERS = [
  { key: "", label: "All" },
  { key: "draft,pending_approval", label: "Awaiting approval" },
  { key: "approved", label: "To send" },
  { key: "sent,acknowledged,partially_received", label: "With supplier" },
  { key: "received", label: "Received" },
];

export default function Procurement() {
  const user = useDemoUser();
  const [filter, setFilter] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const all = useApi<PO[]>("/purchase-orders?limit=200");
  const rows = (all.data ?? []).filter((p) => !filter || filter.split(",").includes(p.status));
  const d = all.data ?? [];
  const openValue = d.filter((p) => ["approved", "sent", "acknowledged", "partially_received"].includes(p.status)).reduce((s, p) => s + p.total_cents, 0);

  return (
    <Shell title="Purchase orders" kicker="Procurement" actions={<Button onClick={() => setCreating(true)}>+ New PO</Button>}>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Awaiting approval" value={d.filter((p) => p.status === "pending_approval").length} tone="warn" />
        <Stat label="Approved, not sent" value={d.filter((p) => p.status === "approved").length} />
        <Stat label="Overdue at supplier" value={d.filter((p) => p.overdue).length} tone={d.some((p) => p.overdue) ? "alarm" : "plain"} />
        <Stat label="Open commitment" value={money(openValue)} />
      </div>
      <Panel
        title="Orders"
        actions={
          <div className="flex flex-wrap gap-1" role="tablist">
            {FILTERS.map((f) => (
              <button key={f.key} role="tab" aria-selected={filter === f.key} onClick={() => setFilter(f.key)}
                className={`rounded px-2.5 py-1 text-xs font-semibold uppercase tracking-wider ${filter === f.key ? "bg-ink text-safety" : "bg-panel text-steel hover:text-ink"}`}>
                {f.label}
              </button>
            ))}
          </div>
        }
      >
        <ErrorNote error={all.error} />
        {all.isLoading ? <Loading rows={6} /> : rows.length ? <PoTable rows={rows} onOpen={setOpen} /> : <Empty>No purchase orders in this view</Empty>}
      </Panel>
      <PoModal id={open} onClose={() => setOpen(null)} role={user?.role ?? ""} userId={user?.id} />
      <CreatePo open={creating} onClose={() => setCreating(false)} />
    </Shell>
  );
}
