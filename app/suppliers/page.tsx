"use client";

import { useState } from "react";
import Shell, { useDemoUser } from "@/components/shell";
import { Button, ErrorNote, Field, Loading, Mono, Panel, Table, Tag } from "@/components/ui";
import { api, money } from "@/lib/client";
import { useAction, useApi } from "@/lib/hooks";

type Supplier = { id: number; code: string; name: string; email: string; api_mode: string; active: boolean; open_pos: number; catalog: { item_id: number; sku: string; price_cents: number; purchase_unit: string; lead_time_days: number }[] | null };
type Perf = { code: string; on_time_pct: number | null; avg_days_late: number | null; reject_pct: number | null; spend_cents: number; receipts: number };
type ImportResult = { dry_run: boolean; rows: number; inserted: number; updated: number; unchanged: number; errors: { line: number; message: string }[] };

const SAMPLE = "supplier_code,sku,price_cents,purchase_unit,lead_time_days\nSUP-PRECIS,RM-BRG,245,ea,14\nSUP-PRECIS,RM-SEAL,880,ea,20\nSUP-DECCAN,RM-CU,44,spool,10\n";

export default function Suppliers() {
  const user = useDemoUser();
  const list = useApi<Supplier[]>("/suppliers");
  const perf = useApi<Perf[]>("/analytics/suppliers");
  const act = useAction();
  const [csv, setCsv] = useState(SAMPLE);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [importErr, setImportErr] = useState<unknown>(null);
  const canEdit = user?.role === "procurement";

  const runImport = async (dry: boolean) => {
    setBusy(true);
    setImportErr(null);
    try {
      const res = await fetch(`/api/v1/import/prices?dry_run=${dry}`, { method: "POST", headers: { "x-demo-user": user!.id, "content-type": "text/csv" }, body: csv });
      const j = await res.json();
      if (j.error) setImportErr(Object.assign(new Error(j.error.message), j.error));
      else setResult(j.data);
      if (!dry) list.refetch();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell title="Suppliers" kicker="Procurement">
      <ErrorNote error={list.error ?? act.error} />
      {list.isLoading && <Loading rows={6} />}
      <div className="grid gap-5 xl:grid-cols-3">
        {list.data?.map((s) => {
          const p = perf.data?.find((x) => x.code === s.code);
          return (
            <Panel key={s.id} title={s.name} subtitle={`${s.code} · ${s.email}`}
              actions={<Tag status={s.api_mode === "ok" ? "ok" : s.api_mode === "flaky" ? "warn" : "failed"} label={`api ${s.api_mode}`} />}>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div><div className="label-text">On time</div><Mono className="text-lg">{p?.on_time_pct ?? "—"}%</Mono></div>
                <div><div className="label-text">QC reject</div><Mono className="text-lg">{p?.reject_pct ?? "—"}%</Mono></div>
                <div><div className="label-text">Spend</div><Mono className="text-lg">{money(p?.spend_cents)}</Mono></div>
              </div>
              <div className="mt-3">
                <Table>
                  <thead><tr><th>Item</th><th className="text-right">Price</th><th>Buy in</th><th className="text-right">Lead</th></tr></thead>
                  <tbody>{s.catalog?.map((c) => <tr key={c.item_id}><td><Mono>{c.sku}</Mono></td><td className="text-right"><Mono>{money(c.price_cents)}</Mono></td><td>{c.purchase_unit}</td><td className="text-right"><Mono>{c.lead_time_days} d</Mono></td></tr>)}</tbody>
                </Table>
              </div>
              {canEdit && (
                <div className="mt-3 flex items-center gap-2 text-xs">
                  <span className="text-steel">Sandbox API mode</span>
                  {["ok", "flaky", "slow"].map((m) => (
                    <button key={m} disabled={act.isPending} onClick={() => act.mutate({ path: `/suppliers/${s.id}`, method: "PATCH", body: { api_mode: m } })}
                      className={`rounded px-2 py-0.5 font-semibold uppercase ${s.api_mode === m ? "bg-ink text-safety" : "bg-panel text-steel hover:text-ink"}`}>{m}</button>
                  ))}
                </div>
              )}
            </Panel>
          );
        })}
      </div>
      {canEdit && (
        <Panel title="Import a price list" subtitle="CSV: every row is checked first. If any row is wrong nothing is saved; unchanged rows are skipped.">
          <div className="grid gap-4 lg:grid-cols-2">
            <Field label="CSV"><textarea className="field num h-40 text-xs" value={csv} onChange={(e) => { setCsv(e.target.value); setResult(null); }} /></Field>
            <div className="space-y-2 text-sm">
              <ErrorNote error={importErr} />
              {result && (
                <div className={`rounded border-l-4 px-3 py-2 ${result.errors.length ? "border-alarm bg-red-50" : "border-go bg-emerald-50"}`}>
                  <div>{result.dry_run ? "Check only" : "Imported"}: {result.rows} rows · {result.inserted} new · {result.updated} changed · {result.unchanged} unchanged</div>
                  {result.errors.length > 0 && <ul className="mt-1 list-disc pl-5 text-xs">{result.errors.map((e) => <li key={e.line}>line {e.line}: {e.message}</li>)}</ul>}
                </div>
              )}
              <div className="flex gap-2">
                <Button tone="ghost" busy={busy} onClick={() => runImport(true)}>Check</Button>
                <Button busy={busy} onClick={() => runImport(false)}>Import</Button>
                <Button tone="ghost" onClick={async () => {
                  const a = document.createElement("a");
                  a.href = URL.createObjectURL(new Blob([await api<string>("/export/items", { raw: true })], { type: "text/csv" }));
                  a.download = "items.csv";
                  a.click();
                }}>Export item master</Button>
              </div>
            </div>
          </div>
        </Panel>
      )}
    </Shell>
  );
}
