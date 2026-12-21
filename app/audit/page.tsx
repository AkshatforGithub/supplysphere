"use client";

import { useState } from "react";
import Shell from "@/components/shell";
import { ErrorNote, Loading, Mono, Panel, Table } from "@/components/ui";
import { dateTime } from "@/lib/client";
import { useApi } from "@/lib/hooks";

type A = { id: number; at: string; user_name: string | null; role: string | null; action: string; entity: string; entity_id: string; detail: Record<string, unknown> | null };
const ENTITIES = ["", "purchase_order", "goods_receipt", "lot", "work_order", "bom", "stock_adjustment", "stock_balance", "dispatch", "supplier"];

export default function Audit() {
  const [entity, setEntity] = useState("");
  const [offset, setOffset] = useState(0);
  const rows = useApi<A[]>(`/audit?limit=50&offset=${offset}${entity ? `&entity=${entity}` : ""}`);
  return (
    <Shell title="Audit trail" kicker="Append-only">
      <Panel title="Events" actions={
        <select className="field !w-auto" value={entity} onChange={(e) => { setEntity(e.target.value); setOffset(0); }} aria-label="Entity">
          {ENTITIES.map((e) => <option key={e} value={e}>{e ? e.replace(/_/g, " ") : "All records"}</option>)}
        </select>
      }>
        <ErrorNote error={rows.error} />
        {rows.isLoading ? <Loading rows={8} /> : (
          <Table>
            <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Record</th><th>Detail</th></tr></thead>
            <tbody>
              {rows.data?.map((a) => (
                <tr key={a.id}>
                  <td className="whitespace-nowrap text-xs">{dateTime(a.at)}</td>
                  <td className="text-xs">{a.user_name ?? "system"}<div className="text-steel">{a.role}</div></td>
                  <td><span className="display font-semibold">{a.action.replace(/_/g, " ")}</span></td>
                  <td className="text-xs">{a.entity.replace(/_/g, " ")} <Mono>#{a.entity_id}</Mono></td>
                  <td className="max-w-md truncate"><Mono className="text-[11px] text-steel">{a.detail ? JSON.stringify(a.detail) : ""}</Mono></td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        <div className="mt-3 flex justify-between text-sm">
          <button className="underline disabled:opacity-40" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 50))}>← Newer</button>
          <button className="underline disabled:opacity-40" disabled={(rows.data?.length ?? 0) < 50} onClick={() => setOffset(offset + 50)}>Older →</button>
        </div>
      </Panel>
    </Shell>
  );
}
