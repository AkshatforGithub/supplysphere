/**
 * Material requirements planning (pure, no I/O).
 *
 * Assumptions (also returned with every run so the numbers can be explained):
 *  - lot-for-lot: a planned order covers exactly the net requirement
 *  - available = quality-released, unreserved stock (quarantine/hold/rejected excluded)
 *  - scheduled receipts = open PO quantity still to come + open work order output still to come
 *  - safety stock must remain after all requirements
 *  - BOM quantities already include scrap and are in the component's base unit
 *  - need date of a component = release date of the parent order that consumes it
 *  - release date = need date − item lead time (calendar days)
 */
export type MrpItem = {
  id: number;
  sku: string;
  kind: "raw" | "semi" | "finished";
  discrete: boolean;
  lead_time_days: number;
  safety_stock: number;
  available: number;
  scheduled_receipts: number;
};
export type MrpBom = { item_id: number; components: { component_id: number; per_unit: number }[] };
export type MrpDemand = { item_id: number; due_date: string; qty: number; source: string };

export type MrpRow = {
  item_id: number;
  sku: string;
  kind: string;
  level: number;
  gross: number;
  available: number;
  scheduled_receipts: number;
  safety_stock: number;
  net: number;
  planned_qty: number;
  need_date: string | null;
  release_date: string | null;
  action: "buy" | "make" | "none";
  late: boolean;
  sources: string[];
};

export const MRP_ASSUMPTIONS = [
  "Lot-for-lot: each planned order covers exactly the net requirement",
  "Available stock = quality-released, unreserved stock; quarantine, hold and rejected lots are excluded",
  "Scheduled receipts = open PO quantity still due + open work-order output still due",
  "Safety stock is kept on top of all requirements",
  "BOM quantities include scrap and are converted to each component's base unit",
  "A component is needed on its parent order's release date; release date = need date − lead time",
];

const r4 = (n: number) => Math.round(n * 10000) / 10000;

export function addDays(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Low-level code: the deepest level at which an item appears in any BOM (finished goods = 0). */
export function lowLevelCodes(items: MrpItem[], boms: MrpBom[]) {
  const children = new Map(boms.map((b) => [b.item_id, b.components.map((c) => c.component_id)]));
  const level = new Map<number, number>(items.map((i) => [i.id, 0]));
  const visit = (id: number, depth: number, path: Set<number>) => {
    if (path.has(id)) throw new Error(`BOM cycle at item ${id}`);
    if ((level.get(id) ?? 0) < depth) level.set(id, depth);
    const next = new Set(path).add(id);
    for (const c of children.get(id) ?? []) visit(c, depth + 1, next);
  };
  for (const i of items) visit(i.id, 0, new Set());
  return level;
}

export function runMrp(input: { items: MrpItem[]; boms: MrpBom[]; demand: MrpDemand[]; today: string }): MrpRow[] {
  const { items, boms, today } = input;
  const levels = lowLevelCodes(items, boms);
  const bomOf = new Map(boms.map((b) => [b.item_id, b]));
  const demand = new Map<number, MrpDemand[]>();
  for (const d of input.demand) demand.set(d.item_id, [...(demand.get(d.item_id) ?? []), d]);

  const ordered = [...items].sort((a, b) => (levels.get(a.id)! - levels.get(b.id)!) || a.sku.localeCompare(b.sku));
  const rows: MrpRow[] = [];
  for (const item of ordered) {
    const ds = demand.get(item.id) ?? [];
    const gross = r4(ds.reduce((s, d) => s + d.qty, 0));
    const net = Math.max(0, r4(gross + item.safety_stock - item.available - item.scheduled_receipts));
    const planned = item.discrete ? Math.ceil(net) : net;
    const needDate = ds.length ? ds.map((d) => d.due_date).sort()[0] : null;
    const releaseDate = needDate ? addDays(needDate, -item.lead_time_days) : null;
    const bom = bomOf.get(item.id);
    const action: MrpRow["action"] = planned <= 0 ? "none" : bom ? "make" : "buy";
    rows.push({
      item_id: item.id,
      sku: item.sku,
      kind: item.kind,
      level: levels.get(item.id)!,
      gross,
      available: item.available,
      scheduled_receipts: item.scheduled_receipts,
      safety_stock: item.safety_stock,
      net,
      planned_qty: planned,
      need_date: needDate,
      release_date: releaseDate,
      action,
      late: !!releaseDate && planned > 0 && releaseDate < today,
      sources: [...new Set(ds.map((d) => d.source))],
    });
    // a planned make order creates dependent demand on its components
    if (action === "make" && bom) {
      for (const c of bom.components) {
        const list = demand.get(c.component_id) ?? [];
        list.push({ item_id: c.component_id, qty: r4(planned * c.per_unit), due_date: releaseDate ?? today, source: `planned ${item.sku}` });
        demand.set(c.component_id, list);
      }
    }
  }
  return rows;
}
