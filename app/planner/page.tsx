"use client";

import { useState } from "react";
import Shell, { useDemoUser } from "@/components/shell";
import { Button, ErrorNote, Loading, Panel, Stat } from "@/components/ui";
import { CreateWorkOrder, EmptyColumn, TicketCard, WorkOrderModal, type WO } from "@/components/work-order";
import { useApi } from "@/lib/hooks";

const COLS = [
  { key: "planned", label: "Planned", match: ["planned"] },
  { key: "released", label: "Released · material reserved", match: ["released"] },
  { key: "in_progress", label: "On the line", match: ["in_progress"] },
  { key: "done", label: "Done", match: ["completed", "closed"] },
];

export default function Planner() {
  const user = useDemoUser();
  const wos = useApi<WO[]>("/work-orders");
  const shortages = useApi<{ sku: string; planned_qty: number; urgency: string }[]>("/planning/shortages");
  const [open, setOpen] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const list = wos.data ?? [];
  const today = new Date().toISOString().slice(0, 10);

  return (
    <Shell title="Production board" kicker="Plant PNQ · work orders" actions={<Button onClick={() => setCreating(true)}>+ Work order</Button>}>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Planned" value={list.filter((w) => w.status === "planned").length} />
        <Stat label="Material reserved" value={list.filter((w) => w.status === "released").length} tone="go" />
        <Stat label="On the line" value={list.filter((w) => w.status === "in_progress").length} />
        <Stat
          label="Buy / make signals"
          value={shortages.data?.length ?? "…"}
          hint={shortages.data ? `${shortages.data.filter((s) => s.urgency !== "planned").length} due this week or late` : undefined}
          tone={shortages.data?.some((s) => s.urgency === "late") ? "alarm" : "warn"}
        />
      </div>
      <ErrorNote error={wos.error} />
      {wos.isLoading ? (
        <Loading rows={6} />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {COLS.map((c) => {
            const items = list
              .filter((w) => c.match.includes(w.status))
              .sort((a, b) => (c.key === "done" ? b.due_date.localeCompare(a.due_date) : 0))
              .slice(0, c.key === "done" ? 6 : 50);
            return (
              <Panel key={c.key} title={c.label} subtitle={`${items.length} order${items.length === 1 ? "" : "s"}`} className="bg-panel">
                <div className="space-y-2.5">
                  {items.length === 0 ? <EmptyColumn /> : items.map((w) => <TicketCard key={w.id} w={w} onOpen={() => setOpen(w.id)} />)}
                </div>
              </Panel>
            );
          })}
        </div>
      )}
      <p className="text-xs text-steel">
        Stripe colour = priority (red P1, yellow P2). Late orders show their due date in red ({list.filter((w) => w.due_date < today && ["planned", "released", "in_progress"].includes(w.status)).length} now).
      </p>
      <WorkOrderModal id={open} onClose={() => setOpen(null)} role={user?.role ?? ""} />
      <CreateWorkOrder open={creating} onClose={() => setCreating(false)} />
    </Shell>
  );
}
