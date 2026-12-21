"use client";

import Shell, { useDemoUser } from "@/components/shell";
import { CheckRow, type Check } from "@/components/checks";
import { Button, ErrorNote, Loading, Panel } from "@/components/ui";
import { dateTime } from "@/lib/client";
import { useAction, useApi } from "@/lib/hooks";

export default function Ops() {
  const user = useDemoUser();
  const checks = useApi<{ checked_at: string; healthy: boolean; checks: Check[] }>("/ops/checks");
  const act = useAction<unknown, unknown>();
  const role = user?.role ?? "";
  const backlog = checks.data?.checks.find((c) => c.id === "integration_backlog")?.count ?? 0;
  const mismatch = checks.data?.checks.find((c) => c.id === "stock_mismatch")?.count ?? 0;

  return (
    <Shell title="Incident console" kicker="Operations" actions={<Button tone="ghost" busy={checks.isFetching} onClick={() => checks.refetch()}>Re-run checks</Button>}>
      {checks.data && !checks.data.healthy && (
        <div className="overflow-hidden rounded-md border-2 border-ink bg-paper"><div className="hazard h-2" /><div className="px-4 py-2 font-semibold">Critical: the stock records disagree. Reconcile before trusting availability numbers.</div></div>
      )}
      <div className="grid gap-5 xl:grid-cols-[3fr_2fr] [&>*]:min-w-0">
        <Panel title="Checks" subtitle={checks.data ? `Last run ${dateTime(checks.data.checked_at)}` : undefined}>
          <ErrorNote error={checks.error} />
          {checks.isLoading ? <Loading rows={8} /> : <div className="space-y-2">{checks.data?.checks.map((c) => <CheckRow key={c.id} c={c} defaultOpen={c.severity === "critical"} />)}</div>}
        </Panel>
        <div className="space-y-5">
          <Panel title="Recovery actions">
            <ErrorNote error={act.error} />
            {act.data !== undefined && <pre className="num mb-3 max-h-48 overflow-auto rounded bg-panel p-2 text-[11px]">{JSON.stringify(act.data, null, 2)}</pre>}
            <div className="space-y-3 text-sm">
              <div>
                <Button tone="dark" disabled={!["procurement", "exec"].includes(role) || !backlog} busy={act.isPending} onClick={() => act.mutate({ path: "/ops/retry" })}>Retry supplier sends ({backlog})</Button>
                <p className="mt-1 text-xs text-steel">Sends are idempotent per PO, so a retry can never create a second order at the supplier.</p>
              </div>
              <div>
                <Button tone="dark" disabled={!["exec", "finance"].includes(role) || !mismatch} busy={act.isPending} onClick={() => act.mutate({ path: "/ops/reconcile" })}>Reconcile balances to ledger ({mismatch})</Button>
                <p className="mt-1 text-xs text-steel">The append-only ledger is the record of truth; each correction is written to the audit trail.</p>
              </div>
            </div>
          </Panel>
          {role === "exec" && (
            <Panel title="Failure drills" subtitle="Break something on purpose, then watch the checks catch it">
              <div className="flex flex-wrap gap-2">
                <Button tone="danger" busy={act.isPending} onClick={() => act.mutate({ path: "/ops/drill/stock_mismatch" })}>Corrupt a balance</Button>
                <Button tone="danger" busy={act.isPending} onClick={() => act.mutate({ path: "/ops/drill/supplier_outage", body: { supplier_id: 1 } })}>Supplier API outage</Button>
              </div>
              <p className="mt-2 text-xs text-steel">The outage makes Deccan Steel&apos;s API time out; set it back to &quot;ok&quot; on the Suppliers page (procurement) and retry.</p>
            </Panel>
          )}
        </div>
      </div>
    </Shell>
  );
}
