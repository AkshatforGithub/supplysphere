import { z } from "zod";
import { audit, requireRole, requireStaff, type User } from "./access";
import { one, q, tx } from "./db";

/** Reference data the screens need for pickers. */
export async function masterData(user: User) {
  requireStaff(user);
  const [items, bins, warehouses, work_centers, suppliers, units] = await Promise.all([
    q("SELECT id, sku, name, kind, base_unit, lead_time_days, std_cost_cents FROM items WHERE sku NOT LIKE 'T-%' AND sku NOT LIKE 'TF-%' ORDER BY sku"),
    q("SELECT b.id, b.code, b.warehouse_id, w.code AS warehouse_code, w.kind FROM bins b JOIN warehouses w ON w.id = b.warehouse_id ORDER BY b.code"),
    q("SELECT id, code, name, kind FROM warehouses ORDER BY id"),
    q("SELECT id, code, name, capacity_hours_per_day FROM work_centers ORDER BY id"),
    q("SELECT id, code, name, api_mode, active FROM suppliers ORDER BY code"),
    q("SELECT code, name, discrete FROM units ORDER BY code"),
  ]);
  return { items, bins, warehouses, work_centers, suppliers, units };
}

export const demandInput = z.object({
  item_id: z.number().int().positive(),
  due_date: z.iso.date(),
  qty: z.number().positive().max(1_000_000),
  note: z.string().max(200).optional(),
});

export async function listDemand(user: User) {
  requireStaff(user);
  return q(`SELECT d.*, i.sku, i.name AS item_name FROM demand_plan d JOIN items i ON i.id = d.item_id ORDER BY d.due_date`);
}

export async function addDemand(user: User, input: z.infer<typeof demandInput>) {
  requireRole(user, "planner");
  return tx(async (c) => {
    const d = await one<{ id: number }>("INSERT INTO demand_plan (item_id, due_date, qty, note) VALUES ($1,$2,$3,$4) RETURNING id", [input.item_id, input.due_date, input.qty, input.note ?? null], c);
    await audit(c, user, "create", "demand_plan", d!.id, input);
    return d;
  });
}

export const downtimeInput = z.object({
  work_center_id: z.number().int().positive(),
  reason: z.string().trim().min(3).max(200),
  minutes: z.number().int().positive().max(24 * 60),
  started_at: z.iso.datetime({ offset: true }).optional(),
});

export async function logDowntime(user: User, input: z.infer<typeof downtimeInput>) {
  requireRole(user, "planner", "warehouse");
  return tx(async (c) => {
    const d = await one<{ id: number }>(
      "INSERT INTO downtime_events (work_center_id, reason, minutes, started_at) VALUES ($1,$2,$3, coalesce($4::timestamptz, now())) RETURNING id",
      [input.work_center_id, input.reason, input.minutes, input.started_at ?? null], c);
    await audit(c, user, "create", "downtime_event", d!.id, input);
    return d;
  });
}

export async function auditTrail(user: User, f: { entity?: string; entity_id?: string; limit: number; offset: number }) {
  requireRole(user, "exec", "finance", "quality", "procurement", "planner");
  return q(
    `SELECT a.*, u.name AS user_name, u.role FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
     WHERE ($1::text IS NULL OR a.entity = $1) AND ($2::text IS NULL OR a.entity_id = $2)
     ORDER BY a.at DESC, a.id DESC LIMIT $3 OFFSET $4`,
    [f.entity ?? null, f.entity_id ?? null, f.limit, f.offset]);
}
