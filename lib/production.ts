import { z } from "zod";
import { audit, requireRole, requireStaff, type User } from "./access";
import { explode, type BomLineInput } from "./bom";
import { loadItems } from "./boms";
import { nextNo, one, pool, q, tx, type Db } from "./db";
import { badRequest, conflict, notFound } from "./errors";
import { round4 } from "./num";
import { ensureBalance, move } from "./stock";
import { loadUnits } from "./units";

export const workOrderInput = z.object({
  item_id: z.number().int().positive(),
  qty: z.number().positive().max(100000),
  due_date: z.iso.date(),
  priority: z.number().int().min(1).max(5).default(3),
});

export const outputInput = z.object({
  qty_good: z.number().min(0),
  qty_scrap: z.number().min(0).default(0),
  bin_id: z.number().int().positive(),
  idempotency_key: z.string().trim().min(8).max(100),
});

type WoRow = { id: number; wo_no: string; item_id: number; bom_id: number; qty: number; status: string; version: number };

const WO_SELECT = `
  SELECT w.*, i.sku, i.name AS item_name, i.kind AS item_kind, b.version AS bom_version, b.status AS bom_status,
    wc.code AS work_center_code, round(w.qty * b.hours_per_unit / b.output_qty, 2) AS hours,
    coalesce((SELECT sum(qty_good) FROM production_batches pb WHERE pb.work_order_id = w.id), 0) AS qty_good,
    coalesce((SELECT sum(qty_scrap) FROM production_batches pb WHERE pb.work_order_id = w.id), 0) AS qty_scrap
  FROM work_orders w JOIN items i ON i.id = w.item_id JOIN boms b ON b.id = w.bom_id
  JOIN work_centers wc ON wc.id = b.work_center_id`;

export async function listWorkOrders(user: User, status?: string) {
  requireStaff(user);
  return q(`${WO_SELECT} WHERE ($1::text[] IS NULL OR w.status = ANY($1)) ORDER BY w.priority, w.due_date, w.id LIMIT 300`,
    [status ? status.split(",") : null]);
}

async function bomFor(c: Db, bomId: number) {
  const bom = await one<{ output_qty: number }>("SELECT output_qty FROM boms WHERE id = $1", [bomId], c);
  const lines = await q<BomLineInput>("SELECT component_id, qty, unit, scrap_pct FROM bom_lines WHERE bom_id = $1 ORDER BY id", [bomId], c);
  return { output_qty: bom!.output_qty, lines };
}

/** Component requirements for a work order from its pinned BOM version. */
export async function requirements(c: Db, wo: WoRow) {
  const [bom, items, { convs, units }] = await Promise.all([bomFor(c, wo.bom_id), loadItems(c), loadUnits(c)]);
  return explode(bom, Number(wo.qty), items, convs, units).map((r) => ({ ...r, sku: items.get(r.component_id)!.sku, base_unit: items.get(r.component_id)!.base_unit }));
}

export async function getWorkOrder(user: User, id: number, db?: Db) {
  requireStaff(user);
  const wo = await one<WoRow & Record<string, unknown>>(`${WO_SELECT} WHERE w.id = $1`, [id], db);
  if (!wo) throw notFound("Work order");
  const req = await requirements(db ?? pool, wo);
  const [reservations, batches, available] = await Promise.all([
    q(`SELECT r.*, l.lot_no, l.status AS lot_status, l.expiry, i.sku, bn.code AS bin_code
       FROM reservations r JOIN stock_balances b ON b.id = r.balance_id JOIN lots l ON l.id = b.lot_id
       JOIN items i ON i.id = b.item_id JOIN bins bn ON bn.id = b.bin_id WHERE r.work_order_id = $1 ORDER BY i.sku, r.id`, [id], db),
    q(`SELECT pb.*, l.lot_no, l.status AS lot_status FROM production_batches pb JOIN lots l ON l.id = pb.output_lot_id
       WHERE pb.work_order_id = $1 ORDER BY pb.at`, [id], db),
    q<{ item_id: number; available: number }>(
      `SELECT b.item_id, coalesce(sum(b.on_hand - b.reserved), 0) AS available FROM stock_balances b JOIN lots l ON l.id = b.lot_id
       WHERE l.status = 'released' AND b.item_id = ANY($1) GROUP BY b.item_id`, [req.map((r) => r.component_id)], db),
  ]);
  const avail = new Map(available.map((a) => [a.item_id, Number(a.available)]));
  return {
    ...wo,
    requirements: req.map((r) => ({ ...r, available: round4(avail.get(r.component_id) ?? 0), short: Math.max(0, round4(r.qty - (avail.get(r.component_id) ?? 0))) })),
    reservations,
    batches,
  };
}

