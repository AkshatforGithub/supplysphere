import { requireRole, type User } from "./access";
import { one, q } from "./db";

const ANALYTICS_ROLES = ["exec", "finance", "procurement", "planner", "quality", "warehouse"] as const;
const REAL = (alias: string) => `${alias}.sku NOT LIKE 'T-%' AND ${alias}.sku NOT LIKE 'TF-%'`;

/** On-time delivery (receipt date vs promised date), average delay, quality reject rate and spend per supplier. */
export async function supplierPerformance(user: User, days = 120) {
  requireRole(user, ...ANALYTICS_ROLES);
  return q(
    `WITH r AS (
       SELECT p.supplier_id, g.id AS gr_id, g.received_at::date AS received, coalesce(p.promised_date, p.expected_date) AS promised,
              gl.lot_id, gl.qty * pl.unit_price_cents AS cents
       FROM goods_receipts g JOIN purchase_orders p ON p.id = g.po_id JOIN gr_lines gl ON gl.gr_id = g.id JOIN po_lines pl ON pl.id = gl.po_line_id
       WHERE g.received_at > now() - make_interval(days => $1)
     )
     SELECT s.id, s.code, s.name,
       count(DISTINCT r.gr_id)::int AS receipts,
       round(100.0 * count(DISTINCT r.gr_id) FILTER (WHERE r.received <= r.promised) / nullif(count(DISTINCT r.gr_id), 0), 1)::float AS on_time_pct,
       round(avg(greatest(r.received - r.promised, 0)), 1)::float AS avg_days_late,
       count(DISTINCT qi.lot_id) FILTER (WHERE qi.status IN ('pass','fail','hold'))::int AS lots_inspected,
       round(100.0 * count(DISTINCT qi.lot_id) FILTER (WHERE qi.status = 'fail') / nullif(count(DISTINCT qi.lot_id) FILTER (WHERE qi.status IN ('pass','fail','hold')), 0), 1)::float AS reject_pct,
       coalesce((SELECT round(sum(r2.cents)) FROM r r2 WHERE r2.supplier_id = s.id), 0)::bigint AS spend_cents,
       (SELECT count(*)::int FROM purchase_orders p2 WHERE p2.supplier_id = s.id AND p2.promised_date < current_date
          AND p2.status IN ('sent','acknowledged','partially_received')) AS overdue_pos
     FROM suppliers s LEFT JOIN r ON r.supplier_id = s.id LEFT JOIN quality_inspections qi ON qi.lot_id = r.lot_id
     GROUP BY s.id ORDER BY s.code`,
    [days]);
}

/** Stock on hand by lot age, valued at standard cost, plus lots expiring within 30 days. */
export async function inventoryAging(user: User) {
  requireRole(user, ...ANALYTICS_ROLES);
  const rows = await q<{ bucket: string; qty_lines: number; value_cents: number }>(
    `SELECT CASE WHEN age <= 30 THEN '0-30 days' WHEN age <= 60 THEN '31-60 days' WHEN age <= 90 THEN '61-90 days' ELSE '90+ days' END AS bucket,
       count(*)::int AS qty_lines, round(sum(value))::bigint AS value_cents
     FROM (SELECT current_date - l.created_at::date AS age, b.on_hand * i.std_cost_cents AS value
           FROM stock_balances b JOIN lots l ON l.id = b.lot_id JOIN items i ON i.id = b.item_id WHERE b.on_hand > 0 AND ${REAL("i")}) x
     GROUP BY bucket ORDER BY min(age)`);
  const items = await q(
    `SELECT i.sku, i.name, l.lot_no, l.status, b.on_hand, current_date - l.created_at::date AS age_days, l.expiry,
       round(b.on_hand * i.std_cost_cents)::bigint AS value_cents
     FROM stock_balances b JOIN lots l ON l.id = b.lot_id JOIN items i ON i.id = b.item_id
     WHERE b.on_hand > 0 AND ${REAL("i")} ORDER BY age_days DESC`);
  const expiring = await q(
    `SELECT i.sku, l.lot_no, l.expiry, sum(b.on_hand)::float AS on_hand FROM lots l JOIN items i ON i.id = l.item_id JOIN stock_balances b ON b.lot_id = l.id
     WHERE l.expiry IS NOT NULL AND l.expiry <= current_date + 30 AND b.on_hand > 0 GROUP BY i.sku, l.lot_no, l.expiry ORDER BY l.expiry`);
  return { buckets: rows, lots: items, expiring_30d: expiring };
}

