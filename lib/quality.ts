import { z } from "zod";
import { audit, requireRole, requireStaff, type User } from "./access";
import { one, q, tx } from "./db";
import { conflict, notFound } from "./errors";

export const inspectionInput = z.object({
  result: z.enum(["pass", "fail", "hold"]),
  sample_size: z.number().int().positive().max(100000),
  defects: z.number().int().min(0),
  notes: z.string().max(1000).optional(),
  measurements: z.record(z.string(), z.union([z.number(), z.string()])).optional(),
}).refine((v) => v.defects <= v.sample_size, { message: "defects cannot exceed the sample size", path: ["defects"] })
  .refine((v) => v.result === "pass" || (v.notes && v.notes.trim().length >= 5), { message: "explain a fail or hold in the notes", path: ["notes"] });

export async function inspectionQueue(user: User, status = "pending") {
  requireStaff(user);
  return q(
    `SELECT qi.*, l.lot_no, l.status AS lot_status, l.source, i.sku, i.name AS item_name, i.base_unit,
       s.name AS supplier_name, u.name AS inspector_name,
       (SELECT coalesce(sum(on_hand), 0) FROM stock_balances b WHERE b.lot_id = l.id) AS qty
     FROM quality_inspections qi JOIN lots l ON l.id = qi.lot_id JOIN items i ON i.id = l.item_id
     LEFT JOIN suppliers s ON s.id = l.supplier_id LEFT JOIN users u ON u.id = qi.inspector_id
     WHERE qi.status = ANY($1) ORDER BY qi.created_at DESC LIMIT 200`,
    [status.split(",")]);
}

const LOT_STATUS = { pass: "released", fail: "rejected", hold: "on_hold" } as const;

export async function recordInspection(user: User, inspectionId: number, input: z.infer<typeof inspectionInput>) {
  requireRole(user, "quality");
  return tx(async (c) => {
    const qi = await one<{ id: number; lot_id: number; status: string }>("SELECT * FROM quality_inspections WHERE id = $1 FOR UPDATE", [inspectionId], c);
    if (!qi) throw notFound("Inspection");
    if (qi.status !== "pending") throw conflict(`Inspection already recorded as ${qi.status}`);
    const lot = await one<{ id: number; lot_no: string; status: string }>("SELECT * FROM lots WHERE id = $1 FOR UPDATE", [qi.lot_id], c);
    await c.query(
      `UPDATE quality_inspections SET status = $2, sample_size = $3, defects = $4, notes = $5, measurements = $6,
         inspector_id = $7, inspected_at = now() WHERE id = $1`,
      [qi.id, input.result, input.sample_size, input.defects, input.notes ?? null, input.measurements ? JSON.stringify(input.measurements) : null, user.id]);
    await c.query("UPDATE lots SET status = $2 WHERE id = $1", [lot!.id, LOT_STATUS[input.result]]);
    await audit(c, user, `inspect_${input.result}`, "lot", lot!.id, { lot_no: lot!.lot_no, inspection_id: qi.id, defects: input.defects });
    return { inspection_id: qi.id, lot_id: lot!.id, lot_no: lot!.lot_no, lot_status: LOT_STATUS[input.result] };
  });
}

/**
 * Put a lot on hold. The hold cascades down the genealogy: anything built from this lot
 * (sub-assemblies, finished batches) is held too, so it can be neither issued nor dispatched.
 */
export async function holdLot(user: User, lotId: number, reason: string) {
  requireRole(user, "quality");
  if (!reason || reason.trim().length < 5) throw conflict("Give a reason for the hold");
  return tx(async (c) => {
    const lot = await one<{ id: number; lot_no: string; status: string }>("SELECT * FROM lots WHERE id = $1 FOR UPDATE", [lotId], c);
    if (!lot) throw notFound("Lot");
    if (lot.status === "rejected") throw conflict("A rejected lot cannot be put on hold");
    const affected = await q<{ id: number; lot_no: string; previous: string }>(
      `WITH RECURSIVE down AS (
         SELECT $1::int AS id
         UNION SELECT g.child_lot_id FROM lot_genealogy g JOIN down d ON g.parent_lot_id = d.id
       ), prev AS (
         SELECT l.id, l.status FROM lots l JOIN down d ON d.id = l.id WHERE l.status IN ('released', 'quarantine') FOR UPDATE OF l
       )
       UPDATE lots l SET status = 'on_hold' FROM prev WHERE l.id = prev.id
       RETURNING l.id, l.lot_no, prev.status AS previous`,
      [lotId], c);
    await audit(c, user, "hold", "lot", lotId, { lot_no: lot.lot_no, reason, cascaded_to: affected.filter((a) => a.id !== lotId).map((a) => a.lot_no) });
    return { lot_no: lot.lot_no, held: affected };
  });
}

/** Release a held lot after investigation. Only this lot: each held child is reviewed on its own. */
export async function releaseLot(user: User, lotId: number, notes: string) {
  requireRole(user, "quality");
  return tx(async (c) => {
    const lot = await one<{ id: number; lot_no: string; status: string }>("SELECT * FROM lots WHERE id = $1 FOR UPDATE", [lotId], c);
    if (!lot) throw notFound("Lot");
    if (lot.status !== "on_hold") throw conflict(`${lot.lot_no} is ${lot.status}, not on hold`);
    await c.query("UPDATE lots SET status = 'released' WHERE id = $1", [lotId]);
    await c.query("UPDATE quality_inspections SET status = 'pass', notes = coalesce(notes, '') || $2, inspector_id = $3, inspected_at = now() WHERE lot_id = $1 AND status IN ('hold', 'pending')",
      [lotId, ` | released: ${notes ?? ""}`, user.id]);
    await audit(c, user, "release", "lot", lotId, { lot_no: lot.lot_no, notes });
    return { lot_no: lot.lot_no, status: "released" };
  });
}
