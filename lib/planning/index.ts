import { requireRole, requireStaff, type User } from "../access";
import { pool, q } from "../db";
import { createPO, poInput } from "../procurement";
import { factorFor, loadUnits } from "../units";
import { capacityLoad, movingAverage, reorderReport } from "./forecast";
import { addDays, MRP_ASSUMPTIONS, runMrp, type MrpBom, type MrpDemand, type MrpItem } from "./mrp";

const REAL_ITEMS = "i.sku NOT LIKE 'T-%' AND i.sku NOT LIKE 'TF-%'";
const today = () => new Date().toISOString().slice(0, 10);

/** Read everything MRP needs from the database. */
export async function loadMrpInputs() {
  const [items, bomLines, demandPlan, plannedWos, { convs }] = await Promise.all([
    q<MrpItem & { base_unit: string }>(
      `SELECT i.id, i.sku, i.kind, i.base_unit, u.discrete, i.lead_time_days, i.safety_stock::float AS safety_stock,
         coalesce((SELECT sum(b.on_hand - b.reserved) FROM stock_balances b JOIN lots l ON l.id = b.lot_id
                   WHERE b.item_id = i.id AND l.status = 'released'), 0)::float AS available,
         (coalesce((SELECT sum(pl.qty - pl.received_qty) FROM po_lines pl JOIN purchase_orders p ON p.id = pl.po_id
                    WHERE pl.item_id = i.id AND p.status IN ('approved','sent','acknowledged','partially_received')), 0)
          + coalesce((SELECT sum(w.qty - coalesce((SELECT sum(qty_good + qty_scrap) FROM production_batches pb WHERE pb.work_order_id = w.id), 0))
                      FROM work_orders w WHERE w.item_id = i.id AND w.status IN ('planned','released','in_progress')), 0))::float AS scheduled_receipts
       FROM items i JOIN units u ON u.code = i.base_unit WHERE ${REAL_ITEMS} ORDER BY i.id`),
    q<{ item_id: number; output_qty: number; component_id: number; qty: number; unit: string; scrap_pct: number; comp_base: string }>(
      `SELECT b.item_id, b.output_qty, l.component_id, l.qty, l.unit, l.scrap_pct, c.base_unit AS comp_base
       FROM boms b JOIN bom_lines l ON l.bom_id = b.id JOIN items c ON c.id = l.component_id WHERE b.status = 'active'`),
    q<{ item_id: number; due_date: string; qty: number; note: string | null }>("SELECT item_id, due_date, qty::float AS qty, note FROM demand_plan"),
    // planned (not yet released) orders still need their material: it is not reserved yet
    q<{ id: number; wo_no: string; item_id: number; qty: number; due_date: string; lead: number; bom_id: number }>(
      `SELECT w.id, w.wo_no, w.item_id, w.qty::float AS qty, w.due_date, i.lead_time_days AS lead, w.bom_id
       FROM work_orders w JOIN items i ON i.id = w.item_id WHERE w.status = 'planned'`),
    loadUnits(),
  ]);

  const perUnit = (l: (typeof bomLines)[number]) =>
    (l.qty * (1 + l.scrap_pct / 100) * (factorFor(l.component_id, l.unit, l.comp_base, convs) ?? NaN)) / l.output_qty;
  const bomMap = new Map<number, MrpBom>();
  for (const l of bomLines) {
    const b = bomMap.get(l.item_id) ?? { item_id: l.item_id, components: [] };
    b.components.push({ component_id: l.component_id, per_unit: perUnit(l) });
    bomMap.set(l.item_id, b);
  }

  const demand: MrpDemand[] = demandPlan.map((d) => ({ item_id: d.item_id, due_date: d.due_date, qty: d.qty, source: d.note ?? "demand plan" }));
  if (plannedWos.length) {
    const lines = await q<{ bom_id: number; output_qty: number; component_id: number; qty: number; unit: string; scrap_pct: number; comp_base: string; item_id: number }>(
      `SELECT l.bom_id, b.output_qty, b.item_id, l.component_id, l.qty, l.unit, l.scrap_pct, c.base_unit AS comp_base
       FROM bom_lines l JOIN boms b ON b.id = l.bom_id JOIN items c ON c.id = l.component_id WHERE l.bom_id = ANY($1)`,
      [plannedWos.map((w) => w.bom_id)]);
    for (const w of plannedWos) {
      for (const l of lines.filter((x) => x.bom_id === w.bom_id)) {
        demand.push({ item_id: l.component_id, qty: Math.round(w.qty * perUnit(l) * 10000) / 10000, due_date: addDays(w.due_date, -w.lead), source: w.wo_no });
      }
    }
  }
  return { items: items.map((i) => ({ ...i, safety_stock: Number(i.safety_stock) })), boms: [...bomMap.values()], demand, today: today() };
}

export async function mrpReport(user: User) {
  requireStaff(user);
  const input = await loadMrpInputs();
  const started = performance.now();
  const rows = runMrp(input);
  return { generated_at: new Date().toISOString(), took_ms: Math.round((performance.now() - started) * 100) / 100, assumptions: MRP_ASSUMPTIONS, rows };
}

export async function shortageReport(user: User) {
  const { rows } = await mrpReport(user);
  const soon = addDays(today(), 7);
  return rows
    .filter((r) => r.planned_qty > 0)
    .map((r) => ({ ...r, urgency: r.late ? "late" : r.release_date && r.release_date <= soon ? "this week" : "planned" }))
    .sort((a, b) => (a.release_date ?? "").localeCompare(b.release_date ?? ""));
}

