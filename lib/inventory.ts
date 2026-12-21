import { z } from "zod";
import { audit, requireRole, requireStaff, requireWarehouse, type User } from "./access";
import { one, q, tx } from "./db";
import { badRequest, conflict, forbidden, notFound } from "./errors";
import { round4 } from "./num";
import { ensureBalance, move } from "./stock";

/** Adjustments worth more than this need a finance approval. */
export const ADJ_AUTO_LIMIT_CENTS = 20000;

export async function balances(user: User, f: { item_id?: number; warehouse_id?: number; include_zero?: boolean }) {
  requireStaff(user);
  return q(
    `SELECT b.id, b.on_hand, b.reserved, round(b.on_hand - b.reserved, 4) AS free, i.id AS item_id, i.sku, i.name AS item_name,
       i.base_unit, i.kind, l.id AS lot_id, l.lot_no, l.status AS lot_status, l.expiry, bn.id AS bin_id, bn.code AS bin_code,
       w.id AS warehouse_id, w.code AS warehouse_code
     FROM stock_balances b JOIN items i ON i.id = b.item_id JOIN lots l ON l.id = b.lot_id
     JOIN bins bn ON bn.id = b.bin_id JOIN warehouses w ON w.id = bn.warehouse_id
     WHERE ($1::int IS NULL OR b.item_id = $1) AND ($2::int IS NULL OR w.id = $2) AND ($3 OR b.on_hand > 0)
     ORDER BY i.sku, l.expiry NULLS LAST, l.lot_no`,
    [f.item_id ?? null, f.warehouse_id ?? null, f.include_zero ?? false]);
}

/** Per item: usable (released, unreserved) stock vs. reorder point, plus stock blocked by quality. */
export async function itemSummary(user: User) {
  requireStaff(user);
  return q(
    `SELECT i.id, i.sku, i.name, i.kind, i.base_unit, i.reorder_point, i.safety_stock, i.lead_time_days, i.std_cost_cents,
       coalesce(sum(b.on_hand), 0) AS on_hand,
       coalesce(sum(b.reserved), 0) AS reserved,
       coalesce(sum(b.on_hand - b.reserved) FILTER (WHERE l.status = 'released'), 0) AS available,
       coalesce(sum(b.on_hand) FILTER (WHERE l.status = 'quarantine'), 0) AS quarantine,
       coalesce(sum(b.on_hand) FILTER (WHERE l.status = 'on_hold'), 0) AS on_hold,
       coalesce(sum(b.on_hand) FILTER (WHERE l.status = 'rejected'), 0) AS rejected,
       coalesce((SELECT sum(pl.qty - pl.received_qty) FROM po_lines pl JOIN purchase_orders p ON p.id = pl.po_id
                 WHERE pl.item_id = i.id AND p.status IN ('approved','sent','acknowledged','partially_received')), 0) AS on_order,
       round(coalesce(sum(b.on_hand), 0) * i.std_cost_cents)::bigint AS value_cents
     FROM items i LEFT JOIN stock_balances b ON b.item_id = i.id LEFT JOIN lots l ON l.id = b.lot_id
     WHERE i.sku NOT LIKE 'T-%' AND i.sku NOT LIKE 'TF-%'
     GROUP BY i.id ORDER BY array_position(ARRAY['raw','semi','finished'], i.kind), i.sku`);
}

export async function ledger(user: User, f: { item_id?: number; lot_id?: number; limit: number; offset: number }) {
  requireStaff(user);
  return q(
    `SELECT sl.*, i.sku, i.base_unit, l.lot_no, bn.code AS bin_code, u.name AS user_name
     FROM stock_ledger sl JOIN items i ON i.id = sl.item_id JOIN lots l ON l.id = sl.lot_id JOIN bins bn ON bn.id = sl.bin_id
     LEFT JOIN users u ON u.id = sl.user_id
     WHERE ($1::int IS NULL OR sl.item_id = $1) AND ($2::int IS NULL OR sl.lot_id = $2)
     ORDER BY sl.at DESC, sl.id DESC LIMIT $3 OFFSET $4`,
    [f.item_id ?? null, f.lot_id ?? null, f.limit, f.offset]);
}

export const transferInput = z.object({
  balance_id: z.number().int().positive(),
  to_bin_id: z.number().int().positive(),
  qty: z.number().positive(),
});

/** Bin-to-bin move of free (unreserved) stock: two ledger rows in one transaction. */
export async function transfer(user: User, input: z.infer<typeof transferInput>) {
  requireRole(user, "warehouse");
  return tx(async (c) => {
    const b = await one<{ id: number; item_id: number; lot_id: number; bin_id: number; on_hand: number; reserved: number; warehouse_id: number }>(
      "SELECT b.*, bn.warehouse_id FROM stock_balances b JOIN bins bn ON bn.id = b.bin_id WHERE b.id = $1 FOR UPDATE OF b", [input.balance_id], c);
    if (!b) throw notFound("Stock balance");
    const to = await one<{ id: number; warehouse_id: number }>("SELECT id, warehouse_id FROM bins WHERE id = $1", [input.to_bin_id], c);
    if (!to) throw notFound("Bin");
    if (to.id === b.bin_id) throw badRequest("Pick a different bin");
    requireWarehouse(user, b.warehouse_id);
    requireWarehouse(user, to.warehouse_id);
    const free = round4(b.on_hand - b.reserved);
    if (input.qty > free) throw conflict(`Only ${free} is free to move (the rest is reserved)`);
    const target = await ensureBalance(c, b.item_id, to.id, b.lot_id);
    await move(c, { balanceId: b.id, qty: -input.qty, reason: "transfer_out", refType: "transfer", userId: user.id });
    await move(c, { balanceId: target, qty: input.qty, reason: "transfer_in", refType: "transfer", userId: user.id });
    await audit(c, user, "transfer", "stock_balance", b.id, { to_bin_id: to.id, qty: input.qty });
    return { from_balance: b.id, to_balance: target, qty: input.qty };
  });
}

