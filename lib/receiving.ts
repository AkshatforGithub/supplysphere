import { z } from "zod";
import { audit, requireRole, requireWarehouse, type User } from "./access";
import { nextNo, one, q, tx, type Db } from "./db";
import { badRequest, conflict, notFound } from "./errors";
import { round4 } from "./num";
import { ensureBalance, move } from "./stock";
import { loadUnits, toBase } from "./units";

export const receiptInput = z.object({
  po_id: z.number().int().positive(),
  idempotency_key: z.string().trim().min(8).max(100),
  lines: z
    .array(
      z.object({
        po_line_id: z.number().int().positive(),
        qty: z.number().positive(),
        unit: z.string().optional(),
        bin_id: z.number().int().positive(),
        supplier_lot: z.string().max(60).optional(),
        expiry: z.iso.date().optional(),
      }),
    )
    .min(1),
});

export async function getReceipt(id: number, db?: Db) {
  const gr = await one<Record<string, unknown>>(
    `SELECT g.*, p.po_no, u.name AS received_by_name FROM goods_receipts g
     JOIN purchase_orders p ON p.id = g.po_id JOIN users u ON u.id = g.received_by WHERE g.id = $1`, [id], db);
  if (!gr) throw notFound("Goods receipt");
  const lines = await q(
    `SELECT gl.*, l.lot_no, l.status AS lot_status, i.sku, b.code AS bin_code FROM gr_lines gl
     JOIN lots l ON l.id = gl.lot_id JOIN items i ON i.id = l.item_id JOIN bins b ON b.id = gl.bin_id
     WHERE gl.gr_id = $1 ORDER BY gl.id`, [id], db);
  return { ...gr, lines };
}

export async function listReceipts(user: User, limit: number, offset: number) {
  requireRole(user, "warehouse", "procurement", "quality", "finance", "exec", "planner");
  return q(
    `SELECT g.id, g.gr_no, g.received_at, p.po_no, s.name AS supplier_name, u.name AS received_by,
       (SELECT json_agg(json_build_object('sku', i.sku, 'qty', gl.qty, 'lot_no', l.lot_no, 'lot_status', l.status))
          FROM gr_lines gl JOIN lots l ON l.id = gl.lot_id JOIN items i ON i.id = l.item_id WHERE gl.gr_id = g.id) AS lines
     FROM goods_receipts g JOIN purchase_orders p ON p.id = g.po_id JOIN suppliers s ON s.id = p.supplier_id
     JOIN users u ON u.id = g.received_by ORDER BY g.received_at DESC LIMIT $1 OFFSET $2`, [limit, offset]);
}

async function duplicateOf(key: string) {
  const prior = await one<{ id: number }>("SELECT id FROM goods_receipts WHERE idempotency_key = $1", [key]);
  if (!prior) return null;
  await q("INSERT INTO duplicate_attempts (kind, key) VALUES ('goods_receipt', $1)", [key]);
  return { ...(await getReceipt(prior.id)), duplicate: true };
}

/**
 * Receive goods against a PO. Idempotent on idempotency_key: a repeated request returns the
 * original receipt and changes nothing. Over-receipt is rejected under a row lock on the PO lines.
 * Every received line becomes a new lot in quarantine with a pending incoming inspection.
 */
