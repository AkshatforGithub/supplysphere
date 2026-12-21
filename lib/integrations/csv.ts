import { z } from "zod";
import { audit, requireRole, type User } from "../access";
import { q, tx } from "../db";
import { badRequest } from "../errors";
import { factorFor, loadUnits } from "../units";

/** Minimal RFC-4180 parser: quoted fields, escaped quotes, CRLF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows;
}

function records(text: string, required: string[]) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw badRequest("The file needs a header row and at least one data row");
  if (rows.length > 2001) throw badRequest("At most 2000 rows per import");
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const missing = required.filter((r) => !header.includes(r));
  if (missing.length) throw badRequest(`Missing columns: ${missing.join(", ")}`);
  return rows.slice(1).map((r, i) => ({ line: i + 2, data: Object.fromEntries(header.map((h, j) => [h, (r[j] ?? "").trim()])) }));
}

const num = (min = 0) => z.coerce.number().min(min);
const itemRow = z.object({
  sku: z.string().regex(/^[A-Z0-9][A-Z0-9-]{1,30}$/, "sku: capitals, digits and dashes"),
  name: z.string().min(2).max(120),
  kind: z.enum(["raw", "semi", "finished"]),
  base_unit: z.string().min(1),
  reorder_point: num().default(0),
  safety_stock: num().default(0),
  lead_time_days: z.coerce.number().int().min(0).max(365).default(7),
  std_cost_cents: z.coerce.number().int().min(0).default(0),
});

const priceRow = z.object({
  supplier_code: z.string().min(3),
  sku: z.string().min(2),
  price_cents: z.coerce.number().int().positive(),
  purchase_unit: z.string().min(1),
  lead_time_days: z.coerce.number().int().min(0).max(365),
});

export type ImportResult = { dry_run: boolean; rows: number; inserted: number; updated: number; unchanged: number; errors: { line: number; message: string }[] };

/**
 * Item master import. Every row is validated first; if any row is invalid nothing is saved.
 * Rows repeating a SKU earlier in the same file are reported; existing SKUs are updated.
 */
