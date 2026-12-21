import { z } from "zod";
import { audit, requireRole, requireStaff, type User } from "./access";
import { one, q, tx, type Db } from "./db";
import { conflict, notFound, unprocessable } from "./errors";
import { validateBom, type BomLineInput, type ItemLite } from "./bom";
import { loadUnits } from "./units";

export const bomInput = z.object({
  item_id: z.number().int().positive(),
  output_qty: z.number().positive().default(1),
  work_center_id: z.number().int().positive(),
  hours_per_unit: z.number().positive().max(1000),
  lines: z
    .array(
      z.object({
        component_id: z.number().int().positive(),
        qty: z.number(),
        unit: z.string().min(1),
        scrap_pct: z.number().default(0),
      }),
    )
    .max(100),
});

export async function loadItems(db?: Db) {
  const rows = await q<ItemLite>("SELECT id, sku, kind, base_unit FROM items", [], db);
  return new Map(rows.map((r) => [r.id, r]));
}

/** item id -> components of its active BOM, for multi-level cycle checks and MRP. */
export async function activeChildren(db?: Db) {
  const rows = await q<{ item_id: number; component_id: number }>(
    "SELECT b.item_id, l.component_id FROM boms b JOIN bom_lines l ON l.bom_id = b.id WHERE b.status = 'active'", [], db);
  const m = new Map<number, number[]>();
  for (const r of rows) m.set(r.item_id, [...(m.get(r.item_id) ?? []), r.component_id]);
  return m;
}

export async function checkBom(itemId: number, lines: BomLineInput[], db?: Db, ignoreItemActive = true) {
  const [items, children, { convs }] = await Promise.all([loadItems(db), activeChildren(db), loadUnits(db)]);
  // the BOM being checked replaces the item's current active BOM
  if (ignoreItemActive) children.delete(itemId);
  return validateBom(itemId, lines, { items, convs, activeChildren: children });
}

export async function listBoms(user: User, itemId?: number) {
  requireStaff(user);
  return q(
    `SELECT b.*, i.sku, i.name AS item_name, wc.code AS work_center_code, u.name AS created_by_name,
       (SELECT json_agg(json_build_object('component_id', l.component_id, 'sku', c.sku, 'name', c.name, 'qty', l.qty,
                                          'unit', l.unit, 'scrap_pct', l.scrap_pct, 'base_unit', c.base_unit) ORDER BY c.sku)
          FROM bom_lines l JOIN items c ON c.id = l.component_id WHERE l.bom_id = b.id) AS lines
     FROM boms b JOIN items i ON i.id = b.item_id JOIN work_centers wc ON wc.id = b.work_center_id
     LEFT JOIN users u ON u.id = b.created_by
     WHERE ($1::int IS NULL OR b.item_id = $1)
     ORDER BY i.sku, b.version DESC`,
    [itemId ?? null]);
}

/** New BOMs are always a new draft version; active versions are never edited in place. */
export async function createBomVersion(user: User, input: z.infer<typeof bomInput>) {
  requireRole(user, "planner");
  const errors = await checkBom(input.item_id, input.lines);
  if (errors.length) throw unprocessable("bom_invalid", "The BOM has problems", errors);
  return tx(async (c) => {
    await c.query("SELECT id FROM items WHERE id = $1 FOR UPDATE", [input.item_id]);
    const v = await one<{ v: number }>("SELECT coalesce(max(version), 0) + 1 AS v FROM boms WHERE item_id = $1", [input.item_id], c);
    const bom = await one<{ id: number }>(
      `INSERT INTO boms (item_id, version, status, output_qty, work_center_id, hours_per_unit, created_by)
       VALUES ($1, $2, 'draft', $3, $4, $5, $6) RETURNING id`,
      [input.item_id, v!.v, input.output_qty, input.work_center_id, input.hours_per_unit, user.id], c);
    for (const l of input.lines) {
      await c.query("INSERT INTO bom_lines (bom_id, component_id, qty, unit, scrap_pct) VALUES ($1,$2,$3,$4,$5)",
        [bom!.id, l.component_id, l.qty, l.unit, l.scrap_pct]);
    }
    await audit(c, user, "create", "bom", bom!.id, { item_id: input.item_id, version: v!.v });
    return { id: bom!.id, version: v!.v, status: "draft" };
  });
}

/** Activate a draft: re-validated, the previous active version is retired in the same transaction. */
export async function activateBom(user: User, bomId: number) {
  requireRole(user, "planner");
  return tx(async (c) => {
    const bom = await one<{ id: number; item_id: number; status: string; version: number }>("SELECT * FROM boms WHERE id = $1 FOR UPDATE", [bomId], c);
    if (!bom) throw notFound("BOM");
    if (bom.status !== "draft") throw conflict(`BOM v${bom.version} is ${bom.status}; only drafts can be activated`);
    const lines = await q<BomLineInput>("SELECT component_id, qty, unit, scrap_pct FROM bom_lines WHERE bom_id = $1", [bomId], c);
    const errors = await checkBom(bom.item_id, lines, c);
    if (errors.length) throw unprocessable("bom_invalid", "The BOM has problems", errors);
    const prev = await one<{ id: number; version: number }>(
      "UPDATE boms SET status = 'retired' WHERE item_id = $1 AND status = 'active' RETURNING id, version", [bom.item_id], c);
    await c.query("UPDATE boms SET status = 'active' WHERE id = $1", [bomId]);
    await audit(c, user, "activate", "bom", bomId, { version: bom.version, retired_version: prev?.version ?? null });
    return { id: bomId, status: "active", retired: prev ?? null };
  });
}
