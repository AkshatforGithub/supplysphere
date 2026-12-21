import { userById, type User } from "@/lib/access";
import { one, tx } from "@/lib/db";
import { ensureBalance, move } from "@/lib/stock";

export async function as(id: string): Promise<User> {
  const u = await userById(id);
  if (!u) throw new Error(`no user ${id}`);
  return u;
}

export const uid = () => Math.random().toString(36).slice(2, 8).toUpperCase();

/** A fresh raw item with released stock so a test never depends on (or disturbs) seeded balances. */
export async function rawItemWithStock(opts: { lots: number[]; unit?: string; binId?: number; supplierId?: number; price?: number; kind?: string; cost?: number }) {
  return tx(async (c) => {
    const sku = `T-${uid()}`;
    const item = await one<{ id: number; sku: string }>(
      "INSERT INTO items (sku, name, kind, base_unit, std_cost_cents, reorder_point, safety_stock, weight_kg) VALUES ($1, $2, $3, $4, $5, 10, 5, 10) RETURNING id, sku",
      [sku, `Test material ${sku}`, opts.kind ?? "raw", opts.unit ?? "ea", opts.cost ?? 100], c);
    if (opts.supplierId) {
      await c.query("INSERT INTO supplier_items (supplier_id, item_id, price_cents, purchase_unit, lead_time_days) VALUES ($1,$2,$3,$4,5)",
        [opts.supplierId, item!.id, opts.price ?? 100, opts.unit ?? "ea"]);
    }
    const balances: number[] = [];
    const lots: number[] = [];
    for (const [i, qty] of opts.lots.entries()) {
      const lot = await one<{ id: number }>(
        "INSERT INTO lots (lot_no, item_id, source, status, expiry) VALUES ($1, $2, 'opening', 'released', current_date + $3::int) RETURNING id",
        [`${sku}-L${i + 1}`, item!.id, 30 * (i + 1)], c);
      const bal = await ensureBalance(c, item!.id, opts.binId ?? 1, lot!.id);
      if (qty > 0) await move(c, { balanceId: bal, qty, reason: "receipt", refType: "test" });
      balances.push(bal);
      lots.push(lot!.id);
    }
    return { itemId: item!.id, sku, balances, lots };
  });
}

/** A finished item with an active one-level BOM over the given components. */
export async function finishedItemWithBom(components: { itemId: number; qty: number; unit?: string; scrap?: number }[]) {
  return tx(async (c) => {
    const sku = `TF-${uid()}`;
    const item = await one<{ id: number }>(
      "INSERT INTO items (sku, name, kind, base_unit, std_cost_cents) VALUES ($1, $2, 'finished', 'ea', 5000) RETURNING id",
      [sku, `Test product ${sku}`], c);
    const bom = await one<{ id: number }>(
      "INSERT INTO boms (item_id, version, status, work_center_id, hours_per_unit) VALUES ($1, 1, 'active', 2, 0.5) RETURNING id",
      [item!.id], c);
    for (const comp of components) {
      await c.query("INSERT INTO bom_lines (bom_id, component_id, qty, unit, scrap_pct) VALUES ($1,$2,$3,$4,$5)",
        [bom!.id, comp.itemId, comp.qty, comp.unit ?? "ea", comp.scrap ?? 0]);
    }
    return { itemId: item!.id, bomId: bom!.id, sku };
  });
}