export async function importItems(user: User, text: string, dryRun: boolean): Promise<ImportResult> {
  requireRole(user, "planner", "procurement");
  const recs = records(text, ["sku", "name", "kind", "base_unit"]);
  const units = new Set((await q<{ code: string }>("SELECT code FROM units")).map((u) => u.code));
  const errors: ImportResult["errors"] = [];
  const seen = new Map<string, number>();
  const valid: z.infer<typeof itemRow>[] = [];
  for (const r of recs) {
    const p = itemRow.safeParse(Object.fromEntries(Object.entries(r.data).filter(([, v]) => v !== "")));
    if (!p.success) {
      errors.push({ line: r.line, message: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
      continue;
    }
    if (!units.has(p.data.base_unit)) {
      errors.push({ line: r.line, message: `unknown unit ${p.data.base_unit}` });
      continue;
    }
    if (seen.has(p.data.sku)) {
      errors.push({ line: r.line, message: `duplicate of line ${seen.get(p.data.sku)} (${p.data.sku})` });
      continue;
    }
    seen.set(p.data.sku, r.line);
    valid.push(p.data);
  }
  const existing = new Set((await q<{ sku: string }>("SELECT sku FROM items WHERE sku = ANY($1)", [valid.map((v) => v.sku)])).map((r) => r.sku));
  const result: ImportResult = { dry_run: dryRun, rows: recs.length, inserted: valid.filter((v) => !existing.has(v.sku)).length, updated: valid.filter((v) => existing.has(v.sku)).length, unchanged: 0, errors };
  if (dryRun || errors.length) return { ...result, ...(errors.length && !dryRun ? { inserted: 0, updated: 0 } : {}) };

  await tx(async (c) => {
    for (const v of valid) {
      await c.query(
        `INSERT INTO items (sku, name, kind, base_unit, reorder_point, safety_stock, lead_time_days, std_cost_cents)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (sku) DO UPDATE SET name = EXCLUDED.name, reorder_point = EXCLUDED.reorder_point, safety_stock = EXCLUDED.safety_stock,
           lead_time_days = EXCLUDED.lead_time_days, std_cost_cents = EXCLUDED.std_cost_cents`,
        [v.sku, v.name, v.kind, v.base_unit, v.reorder_point, v.safety_stock, v.lead_time_days, v.std_cost_cents]);
    }
    await audit(c, user, "import", "items", "csv", { inserted: result.inserted, updated: result.updated });
  });
  return result;
}

/** Supplier price list import (upsert per supplier + item). Unchanged rows are skipped. */
export async function importPrices(user: User, text: string, dryRun: boolean): Promise<ImportResult> {
  requireRole(user, "procurement");
  const recs = records(text, ["supplier_code", "sku", "price_cents", "purchase_unit", "lead_time_days"]);
  const [suppliers, items, { convs }] = await Promise.all([
    q<{ id: number; code: string }>("SELECT id, code FROM suppliers"),
    q<{ id: number; sku: string; base_unit: string }>("SELECT id, sku, base_unit FROM items"),
    loadUnits(),
  ]);
  const errors: ImportResult["errors"] = [];
  const seen = new Map<string, number>();
  const valid: { supplier_id: number; item_id: number; price_cents: number; purchase_unit: string; lead_time_days: number }[] = [];
  for (const r of recs) {
    const p = priceRow.safeParse(r.data);
    if (!p.success) {
      errors.push({ line: r.line, message: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
      continue;
    }
    const s = suppliers.find((x) => x.code === p.data.supplier_code);
    const it = items.find((x) => x.sku === p.data.sku);
    if (!s) errors.push({ line: r.line, message: `unknown supplier ${p.data.supplier_code}` });
    if (!it) errors.push({ line: r.line, message: `unknown sku ${p.data.sku}` });
    if (!s || !it) continue;
    if (factorFor(it.id, p.data.purchase_unit, it.base_unit, convs) === null) {
      errors.push({ line: r.line, message: `${p.data.purchase_unit} cannot be converted to ${it.base_unit}` });
      continue;
    }
    const key = `${s.id}:${it.id}`;
    if (seen.has(key)) {
      errors.push({ line: r.line, message: `duplicate of line ${seen.get(key)}` });
      continue;
    }
    seen.set(key, r.line);
    valid.push({ supplier_id: s.id, item_id: it.id, price_cents: p.data.price_cents, purchase_unit: p.data.purchase_unit, lead_time_days: p.data.lead_time_days });
  }
  const current = await q<{ supplier_id: number; item_id: number; price_cents: number; purchase_unit: string; lead_time_days: number }>("SELECT * FROM supplier_items");
  const same = (v: (typeof valid)[number]) =>
    current.some((c) => c.supplier_id === v.supplier_id && c.item_id === v.item_id && c.price_cents === v.price_cents && c.purchase_unit === v.purchase_unit && c.lead_time_days === v.lead_time_days);
  const exists = (v: (typeof valid)[number]) => current.some((c) => c.supplier_id === v.supplier_id && c.item_id === v.item_id);
  const changes = valid.filter((v) => !same(v));
  const result: ImportResult = {
    dry_run: dryRun, rows: recs.length, inserted: changes.filter((v) => !exists(v)).length, updated: changes.filter(exists).length,
    unchanged: valid.length - changes.length, errors,
  };
  if (dryRun || errors.length) return { ...result, ...(errors.length && !dryRun ? { inserted: 0, updated: 0 } : {}) };
  await tx(async (c) => {
    for (const v of changes) {
      await c.query(
        `INSERT INTO supplier_items (supplier_id, item_id, price_cents, purchase_unit, lead_time_days) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (supplier_id, item_id) DO UPDATE SET price_cents = EXCLUDED.price_cents, purchase_unit = EXCLUDED.purchase_unit, lead_time_days = EXCLUDED.lead_time_days`,
        [v.supplier_id, v.item_id, v.price_cents, v.purchase_unit, v.lead_time_days]);
    }
    await audit(c, user, "import", "supplier_items", "csv", { inserted: result.inserted, updated: result.updated });
  });
  return result;
}

export async function itemsCsv() {
  const rows = await q("SELECT sku, name, kind, base_unit, reorder_point, safety_stock, lead_time_days, std_cost_cents FROM items WHERE sku NOT LIKE 'T-%' AND sku NOT LIKE 'TF-%' ORDER BY sku");
  return rows;
}
