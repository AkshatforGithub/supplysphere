"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { getUser, setUser, type DemoUser } from "@/lib/client";

const NAV: Record<string, { href: string; label: string }[]> = {
  procurement: [
    { href: "/procurement", label: "Purchase orders" },
    { href: "/suppliers", label: "Suppliers" },
    { href: "/planning", label: "Planning & MRP" },
    { href: "/analytics", label: "Analytics" },
    { href: "/ops", label: "Incidents" },
  ],
  supplier: [{ href: "/supplier", label: "My orders" }],
  warehouse: [
    { href: "/warehouse", label: "Receiving" },
    { href: "/inventory", label: "Stock & bins" },
    { href: "/dispatch", label: "Dispatch" },
    { href: "/scan", label: "Scan lot" },
  ],
  planner: [
    { href: "/planner", label: "Production board" },
    { href: "/planning", label: "Planning & MRP" },
    { href: "/boms", label: "Bills of material" },
    { href: "/inventory", label: "Stock & bins" },
    { href: "/scan", label: "Scan lot" },
  ],
  quality: [
    { href: "/quality", label: "Inspections" },
    { href: "/inventory", label: "Stock & bins" },
    { href: "/scan", label: "Scan lot" },
  ],
  finance: [
    { href: "/finance", label: "Approvals" },
    { href: "/analytics", label: "Analytics" },
    { href: "/inventory", label: "Stock & bins" },
    { href: "/audit", label: "Audit trail" },
  ],
  exec: [
    { href: "/exec", label: "Plant dashboard" },
    { href: "/analytics", label: "Analytics" },
    { href: "/planning", label: "Planning & MRP" },
    { href: "/ops", label: "Incidents" },
    { href: "/audit", label: "Audit trail" },
  ],
};

const ROLE_LABEL: Record<string, string> = {
  procurement: "Procurement officer",
  supplier: "Supplier portal",
  warehouse: "Warehouse operator",
  planner: "Production planner",
  quality: "Quality inspector",
  finance: "Finance officer",
  exec: "Plant head",
};

const subscribe = (cb: () => void) => {
  window.addEventListener("storage", cb);
  return () => window.removeEventListener("storage", cb);
};
let cached: { raw: string | null; user: DemoUser | null } = { raw: null, user: null };
function snapshot() {
  const raw = localStorage.getItem("supplysphere.user");
  if (raw !== cached.raw) cached = { raw, user: getUser() };
  return cached.user;
}

export function useDemoUser() {
  return useSyncExternalStore(subscribe, snapshot, () => null);
}

export default function Shell({ title, kicker, children, actions }: { title: string; kicker?: string; children: React.ReactNode; actions?: React.ReactNode }) {
  const user = useDemoUser();
  const router = useRouter();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // wait one tick so the stored account is read before deciding to bounce to login
    const t = setTimeout(() => setReady(true), 0);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    if (ready && !getUser()) router.replace("/");
  }, [ready, router]);

  if (!user) return <div className="p-8 text-sm text-steel">Loading…</div>;
  const nav = NAV[user.role] ?? [];

  return (
    <div className="flex min-h-screen">
      <aside className={`fixed inset-y-0 left-0 z-40 w-60 shrink-0 transform bg-cab text-stone-200 transition-transform md:static md:translate-x-0 ${open ? "translate-x-0" : "-translate-x-full"}`}>
        <div className="hazard h-2" aria-hidden />
        <div className="px-5 pb-4 pt-5">
          <Link href="/" className="block">
            <div className="display text-2xl font-bold leading-none text-safety">SupplySphere</div>
            <div className="mt-1 text-[11px] uppercase tracking-[0.2em] text-stone-400">Pune Pump Works</div>
          </Link>
        </div>
        <nav className="px-3" aria-label="Main">
          {nav.map((n) => {
            const active = path === n.href || path.startsWith(`${n.href}/`);
            return (
              <Link
                key={n.href}
                href={n.href}
                onClick={() => setOpen(false)}
                className={`mb-0.5 flex items-center gap-2 rounded px-3 py-2 text-sm transition-colors ${active ? "bg-safety font-semibold text-ink" : "text-stone-300 hover:bg-cab-2 hover:text-white"}`}
              >
                <span className={`h-2 w-2 rounded-sm ${active ? "bg-ink" : "bg-stone-600"}`} aria-hidden />
                {n.label}
              </Link>
            );
          })}
        </nav>
        <div className="absolute inset-x-0 bottom-0 border-t border-white/10 px-5 py-4">
          <div className="text-sm font-medium text-white">{user.name}</div>
          <div className="text-[11px] uppercase tracking-wider text-stone-400">
            {ROLE_LABEL[user.role]}
            {user.warehouse_code ? ` · ${user.warehouse_code}` : ""}
            {user.supplier_name ? ` · ${user.supplier_name}` : ""}
          </div>
          <button
            className="mt-2 text-xs text-safety underline-offset-2 hover:underline"
            onClick={() => {
              setUser(null);
              window.dispatchEvent(new Event("storage"));
              router.replace("/");
            }}
          >
            Switch account
          </button>
        </div>
      </aside>
      {open && <div className="fixed inset-0 z-30 bg-ink/40 md:hidden" onClick={() => setOpen(false)} aria-hidden />}

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-20 border-b border-line bg-concrete/95 backdrop-blur">
          <div className="flex items-center gap-3 px-4 py-3 md:px-8">
            <button className="rounded border border-line bg-paper px-2.5 py-1.5 text-sm md:hidden" onClick={() => setOpen(true)} aria-label="Open menu">
              ☰
            </button>
            <div className="min-w-0 flex-1">
              {kicker && <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-steel">{kicker}</div>}
              <h1 className="display truncate text-2xl font-bold leading-tight md:text-3xl">{title}</h1>
            </div>
            {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
          </div>
        </header>
        <main className="space-y-5 px-4 py-5 md:px-8 md:py-6">{children}</main>
      </div>
    </div>
  );
}
