"use client";

import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { api, ROLE_HOME, setUser, type DemoUser } from "@/lib/client";
import { ErrorNote, Loading } from "@/components/ui";

const ROLE_INFO: Record<string, { title: string; does: string }> = {
  procurement: { title: "Procurement", does: "Raise, approve and send purchase orders" },
  supplier: { title: "Supplier portal", does: "Acknowledge POs, promise dates, see quality results" },
  warehouse: { title: "Warehouse", does: "Receive, move, adjust, pick and ship" },
  planner: { title: "Production planning", does: "Work orders, BOMs, MRP and capacity" },
  quality: { title: "Quality", does: "Inspect lots, hold and release" },
  finance: { title: "Finance", does: "Approve large POs and stock write-offs" },
  exec: { title: "Plant head", does: "KPIs, analytics and incident checks" },
};

export default function Login() {
  const router = useRouter();
  const accounts = useQuery({ queryKey: ["accounts"], queryFn: () => api<DemoUser[]>("/me", { method: "POST", body: {} }) });

  const pick = (u: DemoUser) => {
    setUser(u);
    window.dispatchEvent(new Event("storage"));
    router.push(ROLE_HOME[u.role] ?? "/");
  };

  return (
    <div className="grid min-h-screen lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <section className="relative flex flex-col justify-between overflow-hidden bg-cab px-8 py-10 text-stone-200 lg:px-12">
        <div className="hazard absolute inset-x-0 top-0 h-3" aria-hidden />
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-[0.3em] text-stone-400">Pune Pump Works · Plant PNQ</div>
          <h1 className="display mt-3 text-6xl font-bold leading-[0.9] text-safety md:text-7xl">SupplySphere</h1>
          <p className="mt-4 max-w-md text-stone-300">
            One floor, one ledger. Purchase orders, goods receipt, lots and bins, BOMs, work orders, quality holds and dispatch, with every stock
            movement traceable from supplier lot to customer.
          </p>
        </div>
        <dl className="mt-10 grid max-w-md grid-cols-3 gap-4 border-t border-white/10 pt-6 text-sm">
          {[
            ["Reservations", "never over-allocated"],
            ["Ledger", "append-only"],
            ["Lots", "traced end to end"],
          ].map(([k, v]) => (
            <div key={k}>
              <dt className="display text-lg font-semibold text-white">{k}</dt>
              <dd className="text-xs text-stone-400">{v}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="px-5 py-8 md:px-10 lg:py-12">
        <h2 className="display text-3xl font-bold">Clock in</h2>
        <p className="mt-1 text-sm text-steel">Demo accounts: pick a role to see its floor. No password needed.</p>
        <div className="mt-6">
          {accounts.isLoading && <Loading rows={4} />}
          <ErrorNote error={accounts.error} />
          <div className="grid gap-3 sm:grid-cols-2">
            {accounts.data?.map((u) => (
              <button
                key={u.id}
                onClick={() => pick(u)}
                className="panel group relative flex items-start gap-3 px-4 py-3 text-left transition hover:-translate-y-0.5 hover:border-ink hover:shadow-md focus-visible:outline-3 focus-visible:outline-flow"
              >
                <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded bg-ink font-display text-lg font-bold text-safety">
                  {u.name.split(" ").map((p) => p[0]).join("")}
                </span>
                <span className="min-w-0">
                  <span className="block font-semibold">{u.name}</span>
                  <span className="display block text-sm font-semibold text-steel">
                    {ROLE_INFO[u.role]?.title}
                    {u.warehouse_code ? ` · ${u.warehouse_code} store` : ""}
                    {u.supplier_name ? ` · ${u.supplier_name}` : ""}
                  </span>
                  <span className="mt-0.5 block text-xs text-dust">{ROLE_INFO[u.role]?.does}</span>
                </span>
                <span className="absolute right-3 top-3 text-steel opacity-0 transition group-hover:opacity-100" aria-hidden>→</span>
              </button>
            ))}
          </div>
        </div>
        <p className="mt-8 text-xs text-dust">
          API reference: <a className="underline" href="/api-docs">/api-docs</a> · health: <a className="underline" href="/api/v1/health">/api/v1/health</a>
        </p>
      </section>
    </div>
  );
}