export async function reorder(user: User) {
  requireStaff(user);
  const rows = await q<{ item_id: number; sku: string; usage: number; lead_time_days: number; safety_stock: number; reorder_point: number; available: number; on_order: number }>(
    `SELECT i.id AS item_id, i.sku, i.lead_time_days, i.safety_stock::float, i.reorder_point::float,
       coalesce((SELECT -sum(sl.qty_delta) FROM stock_ledger sl WHERE sl.item_id = i.id AND sl.reason IN ('issue','dispatch')
                 AND sl.at > now() - interval '60 days'), 0)::float AS usage,
       coalesce((SELECT sum(b.on_hand - b.reserved) FROM stock_balances b JOIN lots l ON l.id = b.lot_id WHERE b.item_id = i.id AND l.status = 'released'), 0)::float AS available,
       coalesce((SELECT sum(pl.qty - pl.received_qty) FROM po_lines pl JOIN purchase_orders p ON p.id = pl.po_id
                 WHERE pl.item_id = i.id AND p.status IN ('approved','sent','acknowledged','partially_received')), 0)::float AS on_order
     FROM items i WHERE i.kind = 'raw' AND ${REAL_ITEMS} ORDER BY i.sku`);
  return {
    assumptions: ["Usage = issues and dispatches over the last 60 days", "Reorder point = average daily usage × lead time + safety stock", "Order up to the reorder point plus 14 days of usage"],
    rows: reorderReport(rows.map((r) => ({ ...r, usage_last_period: r.usage, period_days: 60, current_reorder_point: r.reorder_point }))),
  };
}

export async function forecast(user: User, weeks = 8) {
  requireStaff(user);
  const rows = await q<{ item_id: number; sku: string; wk: number; qty: number }>(
    `SELECT i.id AS item_id, i.sku, floor(extract(epoch FROM (now() - d.shipped_at)) / 604800)::int AS wk, sum(dl.qty)::float AS qty
     FROM dispatch_lines dl JOIN dispatches d ON d.id = dl.dispatch_id JOIN items i ON i.id = dl.item_id
     WHERE d.status = 'shipped' AND d.shipped_at > now() - make_interval(weeks => $1) AND ${REAL_ITEMS}
     GROUP BY i.id, i.sku, wk`, [weeks]);
  const items = await q<{ id: number; sku: string }>(`SELECT id, sku FROM items i WHERE kind = 'finished' AND ${REAL_ITEMS} ORDER BY sku`);
  return items.map((it) => {
    // oldest week first; wk 0 = the last 7 days
    const series = Array.from({ length: weeks }, (_, i) => rows.find((r) => r.item_id === it.id && r.wk === weeks - 1 - i)?.qty ?? 0);
    return { item_id: it.id, sku: it.sku, history: series, ...movingAverage(series, 4, 4) };
  });
}

export async function capacity(user: User) {
  requireStaff(user);
  const [centers, orders] = await Promise.all([
    q<{ id: number; code: string; capacity_hours_per_day: number }>("SELECT id, code, capacity_hours_per_day::float FROM work_centers ORDER BY id"),
    q<{ work_center_id: number; hours: number; due_date: string }>(
      `SELECT b.work_center_id, w.due_date,
         ((w.qty - coalesce((SELECT sum(qty_good + qty_scrap) FROM production_batches pb WHERE pb.work_order_id = w.id), 0)) * b.hours_per_unit / b.output_qty)::float AS hours
       FROM work_orders w JOIN boms b ON b.id = w.bom_id WHERE w.status IN ('planned','released','in_progress')`),
  ]);
  const now = new Date();
  const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - ((now.getUTCDay() + 6) % 7)));
  const weekStarts = Array.from({ length: 4 }, (_, i) => addDays(monday.toISOString().slice(0, 10), i * 7));
  return { assumptions: ["5 working days per week", "Past-due work counts in the current week", "Hours = remaining quantity × BOM hours per unit"], centers: capacityLoad(centers, orders, weekStarts) };
}

/** Turn MRP "buy" lines into submitted POs, one per cheapest supplier. */
export async function raisePurchaseRequests(user: User, itemIds: number[]) {
  requireRole(user, "planner");
  const { rows } = await mrpReport(user);
  const buys = rows.filter((r) => r.action === "buy" && itemIds.includes(r.item_id));
  const offers = await q<{ item_id: number; supplier_id: number; price_cents: number; lead_time_days: number }>(
    "SELECT DISTINCT ON (si.item_id) si.item_id, si.supplier_id, si.price_cents, si.lead_time_days FROM supplier_items si JOIN suppliers s ON s.id = si.supplier_id WHERE s.active AND si.item_id = ANY($1) ORDER BY si.item_id, si.price_cents",
    [buys.map((b) => b.item_id)], pool);
  const bySupplier = new Map<number, { item_id: number; qty: number; need: string | null }[]>();
  for (const b of buys) {
    const o = offers.find((x) => x.item_id === b.item_id);
    if (!o) continue;
    bySupplier.set(o.supplier_id, [...(bySupplier.get(o.supplier_id) ?? []), { item_id: b.item_id, qty: b.planned_qty, need: b.need_date }]);
  }
  const created = [];
  for (const [supplier_id, lines] of bySupplier) {
    const need = lines.map((l) => l.need).filter(Boolean).sort()[0] ?? undefined;
    created.push(await createPO(user, poInput.parse({ supplier_id, submit: true, expected_date: need ?? undefined, note: "Raised from MRP", lines: lines.map((l) => ({ item_id: l.item_id, qty: l.qty })) })));
  }
  return created;
}
