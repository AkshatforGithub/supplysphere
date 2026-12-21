"use client";

import { useState } from "react";
import Shell, { useDemoUser } from "@/components/shell";
import { Button, ErrorNote, Field, Loading, Modal, Mono, Panel, Table, Tag } from "@/components/ui";
import { api, dateTime, qty } from "@/lib/client";
import { useAction, useApi } from "@/lib/hooks";

type Line = { component_id: number; sku: string; name: string; qty: number; unit: string; scrap_pct: number; base_unit: string };
type Bom = { id: number; item_id: number; sku: string; item_name: string; version: number; status: string; output_qty: number; work_center_id: number; work_center_code: string; hours_per_unit: number; created_by_name: string; created_at: string; lines: Line[] };
type Master = { items: { id: number; sku: string; name: string; kind: string; base_unit: string }[]; work_centers: { id: number; code: string }[]; units: { code: string }[] };

function Editor({ from, onClose }: { from: Bom | null; onClose: () => void }) {
  const master = useApi<Master>("/master");
  const [lines, setLines] = useState(() => from?.lines.map((l) => ({ component_id: String(l.component_id), qty: String(l.qty), unit: l.unit, scrap_pct: String(l.scrap_pct) })) ?? []);
  const [hours, setHours] = useState(String(from?.hours_per_unit ?? ""));
  const [check, setCheck] = useState<{ valid: boolean; errors: string[] } | null>(null);
  const act = useAction(() => onClose());
  if (!from) return null;
  const body = () => ({
    item_id: from.item_id, output_qty: from.output_qty, work_center_id: from.work_center_id, hours_per_unit: Number(hours),
    lines: lines.filter((l) => l.component_id).map((l) => ({ component_id: Number(l.component_id), qty: Number(l.qty), unit: l.unit, scrap_pct: Number(l.scrap_pct || 0) })),
  });
  const set = (i: number, k: string, v: string) => { setCheck(null); setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l))); };
  return (
    <Modal open={!!from} onClose={onClose} title={`New version of ${from.sku}`} wide>
      <div className="space-y-3">
        <p className="text-sm text-steel">Starts from v{from.version}. Saving creates a draft; the active version keeps running until you activate the draft.</p>
        <ErrorNote error={act.error} />
        {check && (check.valid ? <div className="rounded border-l-4 border-go bg-emerald-50 px-3 py-2 text-sm">Valid: no cycles, units convert, quantities positive.</div> : (
          <div className="rounded border-l-4 border-alarm bg-red-50 px-3 py-2 text-sm"><ul className="list-disc pl-4">{check.errors.map((e) => <li key={e}>{e}</li>)}</ul></div>
        ))}
        {lines.map((l, i) => (
          <div key={i} className="grid grid-cols-[1fr_80px_80px_70px_28px] items-end gap-2">
            <Field label={i ? "" : "Component"}>
              <select className="field" value={l.component_id} onChange={(e) => set(i, "component_id", e.target.value)}>
                <option value="">—</option>
                {master.data?.items.map((it) => <option key={it.id} value={it.id}>{it.sku}</option>)}
              </select>
            </Field>
            <Field label={i ? "" : "Qty"}><input className="field num" value={l.qty} onChange={(e) => set(i, "qty", e.target.value)} /></Field>
            <Field label={i ? "" : "Unit"}>
              <select className="field" value={l.unit} onChange={(e) => set(i, "unit", e.target.value)}>{master.data?.units.map((u) => <option key={u.code}>{u.code}</option>)}</select>
            </Field>
            <Field label={i ? "" : "Scrap %"}><input className="field num" value={l.scrap_pct} onChange={(e) => set(i, "scrap_pct", e.target.value)} /></Field>
            <button className="pb-2 text-steel hover:text-alarm" aria-label="Remove line" onClick={() => setLines(lines.filter((_, j) => j !== i))}>×</button>
          </div>
        ))}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <button className="text-sm underline" onClick={() => setLines([...lines, { component_id: "", qty: "1", unit: "ea", scrap_pct: "0" }])}>+ add component</button>
          <Field label="Hours per unit"><input className="field num !w-28" value={hours} onChange={(e) => setHours(e.target.value)} /></Field>
        </div>
        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <Button tone="ghost" onClick={async () => setCheck(await api("/boms/validate", { body: body() }))}>Validate</Button>
          <Button busy={act.isPending} onClick={() => act.mutate({ path: "/boms", body: body() })}>Save draft</Button>
        </div>
      </div>
    </Modal>
  );
}

export default function Boms() {
  const user = useDemoUser();
  const boms = useApi<Bom[]>("/boms");
  const act = useAction();
  const [edit, setEdit] = useState<Bom | null>(null);
  const byItem = new Map<string, Bom[]>();
  for (const b of boms.data ?? []) if (!b.sku.startsWith("T")) byItem.set(b.sku, [...(byItem.get(b.sku) ?? []), b]);

  return (
    <Shell title="Bills of material" kicker="Engineering · versioned">
      <ErrorNote error={boms.error ?? act.error} />
      {boms.isLoading && <Loading rows={6} />}
      <div className="grid gap-5 xl:grid-cols-2">
        {[...byItem.entries()].map(([sku, versions]) => {
          const active = versions.find((v) => v.status === "active") ?? versions[0];
          return (
            <Panel key={sku} title={`${sku} · ${active.item_name}`} subtitle={`${active.work_center_code} · ${active.hours_per_unit} h per unit · ${versions.length} version${versions.length > 1 ? "s" : ""}`}
              actions={user?.role === "planner" && <Button tone="ghost" onClick={() => setEdit(active)}>New version</Button>}>
              <div className="space-y-4">
                {versions.map((v) => (
                  <div key={v.id} className={v.status === "retired" ? "opacity-60" : ""}>
                    <div className="mb-1 flex flex-wrap items-center gap-2 text-sm">
                      <span className="display font-semibold">v{v.version}</span><Tag status={v.status === "active" ? "released" : v.status} label={v.status} />
                      <span className="text-xs text-steel">{v.created_by_name} · {dateTime(v.created_at)}</span>
                      {v.status === "draft" && user?.role === "planner" && <Button className="!px-2 !py-1 !text-xs" busy={act.isPending} onClick={() => act.mutate({ path: `/boms/${v.id}/activate` })}>Activate</Button>}
                    </div>
                    {v.status !== "retired" && (
                      <Table>
                        <thead><tr><th>Component</th><th className="text-right">Per {v.output_qty > 1 ? `${v.output_qty} units` : "unit"}</th><th className="text-right">Scrap</th></tr></thead>
                        <tbody>{v.lines.map((l) => <tr key={l.component_id}><td><Mono>{l.sku}</Mono> <span className="text-xs text-steel">{l.name}</span></td><td className="text-right"><Mono>{qty(l.qty, l.unit)}</Mono>{l.unit !== l.base_unit && <span className="text-[10px] text-dust"> → {l.base_unit}</span>}</td><td className="text-right"><Mono>{l.scrap_pct}%</Mono></td></tr>)}</tbody>
                      </Table>
                    )}
                  </div>
                ))}
              </div>
            </Panel>
          );
        })}
      </div>
      <Editor key={edit?.id ?? 0} from={edit} onClose={() => setEdit(null)} />
    </Shell>
  );
}
