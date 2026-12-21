import QRCode from "qrcode";
import { requireStaff, type User } from "./access";
import { one, q } from "./db";
import { notFound } from "./errors";

export async function listLots(user: User, f: { lot_no?: string; status?: string; item_id?: number; limit: number; offset: number }) {
  const params: unknown[] = [];
  let where = "WHERE true";
  if (user.role === "supplier") {
    params.push(user.supplier_id);
    where += ` AND l.supplier_id = $${params.length}`;
  }
  if (f.lot_no) {
    params.push(f.lot_no.trim().toUpperCase().replace(/^SSLOT:/, ""));
    where += ` AND upper(l.lot_no) = $${params.length}`;
  }
  if (f.status) {
    params.push(f.status.split(","));
    where += ` AND l.status = ANY($${params.length})`;
  }
  if (f.item_id) {
    params.push(f.item_id);
    where += ` AND l.item_id = $${params.length}`;
  }
  params.push(f.limit, f.offset);
  return q(
    `SELECT l.*, i.sku, i.name AS item_name, i.base_unit, s.name AS supplier_name,
       coalesce((SELECT sum(on_hand) FROM stock_balances b WHERE b.lot_id = l.id), 0) AS on_hand,
       coalesce((SELECT sum(reserved) FROM stock_balances b WHERE b.lot_id = l.id), 0) AS reserved
     FROM lots l JOIN items i ON i.id = l.item_id LEFT JOIN suppliers s ON s.id = l.supplier_id
     ${where} ORDER BY l.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params);
}

/** Full traceability for one lot: where it came from, what it went into, where it shipped. */
export async function lotTrace(user: User, lotId: number) {
  const lot = await one<Record<string, unknown> & { supplier_id: number | null }>(
    `SELECT l.*, i.sku, i.name AS item_name, i.base_unit, i.kind, s.name AS supplier_name
     FROM lots l JOIN items i ON i.id = l.item_id LEFT JOIN suppliers s ON s.id = l.supplier_id WHERE l.id = $1`, [lotId]);
  if (!lot || (user.role === "supplier" && lot.supplier_id !== user.supplier_id)) throw notFound("Lot");
  const inspections = await q(
    `SELECT qi.id, qi.plan, qi.status, qi.sample_size, qi.defects, qi.notes, qi.inspected_at, u.name AS inspector
     FROM quality_inspections qi LEFT JOIN users u ON u.id = qi.inspector_id WHERE qi.lot_id = $1 ORDER BY qi.created_at`, [lotId]);
  if (user.role === "supplier") return { lot, inspections };
  requireStaff(user);

  const [balances, upstream, downstream, receipt, production, dispatches, ledger] = await Promise.all([
    q(`SELECT b.id, b.on_hand, b.reserved, bn.code AS bin_code, w.code AS warehouse_code FROM stock_balances b
       JOIN bins bn ON bn.id = b.bin_id JOIN warehouses w ON w.id = bn.warehouse_id WHERE b.lot_id = $1 ORDER BY b.id`, [lotId]),
    q(`WITH RECURSIVE up AS (
         SELECT g.parent_lot_id AS id, g.child_lot_id AS child, g.qty, 1 AS depth FROM lot_genealogy g WHERE g.child_lot_id = $1
         UNION ALL
         SELECT g.parent_lot_id, g.child_lot_id, g.qty, up.depth + 1 FROM lot_genealogy g JOIN up ON g.child_lot_id = up.id WHERE up.depth < 10
       )
       SELECT up.id, up.child, up.qty, up.depth, l.lot_no, l.status, l.source, i.sku, i.base_unit, s.name AS supplier_name, l.supplier_lot
       FROM up JOIN lots l ON l.id = up.id JOIN items i ON i.id = l.item_id LEFT JOIN suppliers s ON s.id = l.supplier_id
       ORDER BY up.depth, i.sku`, [lotId]),
    q(`WITH RECURSIVE down AS (
         SELECT g.child_lot_id AS id, g.parent_lot_id AS parent, g.qty, 1 AS depth FROM lot_genealogy g WHERE g.parent_lot_id = $1
         UNION ALL
         SELECT g.child_lot_id, g.parent_lot_id, g.qty, down.depth + 1 FROM lot_genealogy g JOIN down ON g.parent_lot_id = down.id WHERE down.depth < 10
       )
       SELECT down.id, down.parent, down.qty, down.depth, l.lot_no, l.status, i.sku, i.base_unit
       FROM down JOIN lots l ON l.id = down.id JOIN items i ON i.id = l.item_id ORDER BY down.depth, l.lot_no`, [lotId]),
    one(`SELECT g.gr_no, g.received_at, p.po_no, p.id AS po_id, gl.qty FROM gr_lines gl JOIN goods_receipts g ON g.id = gl.gr_id
         JOIN purchase_orders p ON p.id = g.po_id WHERE gl.lot_id = $1`, [lotId]),
    one(`SELECT pb.qty_good, pb.qty_scrap, pb.at, w.wo_no, w.id AS wo_id FROM production_batches pb JOIN work_orders w ON w.id = pb.work_order_id
         WHERE pb.output_lot_id = $1`, [lotId]),
    q(`SELECT d.id, d.dispatch_no, d.customer, d.status, d.shipped_at, dl.qty FROM dispatch_lines dl JOIN dispatches d ON d.id = dl.dispatch_id
       WHERE dl.lot_id = $1 ORDER BY d.created_at`, [lotId]),
    q(`SELECT sl.at, sl.reason, sl.qty_delta, sl.reserved_delta, sl.ref_type, sl.ref_id, bn.code AS bin_code
       FROM stock_ledger sl JOIN bins bn ON bn.id = sl.bin_id WHERE sl.lot_id = $1 ORDER BY sl.at, sl.id`, [lotId]),
  ]);
  return { lot, inspections, balances, upstream, downstream, receipt, production, dispatches, ledger };
}

export async function lotQrSvg(lotId: number) {
  const lot = await one<{ lot_no: string }>("SELECT lot_no FROM lots WHERE id = $1", [lotId]);
  if (!lot) throw notFound("Lot");
  return QRCode.toString(`SSLOT:${lot.lot_no}`, { type: "svg", margin: 1, width: 220, color: { dark: "#1c1917", light: "#ffffff" } });
}