export async function createWorkOrder(user: User, input: z.infer<typeof workOrderInput>) {
  requireRole(user, "planner");
  return tx(async (c) => {
    const bom = await one<{ id: number }>("SELECT id FROM boms WHERE item_id = $1 AND status = 'active'", [input.item_id], c);
    if (!bom) throw badRequest("The item has no active BOM");
    const woNo = await nextNo(c, "WO");
    const wo = await one<{ id: number }>(
      "INSERT INTO work_orders (wo_no, item_id, bom_id, qty, due_date, priority, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id",
      [woNo, input.item_id, bom.id, input.qty, input.due_date, input.priority, user.id], c);
    await audit(c, user, "create", "work_order", wo!.id, { wo_no: woNo, qty: input.qty, bom_id: bom.id });
    return getWorkOrder(user, wo!.id, c);
  });
}

async function lockWo(c: Db, id: number, version?: number) {
  const wo = await one<WoRow>("SELECT * FROM work_orders WHERE id = $1 FOR UPDATE", [id], c);
  if (!wo) throw notFound("Work order");
  if (version !== undefined && wo.version !== version) throw conflict("This work order was changed by someone else. Reload and try again.", { current_version: wo.version });
  return wo;
}

function expect(wo: WoRow, ...allowed: string[]) {
  if (!allowed.includes(wo.status)) throw conflict(`${wo.wo_no} is ${wo.status}; this needs ${allowed.join(" or ")}`);
}

async function bump(c: Db, wo: WoRow, status: string, extra = "") {
  await c.query(`UPDATE work_orders SET status = $2, version = version + 1 ${extra} WHERE id = $1`, [wo.id, status]);
}

export type Shortage = { component_id: number; sku: string; required: number; available: number; short: number };

/**
 * Release = reserve every component, first-expiry-first-out, from released lots only.
 * All candidate balances are locked FOR UPDATE in id order, so competing releases queue up
 * instead of deadlocking, and each one sees the reservations committed before it.
 * Either every component is fully reserved or nothing changes and the shortages are returned.
 */
export async function releaseWorkOrder(user: User, id: number, version?: number) {
  requireRole(user, "planner");
  return tx(async (c) => {
    const wo = await lockWo(c, id, version);
    expect(wo, "planned");
    const req = await requirements(c, wo);
    const balances = await q<{ id: number; item_id: number; on_hand: number; reserved: number; expiry: string | null; lot_created: string }>(
      `SELECT b.id, b.item_id, b.on_hand, b.reserved, l.expiry, l.created_at AS lot_created
       FROM stock_balances b JOIN lots l ON l.id = b.lot_id
       WHERE b.item_id = ANY($1) AND l.status = 'released' AND b.on_hand > b.reserved
       ORDER BY b.id FOR UPDATE OF b`,
      [req.map((r) => r.component_id)], c);

    const plan: { balanceId: number; qty: number }[] = [];
    const shortages: Shortage[] = [];
    for (const r of req) {
      const candidates = balances
        .filter((b) => b.item_id === r.component_id)
        .sort((a, b) => (a.expiry ?? "9999-12-31").localeCompare(b.expiry ?? "9999-12-31") || String(a.lot_created).localeCompare(String(b.lot_created)) || a.id - b.id);
      let need = r.qty;
      const available = round4(candidates.reduce((s, b) => s + (b.on_hand - b.reserved), 0));
      if (available < r.qty) {
        shortages.push({ component_id: r.component_id, sku: r.sku, required: r.qty, available, short: round4(r.qty - available) });
        continue;
      }
      for (const b of candidates) {
        if (need <= 0) break;
        const take = round4(Math.min(need, b.on_hand - b.reserved));
        if (take <= 0) continue;
        plan.push({ balanceId: b.id, qty: take });
        need = round4(need - take);
      }
    }
    if (shortages.length) throw conflict(`Cannot release ${wo.wo_no}: not enough material`, { code: "shortage", shortages });

    for (const p of plan) {
      await move(c, { balanceId: p.balanceId, reserved: p.qty, reason: "reserve", refType: "work_order", refId: wo.id, userId: user.id });
      await c.query("INSERT INTO reservations (work_order_id, balance_id, qty) VALUES ($1,$2,$3)", [wo.id, p.balanceId, p.qty]);
    }
    await bump(c, wo, "released", ", released_at = now()");
    await audit(c, user, "release", "work_order", wo.id, { wo_no: wo.wo_no, reservations: plan.length });
    return { wo_no: wo.wo_no, status: "released", reserved: plan };
  });
}

