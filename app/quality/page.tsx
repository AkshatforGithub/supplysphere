"use client";

import Link from "next/link";
import { useState } from "react";
import Shell from "@/components/shell";
import { Button, Empty, ErrorNote, Field, HazardBand, Loading, Modal, Mono, Panel, Stat, Tag } from "@/components/ui";
import { api, ApiFailure, dateTime, qty } from "@/lib/client";
import { useAction, useApi } from "@/lib/hooks";

type Insp = { id: number; lot_id: number; lot_no: string; lot_status: string; source: string; sku: string; item_name: string; base_unit: string; supplier_name: string | null; plan: string; status: string; qty: number; created_at: string; notes: string | null; inspector_name: string | null; inspected_at: string | null; defects: number | null; sample_size: number | null };

function InspectModal({ insp, onClose }: { insp: Insp | null; onClose: () => void }) {
  const [f, setF] = useState({ result: "pass", sample_size: "", defects: "0", notes: "", m1k: "", m1v: "" });
  const act = useAction(() => { onClose(); setF({ result: "pass", sample_size: "", defects: "0", notes: "", m1k: "", m1v: "" }); });
  if (!insp) return null;
  return (
    <Modal open={!!insp} onClose={() => { act.reset(); onClose(); }} title={`Inspect ${insp.lot_no}`}>
      <form className="space-y-3" onSubmit={(e) => {
        e.preventDefault();
        act.mutate({ path: `/inspections/${insp.id}`, body: { result: f.result, sample_size: Number(f.sample_size), defects: Number(f.defects), notes: f.notes || undefined, measurements: f.m1k ? { [f.m1k]: isNaN(Number(f.m1v)) ? f.m1v : Number(f.m1v) } : undefined } });
      }}>
        <p className="text-sm text-steel"><Mono>{insp.sku}</Mono> · {insp.item_name} · <Mono>{qty(insp.qty, insp.base_unit)}</Mono>{insp.supplier_name ? ` · from ${insp.supplier_name}` : " · own production"}</p>
        <p className="text-sm">{insp.plan}</p>
        <ErrorNote error={act.error} />
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Result">
          {[["pass", "Pass", "release to stock"], ["hold", "Hold", "investigate"], ["fail", "Fail", "reject lot"]].map(([v, l, h]) => (
            <label key={v} className={`cursor-pointer rounded border-2 px-3 py-2 text-center ${f.result === v ? (v === "pass" ? "border-go bg-emerald-50" : v === "fail" ? "border-alarm bg-red-50" : "border-ink hazard-soft") : "border-line"}`}>
              <input type="radio" name="result" className="sr-only" checked={f.result === v} onChange={() => setF({ ...f, result: v })} />
              <div className="display text-lg font-semibold">{l}</div><div className="text-[11px] text-steel">{h}</div>
            </label>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Sample size"><input className="field num" required inputMode="numeric" value={f.sample_size} onChange={(e) => setF({ ...f, sample_size: e.target.value })} /></Field>
          <Field label="Defects found"><input className="field num" required inputMode="numeric" value={f.defects} onChange={(e) => setF({ ...f, defects: e.target.value })} /></Field>
          <Field label="Measurement"><input className="field" placeholder="e.g. pressure_bar" value={f.m1k} onChange={(e) => setF({ ...f, m1k: e.target.value })} /></Field>
          <Field label="Value"><input className="field num" value={f.m1v} onChange={(e) => setF({ ...f, m1v: e.target.value })} /></Field>
        </div>
        <Field label="Notes" hint={f.result === "pass" ? "Optional" : "Required for a hold or fail"}><textarea className="field" rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <div className="flex justify-end"><Button type="submit" tone={f.result === "fail" ? "danger" : f.result === "pass" ? "go" : "primary"} busy={act.isPending}>Record {f.result}</Button></div>
      </form>
    </Modal>
  );
}

export default function Quality() {
  const queue = useApi<Insp[]>("/inspections?status=pending");
  const held = useApi<{ id: number; lot_no: string; sku: string; item_name: string; status: string; on_hand: number; base_unit: string; created_at: string }[]>("/lots?status=on_hold&limit=100");
  const recent = useApi<Insp[]>("/inspections?status=pass,fail,hold");
  const [sel, setSel] = useState<Insp | null>(null);
  const [holdNo, setHoldNo] = useState("");
  const [reason, setReason] = useState("");
  const hold = useAction<unknown, { held: { lot_no: string }[] }>();
  const release = useAction();

  const [lookupError, setLookupError] = useState<unknown>(null);
  const placeHold = async (e: React.FormEvent) => {
    e.preventDefault();
    setLookupError(null);
    const lots = await api<{ id: number }[]>(`/lots?lot_no=${encodeURIComponent(holdNo.trim())}`);
    if (!lots[0]) return setLookupError(new ApiFailure(404, "not_found", `No lot ${holdNo}`));
    hold.mutate({ path: `/lots/${lots[0].id}/hold`, body: { reason } });
  };

  return (
    <Shell title="Quality control" kicker="Inspection queue">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Waiting for inspection" value={queue.data?.length ?? "…"} tone={queue.data?.length ? "warn" : "go"} />
        <Stat label="Lots on hold" value={held.data?.length ?? "…"} tone={held.data?.length ? "alarm" : "go"} />
        <Stat label="Recent passes" value={recent.data?.filter((r) => r.status === "pass").length ?? "…"} />
        <Stat label="Recent fails" value={recent.data?.filter((r) => r.status === "fail").length ?? "…"} />
      </div>
      <div className="grid gap-5 xl:grid-cols-[3fr_2fr] [&>*]:min-w-0">
        <Panel title="To inspect" subtitle="Quarantined lots: they cannot be reserved, issued or shipped until they pass">
          <ErrorNote error={queue.error} />
          {queue.isLoading ? <Loading /> : !queue.data?.length ? <Empty>Queue is clear</Empty> : (
            <div className="space-y-2">
              {queue.data.map((q) => (
                <div key={q.id} className="flex flex-wrap items-center gap-3 rounded border border-line bg-panel px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2"><Link href={`/lots/${q.lot_id}`} className="hover:underline"><Mono className="font-medium">{q.lot_no}</Mono></Link><Tag status="quarantine" /></div>
                    <div className="text-sm"><Mono>{q.sku}</Mono> · <Mono>{qty(q.qty, q.base_unit)}</Mono> · {q.supplier_name ?? "own production"}</div>
                    <div className="text-xs text-steel">{q.plan} · since {dateTime(q.created_at)}</div>
                  </div>
                  <Button onClick={() => setSel(q)}>Inspect</Button>
                </div>
              ))}
            </div>
          )}
        </Panel>
        <div className="space-y-5">
          <Panel title="On hold">
            <ErrorNote error={release.error} />
            {held.isLoading ? <Loading /> : !held.data?.length ? <Empty>No holds</Empty> : (
              <div className="space-y-2">
                {held.data.map((l) => (
                  <HazardBand key={l.id}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <Link href={`/lots/${l.id}`} className="hover:underline"><Mono className="font-medium">{l.lot_no}</Mono></Link>
                        <div className="text-xs text-steel"><Mono>{l.sku}</Mono> · {qty(l.on_hand, l.base_unit)}</div>
                      </div>
                      <Button tone="go" className="!px-2 !py-1 !text-xs" busy={release.isPending} onClick={() => release.mutate({ path: `/lots/${l.id}/release`, body: { reason: "Investigation closed, retest passed" } })}>Release</Button>
                    </div>
                  </HazardBand>
                ))}
              </div>
            )}
          </Panel>
          <Panel title="Place a hold" subtitle="Holds cascade to every lot built from this one">
            <form className="space-y-2" onSubmit={placeHold}>
              <ErrorNote error={lookupError ?? hold.error} />
              {hold.data && <div className="rounded border-l-4 border-safety bg-amber-50 px-3 py-2 text-sm">Held: {hold.data.held.map((h) => h.lot_no).join(", ")}</div>}
              <Field label="Lot number"><input className="field num" required value={holdNo} onChange={(e) => setHoldNo(e.target.value)} placeholder="LOT-BR-2412" /></Field>
              <Field label="Reason"><input className="field" required minLength={5} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Supplier recall notice" /></Field>
              <Button type="submit" tone="dark" busy={hold.isPending}>Put on hold</Button>
            </form>
          </Panel>
        </div>
      </div>
      <InspectModal insp={sel} onClose={() => setSel(null)} />
    </Shell>
  );
}
