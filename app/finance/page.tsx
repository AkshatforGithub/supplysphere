"use client";

import { useState } from "react";
import Shell, { useDemoUser } from "@/components/shell";
import { PoModal, PoTable, type PO } from "@/components/po";
import { Button, Empty, ErrorNote, Loading, Mono, Panel, Stat, Table, Tag } from "@/components/ui";
import { dateTime, money, qty } from "@/lib/client";
import { useAction, useApi } from "@/lib/hooks";

type Adj = { id: number; sku: string; lot_no: string; bin_code: string; qty_delta: number; base_unit: string; value_cents: number; reason: string; status: string; requested_by_name: string; decided_by_name: string | null; created_at: string };
type Sup = { code: string; name: string; spend_cents: number; on_time_pct: number | null; reject_pct: number | null };

export default function Finance() {
  const user = useDemoUser();
  const pos = useApi<PO[]>("/purchase-orders?status=pending_approval");
  const adj = useApi<Adj[]>("/adjustments");
  const spend = useApi<Sup[]>("/analytics/suppliers");
  const act = useAction();
  const [open, setOpen] = useState<number | null>(null);
  const limit = 5000000;
  const pending = adj.data?.filter((a) => a.status === "pending") ?? [];
  const totalSpend = (spend.data ?? []).reduce((s, x) => s + Number(x.spend_cents), 0);

  return (
    <Shell title="Approvals" kicker="Finance">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="POs to approve" value={pos.data?.length ?? "…"} tone={pos.data?.length ? "warn" : "plain"} />
        <Stat label="Value waiting" value={money((pos.data ?? []).reduce((s, p) => s + p.total_cents, 0))} />
        <Stat label="Stock write-offs to approve" value={pending.length} tone={pending.length ? "warn" : "plain"} />
        <Stat label="Supplier spend (120 d)" value={money(totalSpend)} hint={`Your approval limit ${money(limit)}`} />
      </div>
      <Panel title="Purchase orders awaiting approval" subtitle="You cannot approve an order you raised, or one above your limit">
        <ErrorNote error={pos.error} />
        {pos.isLoading ? <Loading /> : pos.data?.length ? <PoTable rows={pos.data} onOpen={setOpen} /> : <Empty>Nothing waiting. Good.</Empty>}
      </Panel>
      <Panel title="Stock adjustments" subtitle="Adjustments worth more than $200.00 wait here; smaller ones apply at once and are audited">
        <ErrorNote error={act.error} />
        {adj.isLoading ? <Loading /> : !adj.data?.length ? <Empty>No adjustments</Empty> : (
          <Table>
            <thead><tr><th>When</th><th>Item / lot</th><th className="text-right">Change</th><th className="text-right">Value</th><th>Reason</th><th>Status</th><th /></tr></thead>
            <tbody>
              {adj.data.slice(0, 20).map((a) => (
                <tr key={a.id}>
                  <td className="whitespace-nowrap text-xs">{dateTime(a.created_at)}<div className="text-steel">{a.requested_by_name}</div></td>
                  <td><Mono>{a.sku}</Mono><div className="text-xs text-steel"><Mono>{a.lot_no}</Mono> · {a.bin_code}</div></td>
                  <td className="text-right"><Mono className={a.qty_delta < 0 ? "text-alarm" : "text-go"}>{a.qty_delta > 0 ? "+" : ""}{qty(a.qty_delta, a.base_unit)}</Mono></td>
                  <td className="text-right"><Mono>{money(a.value_cents)}</Mono></td>
                  <td className="max-w-xs text-xs">{a.reason}</td>
                  <td><Tag status={a.status} />{a.decided_by_name && <div className="text-[11px] text-steel">{a.decided_by_name}</div>}</td>
                  <td className="whitespace-nowrap">
                    {a.status === "pending" && (
                      <span className="flex gap-1">
                        <Button tone="go" className="!px-2 !py-1 !text-xs" busy={act.isPending} onClick={() => act.mutate({ path: `/adjustments/${a.id}/approve` })}>Approve</Button>
                        <Button tone="ghost" className="!px-2 !py-1 !text-xs" busy={act.isPending} onClick={() => act.mutate({ path: `/adjustments/${a.id}/reject` })}>Reject</Button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
      <PoModal id={open} onClose={() => setOpen(null)} role={user?.role ?? ""} userId={user?.id} />
    </Shell>
  );
}