export const adjustmentInput = z
  .object({
    balance_id: z.number().int().positive(),
    qty_delta: z.number().optional(),
    counted_qty: z.number().min(0).optional(),
    reason: z.string().trim().min(5, "say why the stock is being adjusted").max(300),
  })
  .refine((v) => (v.qty_delta === undefined) !== (v.counted_qty === undefined), { message: "give either qty_delta or counted_qty" });

async function applyAdjustment(c: Parameters<Parameters<typeof tx>[0]>[0], user: User | null, adj: { id: number; balance_id: number; qty_delta: number }) {
  await move(c, { balanceId: adj.balance_id, qty: adj.qty_delta, reason: "adjust", refType: "stock_adjustment", refId: adj.id, userId: user?.id });
}

/**
 * Request a stock adjustment (or a cycle-count correction). Small ones apply at once;
 * anything above ADJ_AUTO_LIMIT_CENTS waits for finance. Every one is audited.
 */
export async function requestAdjustment(user: User, input: z.infer<typeof adjustmentInput>) {
  requireRole(user, "warehouse");
  return tx(async (c) => {
    const b = await one<{ id: number; on_hand: number; reserved: number; std_cost_cents: number; warehouse_id: number; sku: string }>(
      `SELECT b.*, i.std_cost_cents, i.sku, bn.warehouse_id FROM stock_balances b JOIN items i ON i.id = b.item_id
       JOIN bins bn ON bn.id = b.bin_id WHERE b.id = $1 FOR UPDATE OF b`, [input.balance_id], c);
    if (!b) throw notFound("Stock balance");
    requireWarehouse(user, b.warehouse_id);
    const delta = round4(input.counted_qty !== undefined ? input.counted_qty - b.on_hand : input.qty_delta!);
    if (delta === 0) throw badRequest("The count matches the system; nothing to adjust");
    if (b.on_hand + delta < b.reserved) throw conflict(`Cannot go below the ${b.reserved} reserved for work orders; release the reservation first`);
    const value = Math.round(Math.abs(delta) * b.std_cost_cents);
    const auto = value <= ADJ_AUTO_LIMIT_CENTS;
    const adj = await one<{ id: number; balance_id: number; qty_delta: number }>(
      `INSERT INTO stock_adjustments (balance_id, qty_delta, value_cents, reason, status, requested_by, decided_at)
       VALUES ($1,$2,$3,$4,$5,$6, CASE WHEN $5 = 'applied' THEN now() END) RETURNING id, balance_id, qty_delta`,
      [b.id, delta, value, input.reason, auto ? "applied" : "pending", user.id], c);
    if (auto) await applyAdjustment(c, user, adj!);
    await audit(c, user, auto ? "adjust" : "request_adjust", "stock_adjustment", adj!.id, { sku: b.sku, qty_delta: delta, value_cents: value, reason: input.reason });
    return { id: adj!.id, status: auto ? "applied" : "pending", qty_delta: delta, value_cents: value };
  });
}

export async function decideAdjustment(user: User, id: number, decision: "approve" | "reject") {
  requireRole(user, "finance", "exec");
  return tx(async (c) => {
    const adj = await one<{ id: number; balance_id: number; qty_delta: number; value_cents: number; status: string; requested_by: string }>(
      "SELECT * FROM stock_adjustments WHERE id = $1 FOR UPDATE", [id], c);
    if (!adj) throw notFound("Adjustment");
    if (adj.status !== "pending") throw conflict(`Adjustment is already ${adj.status}`);
    if (adj.requested_by === user.id) throw forbidden("You cannot approve your own adjustment");
    if (decision === "approve" && adj.value_cents > user.approval_limit_cents) throw forbidden("Above your approval limit");
    if (decision === "approve") {
      await c.query("SELECT id FROM stock_balances WHERE id = $1 FOR UPDATE", [adj.balance_id]);
      await applyAdjustment(c, user, adj);
    }
    const status = decision === "approve" ? "applied" : "rejected";
    await c.query("UPDATE stock_adjustments SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1", [id, status, user.id]);
    await audit(c, user, decision, "stock_adjustment", id, { qty_delta: adj.qty_delta, value_cents: adj.value_cents });
    return { id, status };
  });
}

export async function listAdjustments(user: User, status?: string) {
  requireStaff(user);
  return q(
    `SELECT a.*, i.sku, i.base_unit, l.lot_no, bn.code AS bin_code, ru.name AS requested_by_name, du.name AS decided_by_name
     FROM stock_adjustments a JOIN stock_balances b ON b.id = a.balance_id JOIN items i ON i.id = b.item_id
     JOIN lots l ON l.id = b.lot_id JOIN bins bn ON bn.id = b.bin_id
     JOIN users ru ON ru.id = a.requested_by LEFT JOIN users du ON du.id = a.decided_by
     WHERE ($1::text[] IS NULL OR a.status = ANY($1)) ORDER BY a.created_at DESC LIMIT 200`,
    [status ? status.split(",") : null]);
}
