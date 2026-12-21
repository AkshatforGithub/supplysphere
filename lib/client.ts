// Browser-side helpers: the demo account lives in localStorage and travels as x-demo-user.
export type DemoUser = { id: string; name: string; role: string; warehouse_code?: string | null; supplier_name?: string | null };

const KEY = "supplysphere.user";

export function getUser(): DemoUser | null {
  if (typeof window === "undefined") return null;
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "null");
  } catch {
    return null;
  }
}

export function setUser(u: DemoUser | null) {
  if (u) localStorage.setItem(KEY, JSON.stringify(u));
  else localStorage.removeItem(KEY);
}

export class ApiFailure extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown, public requestId?: string) {
    super(message);
  }
}

export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown; raw?: boolean } = {}): Promise<T> {
  const u = getUser();
  const res = await fetch(`/api/v1${path}`, {
    method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
    headers: { ...(u ? { "x-demo-user": u.id } : {}), ...(init.body !== undefined ? { "content-type": "application/json" } : {}) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  if (init.raw) return (await res.text()) as T;
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = json.error ?? {};
    throw new ApiFailure(res.status, e.code ?? "error", e.message ?? `Request failed (${res.status})`, e.details, e.request_id);
  }
  return json.data as T;
}

export const ROLE_HOME: Record<string, string> = {
  procurement: "/procurement",
  supplier: "/supplier",
  warehouse: "/warehouse",
  planner: "/planner",
  quality: "/quality",
  finance: "/finance",
  exec: "/exec",
};

export const money = (cents: number | null | undefined) =>
  cents === null || cents === undefined ? "—" : `$${(Number(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const qty = (n: number | null | undefined, unit?: string) =>
  n === null || n === undefined ? "—" : `${Number(n).toLocaleString("en-US", { maximumFractionDigits: 3 })}${unit ? ` ${unit}` : ""}`;

export const date = (d: string | null | undefined) =>
  d ? new Date(d.length === 10 ? `${d}T00:00:00` : d).toLocaleDateString("en-GB", { day: "2-digit", month: "short" }) : "—";

export const dateTime = (d: string | null | undefined) =>
  d ? new Date(d).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";

export const newKey = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