/** Issue reserved material to the line. Blocked if any reserved lot has gone on quality hold. */
export async function issueMaterials(user: User, id: number) {
  requireRole(user, "warehouse", "planner");
  return tx(async (c) => {
    const wo = await lockWo(c, id);
    expect(wo, "released", "in_progress");
    const res = await q<{ id: number; balance_id: number; qty: number; lot_no: string; lot_status: string; warehouse_id: number }>(
      `SELECT r.id, r.balance_id, r.qty, l.lot_no, l.status AS lot_status, bn.warehouse_id
       FROM reservations r JOIN stock_balances b ON b.id = r.balance_id JOIN lots l ON l.id = b.lot_id JOIN bins bn ON bn.id = b.bin_id
       WHERE r.work_order_id = $1 AND r.status = 'active' ORDER BY r.balance_id FOR UPDATE OF r`, [id], c);
    if (!res.length) throw conflict(`${wo.wo_no} has no reserved material left to issue`);
    const held = res.filter((r) => r.lot_status !== "released");
    if (held.length) throw conflict("Some reserved lots are not released by quality", { code: "lot_not_released", lots: held.map((h) => `${h.lot_no} (${h.lot_status})`) });
    if (user.role === "warehouse" && res.some((r) => r.warehouse_id !== user.warehouse_id)) throw conflict("Material sits in another warehouse");
    for (const r of res) {
      await move(c, { balanceId: r.balance_id, qty: -r.qty, reserved: -r.qty, reason: "issue", refType: "work_order", refId: wo.id, userId: user.id });
      await c.query("UPDATE reservations SET consumed_qty = qty, status = 'consumed' WHERE id = $1", [r.id]);
    }
    if (wo.status === "released") await bump(c, wo, "in_progress", ", started_at = now()");
    else await c.query("UPDATE work_orders SET version = version + 1 WHERE id = $1", [wo.id]);
    await audit(c, user, "issue", "work_order", wo.id, { wo_no: wo.wo_no, lines: res.length });
    return { wo_no: wo.wo_no, status: "in_progress", issued: res.length };
  });
}

/**
 * Book finished output. Creates a quarantined lot linked (genealogy) to every lot consumed by the order.
 * Idempotent on idempotency_key; total output cannot exceed the order quantity.
 */