/** Good vs scrap per finished/semi item over the last 90 days. */
export async function productionYield(user: User) {
  requireRole(user, ...ANALYTICS_ROLES);
  return q(
    `SELECT i.sku, i.name, count(DISTINCT w.id)::int AS work_orders, sum(pb.qty_good)::float AS good, sum(pb.qty_scrap)::float AS scrap,
       round(100.0 * sum(pb.qty_good) / nullif(sum(pb.qty_good + pb.qty_scrap), 0), 1)::float AS yield_pct
     FROM production_batches pb JOIN work_orders w ON w.id = pb.work_order_id JOIN items i ON i.id = w.item_id
     WHERE pb.at > now() - interval '90 days' AND ${REAL("i")}
     GROUP BY i.id ORDER BY i.sku`);
}

/** Dispatch on-time rate, average order-to-ship time and late open dispatches. */
export async function orderFulfillment(user: User) {
  requireRole(user, ...ANALYTICS_ROLES);
  const summary = await one(
    `SELECT count(*) FILTER (WHERE status = 'shipped')::int AS shipped,
       round(100.0 * count(*) FILTER (WHERE status = 'shipped' AND shipped_at::date <= due_date) / nullif(count(*) FILTER (WHERE status = 'shipped'), 0), 1)::float AS on_time_pct,
       round(avg(extract(epoch FROM shipped_at - created_at) / 86400) FILTER (WHERE status = 'shipped'), 1)::float AS avg_days_to_ship,
       count(*) FILTER (WHERE status IN ('draft','labelled') AND due_date < current_date)::int AS late_open
     FROM dispatches WHERE created_at > now() - interval '90 days'`);
  const byCustomer = await q(
    `SELECT customer, count(*)::int AS dispatches, sum((SELECT sum(qty) FROM dispatch_lines dl WHERE dl.dispatch_id = d.id))::float AS units,
       round(100.0 * count(*) FILTER (WHERE shipped_at::date <= due_date) / nullif(count(*), 0), 1)::float AS on_time_pct
     FROM dispatches d WHERE status = 'shipped' GROUP BY customer ORDER BY units DESC`);
  return { summary, by_customer: byCustomer };
}

/** Downtime minutes and availability per work center over the last 30 days. */
export async function downtime(user: User) {
  requireRole(user, ...ANALYTICS_ROLES);
  return q(
    `SELECT wc.code, wc.name, count(d.id)::int AS events, coalesce(sum(d.minutes), 0)::int AS minutes,
       round(100 - 100.0 * coalesce(sum(d.minutes), 0) / (wc.capacity_hours_per_day * 60 * 30 * 5 / 7), 1)::float AS availability_pct,
       (SELECT json_agg(json_build_object('reason', reason, 'minutes', m) ORDER BY m DESC) FROM
          (SELECT reason, sum(minutes)::int AS m FROM downtime_events d2 WHERE d2.work_center_id = wc.id AND d2.started_at > now() - interval '30 days'
           GROUP BY reason ORDER BY m DESC LIMIT 3) t) AS top_reasons
     FROM work_centers wc LEFT JOIN downtime_events d ON d.work_center_id = wc.id AND d.started_at > now() - interval '30 days'
     GROUP BY wc.id ORDER BY wc.code`);
}

/** Headline numbers for the executive dashboard. */
export async function kpis(user: User) {
  requireRole(user, ...ANALYTICS_ROLES);
  return one(
    `SELECT
       (SELECT coalesce(sum(total_cents), 0) FROM purchase_orders WHERE status IN ('approved','sent','acknowledged','partially_received'))::bigint AS open_po_cents,
       (SELECT count(*) FROM purchase_orders WHERE status = 'pending_approval')::int AS pos_awaiting_approval,
       (SELECT count(*) FROM purchase_orders WHERE promised_date < current_date AND status IN ('sent','acknowledged','partially_received'))::int AS overdue_pos,
       (SELECT coalesce(round(sum(b.on_hand * i.std_cost_cents)), 0) FROM stock_balances b JOIN items i ON i.id = b.item_id WHERE ${REAL("i")})::bigint AS inventory_cents,
       (SELECT count(*) FROM work_orders WHERE status IN ('planned','released','in_progress'))::int AS open_work_orders,
       (SELECT count(*) FROM work_orders WHERE status IN ('planned','released','in_progress') AND due_date < current_date)::int AS late_work_orders,
       (SELECT count(*) FROM lots WHERE status = 'on_hold')::int AS lots_on_hold,
       (SELECT count(*) FROM quality_inspections WHERE status = 'pending')::int AS pending_inspections,
       (SELECT count(*) FROM stock_adjustments WHERE status = 'pending')::int AS pending_adjustments,
       (SELECT round(100.0 * count(*) FILTER (WHERE shipped_at::date <= due_date) / nullif(count(*), 0), 1) FROM dispatches
          WHERE status = 'shipped' AND shipped_at > now() - interval '90 days')::float AS on_time_delivery_pct,
       (SELECT round(100.0 * sum(qty_good) / nullif(sum(qty_good + qty_scrap), 0), 1) FROM production_batches WHERE at > now() - interval '90 days')::float AS yield_pct`);
}

export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]);
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n") + "\n";
}