export async function receive(user: User, input: z.infer<typeof receiptInput>) {
  requireRole(user, "warehouse");
  const dup = await duplicateOf(input.idempotency_key);
  if (dup) return dup;
  try {
    const id = await tx(async (c) => {
      const po = await one<{ id: number; po_no: string; status: string; warehouse_id: number; supplier_id: number }>(
        "SELECT * FROM purchase_orders WHERE id = $1 FOR UPDATE", [input.po_id], c);
      if (!po) throw notFound("Purchase order");
      requireWarehouse(user, po.warehouse_id);
      if (!["sent", "acknowledged", "partially_received"].includes(po.status)) {
        throw conflict(`${po.po_no} is ${po.status}; goods can only be received on a sent or acknowledged PO`);
      }
      const poLines = await q<{ id: number; item_id: number; qty: number; received_qty: number; sku: string; base_unit: string; shelf_life_days: number | null }>(
        `SELECT l.*, i.sku, i.base_unit, i.shelf_life_days FROM po_lines l JOIN items i ON i.id = l.item_id
         WHERE l.po_id = $1 ORDER BY l.id FOR UPDATE OF l`, [po.id], c);
      const { convs, units } = await loadUnits(c);
      const grNo = await nextNo(c, "GR");
      const gr = await one<{ id: number }>(
        "INSERT INTO goods_receipts (gr_no, po_id, idempotency_key, received_by) VALUES ($1,$2,$3,$4) RETURNING id",
        [grNo, po.id, input.idempotency_key, user.id], c);

      for (const line of input.lines) {
        const pl = poLines.find((l) => l.id === line.po_line_id);
        if (!pl) throw badRequest(`PO line ${line.po_line_id} is not on ${po.po_no}`);
        const bin = await one<{ warehouse_id: number }>("SELECT warehouse_id FROM bins WHERE id = $1", [line.bin_id], c);
        if (!bin || bin.warehouse_id !== po.warehouse_id) throw badRequest("Bin must be in the PO's receiving warehouse");
        let qty: number;
        try {
          qty = toBase({ id: pl.item_id, base_unit: pl.base_unit }, line.qty, line.unit ?? pl.base_unit, convs, units);
        } catch (e) {
          throw badRequest((e as Error).message);
        }
        const remaining = round4(pl.qty - pl.received_qty);
        if (qty > remaining) {
          throw conflict(`Over-receipt on ${pl.sku}: ${qty} received but only ${remaining} outstanding`, {
            code: "over_receipt", ordered: pl.qty, already_received: pl.received_qty, attempted: qty,
          });
        }
        pl.received_qty = round4(pl.received_qty + qty);
        const lotNo = await nextNo(c, `LOT-${pl.sku.replace(/^[A-Z]+-/, "").slice(0, 6)}`);
        const lot = await one<{ id: number }>(
          `INSERT INTO lots (lot_no, item_id, source, supplier_id, supplier_lot, status, expiry)
           VALUES ($1,$2,'receipt',$3,$4,'quarantine', coalesce($5::date, current_date + $6::int)) RETURNING id`,
          [lotNo, pl.item_id, po.supplier_id, line.supplier_lot ?? null, line.expiry ?? null, pl.shelf_life_days], c);
        const balanceId = await ensureBalance(c, pl.item_id, line.bin_id, lot!.id);
        await move(c, { balanceId, qty, reason: "receipt", refType: "goods_receipt", refId: gr!.id, userId: user.id });
        await c.query("INSERT INTO gr_lines (gr_id, po_line_id, lot_id, bin_id, qty) VALUES ($1,$2,$3,$4,$5)", [gr!.id, pl.id, lot!.id, line.bin_id, qty]);
        await c.query("UPDATE po_lines SET received_qty = received_qty + $2 WHERE id = $1", [pl.id, qty]);
        await c.query("INSERT INTO quality_inspections (lot_id, plan) VALUES ($1, $2)", [lot!.id, `Incoming: ${pl.sku}`]);
      }
      const done = poLines.every((l) => l.received_qty >= l.qty);
      await c.query("UPDATE purchase_orders SET status = $2, version = version + 1 WHERE id = $1", [po.id, done ? "received" : "partially_received"]);
      await audit(c, user, "receive", "goods_receipt", gr!.id, { gr_no: grNo, po_no: po.po_no, lines: input.lines.length });
      return gr!.id;
    });
    return { ...(await getReceipt(id)), duplicate: false };
  } catch (e) {
    // two identical requests racing: the loser hits the unique key and gets the winner's receipt
    if ((e as { constraint?: string }).constraint === "goods_receipts_idempotency_key_key") {
      const d = await duplicateOf(input.idempotency_key);
      if (d) return d;
    }
    throw e;
  }
}