export async function recordOutput(user: User, id: number, input: z.infer<typeof outputInput>) {
  requireRole(user, "planner", "warehouse");
  if (input.qty_good + input.qty_scrap <= 0) throw badRequest("Book some good or scrap quantity");
  const prior = await one<{ id: number; output_lot_id: number }>("SELECT id, output_lot_id FROM production_batches WHERE idempotency_key = $1", [input.idempotency_key]);
  if (prior) return { duplicate: true, batch_id: prior.id, lot_id: prior.output_lot_id };
  return tx(async (c) => {
    const wo = await lockWo(c, id);
    expect(wo, "in_progress");
    const open = await one<{ n: number }>("SELECT count(*)::int AS n FROM reservations WHERE work_order_id = $1 AND status = 'active'", [id], c);
    if (open!.n > 0) throw conflict("Issue all reserved material before booking output");
    const done = await one<{ total: number }>("SELECT coalesce(sum(qty_good + qty_scrap), 0) AS total FROM production_batches WHERE work_order_id = $1", [id], c);
    if (round4(done!.total + input.qty_good + input.qty_scrap) > wo.qty) {
      throw conflict(`Output would exceed the order quantity of ${wo.qty} (already booked ${done!.total})`);
    }
    const item = await one<{ sku: string; kind: string }>("SELECT sku, kind FROM items WHERE id = $1", [wo.item_id], c);
    const bin = await one<{ kind: string; warehouse_id: number }>("SELECT w.kind, w.id AS warehouse_id FROM bins b JOIN warehouses w ON w.id = b.warehouse_id WHERE b.id = $1", [input.bin_id], c);
    if (!bin) throw badRequest("Unknown bin");
    if ((item!.kind === "finished") !== (bin.kind === "finished")) throw badRequest(`${item!.sku} must go to a ${item!.kind === "finished" ? "finished goods" : "raw/sub-assembly"} bin`);
    if (user.role === "warehouse" && user.warehouse_id !== bin.warehouse_id) throw conflict("That bin is in another warehouse");

    const lotNo = await nextNo(c, `LOT-${item!.sku.replace(/^[A-Z]+-/, "").replace(/-/g, "").slice(0, 6)}`);
    const lot = await one<{ id: number }>("INSERT INTO lots (lot_no, item_id, source, status) VALUES ($1, $2, 'production', 'quarantine') RETURNING id", [lotNo, wo.item_id], c);
    if (input.qty_good > 0) {
      const balanceId = await ensureBalance(c, wo.item_id, input.bin_id, lot!.id);
      await move(c, { balanceId, qty: input.qty_good, reason: "output", refType: "work_order", refId: wo.id, userId: user.id });
    }
    const batch = await one<{ id: number }>(
      "INSERT INTO production_batches (work_order_id, output_lot_id, qty_good, qty_scrap, idempotency_key) VALUES ($1,$2,$3,$4,$5) RETURNING id",
      [wo.id, lot!.id, input.qty_good, input.qty_scrap, input.idempotency_key], c);
    // genealogy: every lot this order consumed is a parent of the new lot
    await c.query(
      `INSERT INTO lot_genealogy (parent_lot_id, child_lot_id, qty)
       SELECT b.lot_id, $2, sum(r.consumed_qty) FROM reservations r JOIN stock_balances b ON b.id = r.balance_id
       WHERE r.work_order_id = $1 AND r.consumed_qty > 0 GROUP BY b.lot_id`,
      [wo.id, lot!.id]);
    await c.query("INSERT INTO quality_inspections (lot_id, plan) VALUES ($1, $2)", [lot!.id, `Final: ${item!.sku}`]);
    await c.query("UPDATE work_orders SET version = version + 1 WHERE id = $1", [wo.id]);
    await audit(c, user, "output", "work_order", wo.id, { wo_no: wo.wo_no, lot_no: lotNo, qty_good: input.qty_good, qty_scrap: input.qty_scrap });
    return { duplicate: false, batch_id: batch!.id, lot_id: lot!.id, lot_no: lotNo };
  });
}

export async function workOrderAction(user: User, id: number, action: string, version?: number) {
  switch (action) {
    case "release":
      return releaseWorkOrder(user, id, version);
    case "issue":
      return issueMaterials(user, id);
  }
  return tx(async (c) => {
    const wo = await lockWo(c, id, version);
    switch (action) {
      case "complete": {
        requireRole(user, "planner");
        expect(wo, "in_progress");
        const b = await one<{ n: number }>("SELECT count(*)::int AS n FROM production_batches WHERE work_order_id = $1", [id], c);
        if (!b!.n) throw conflict("Book at least one output batch before completing");
        await bump(c, wo, "completed", ", completed_at = now()");
        break;
      }
      case "close":
        requireRole(user, "planner", "finance");
        expect(wo, "completed");
        await bump(c, wo, "closed");
        break;
      case "cancel": {
        requireRole(user, "planner");
        expect(wo, "planned", "released");
        // give reserved material back
        const res = await q<{ id: number; balance_id: number; qty: number }>(
          "SELECT id, balance_id, qty FROM reservations WHERE work_order_id = $1 AND status = 'active' ORDER BY balance_id FOR UPDATE", [id], c);
        for (const r of res) {
          await move(c, { balanceId: r.balance_id, reserved: -r.qty, reason: "unreserve", refType: "work_order", refId: id, userId: user.id });
          await c.query("UPDATE reservations SET status = 'released' WHERE id = $1", [r.id]);
        }
        await bump(c, wo, "cancelled");
        break;
      }
      default:
        throw notFound("Action");
    }
    await audit(c, user, action, "work_order", id, { wo_no: wo.wo_no, from: wo.status });
    return { wo_no: wo.wo_no, status: { complete: "completed", close: "closed", cancel: "cancelled" }[action] };
  });
}
