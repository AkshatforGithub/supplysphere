import { audit, requireRole, type User } from "./access";
import { q, tx } from "./db";
import { badRequest } from "./errors";
import { sendPO } from "./procurement";

type Check = { id: string; title: string; severity: "ok" | "warn" | "critical"; count: number; hint: string; rows: Record<string, unknown>[] };

const sev = (n: number, level: "warn" | "critical"): Check["severity"] => (n === 0 ? "ok" : level);

/**
 * Incident checks: each one is a query that should return nothing on a healthy plant.
 * Covers the incident playbook: stock mismatch, failed/stuck work orders, incorrect BOMs,
 * supplier delays, duplicate receipts and integration (queue) backlog.
 */
export async function runChecks(user: User): Promise<{ checked_at: string; healthy: boolean; checks: Check[] }> {
  requireRole(user, "exec", "finance", "planner", "procurement", "quality", "warehouse");
  const [mismatch, drift, dupes, stuck, bom, delays, backlog, quality] = await Promise.all([
    q(`SELECT b.id AS balance_id, i.sku, l.lot_no, b.on_hand, coalesce(s.qty, 0)::float AS ledger_on_hand, b.reserved, coalesce(s.res, 0)::float AS ledger_reserved
       FROM stock_balances b JOIN items i ON i.id = b.item_id JOIN lots l ON l.id = b.lot_id
       LEFT JOIN (SELECT balance_id, sum(qty_delta) AS qty, sum(reserved_delta) AS res FROM stock_ledger GROUP BY balance_id) s ON s.balance_id = b.id
       WHERE b.on_hand <> coalesce(s.qty, 0) OR b.reserved <> coalesce(s.res, 0)`),
    q(`SELECT b.id AS balance_id, i.sku, l.lot_no, b.reserved, coalesce(r.active, 0)::float AS active_reservations
       FROM stock_balances b JOIN items i ON i.id = b.item_id JOIN lots l ON l.id = b.lot_id
       LEFT JOIN (SELECT balance_id, sum(qty - consumed_qty) AS active FROM reservations WHERE status = 'active' GROUP BY balance_id) r ON r.balance_id = b.id
       WHERE b.reserved <> coalesce(r.active, 0)`),
    q(`SELECT 'repeated request' AS kind, key, count(*)::int AS attempts, max(at) AS last_at FROM duplicate_attempts
       WHERE at > now() - interval '7 days' GROUP BY key
       UNION ALL
       SELECT 'same line, same qty within 15 min' AS kind, p.po_no || ' / ' || i.sku AS key, count(*)::int, max(g.received_at)
       FROM gr_lines a JOIN gr_lines b ON a.po_line_id = b.po_line_id AND a.id < b.id AND a.qty = b.qty
       JOIN goods_receipts g ON g.id = b.gr_id JOIN goods_receipts ga ON ga.id = a.gr_id
       JOIN po_lines pl ON pl.id = a.po_line_id JOIN purchase_orders p ON p.id = pl.po_id JOIN items i ON i.id = pl.item_id
       WHERE abs(extract(epoch FROM g.received_at - ga.received_at)) < 900 AND g.received_at > now() - interval '7 days'
       GROUP BY p.po_no, i.sku`),
    q(`SELECT w.id, w.wo_no, w.status, i.sku, coalesce(w.started_at, w.released_at) AS since,
         CASE WHEN w.status = 'in_progress' THEN 'in progress for over 3 days without output' ELSE 'released over 7 days ago, not started' END AS problem
       FROM work_orders w JOIN items i ON i.id = w.item_id
       WHERE (w.status = 'in_progress' AND w.started_at < now() - interval '3 days'
              AND NOT EXISTS (SELECT 1 FROM production_batches pb WHERE pb.work_order_id = w.id))
          OR (w.status = 'released' AND w.released_at < now() - interval '7 days')
          OR (w.status IN ('planned','released','in_progress') AND w.due_date < current_date)`),
    q(`SELECT w.wo_no AS ref, 'open order pinned to a retired BOM version' AS problem FROM work_orders w JOIN boms b ON b.id = w.bom_id
       WHERE b.status = 'retired' AND w.status IN ('planned','released')
       UNION ALL
       SELECT p.sku || ' v' || b.version, 'component ' || c.sku || ' has no active BOM and is not purchasable'
       FROM boms b JOIN items p ON p.id = b.item_id JOIN bom_lines l ON l.bom_id = b.id JOIN items c ON c.id = l.component_id
       WHERE b.status = 'active' AND NOT EXISTS (SELECT 1 FROM boms cb WHERE cb.item_id = c.id AND cb.status = 'active')
         AND NOT EXISTS (SELECT 1 FROM supplier_items si WHERE si.item_id = c.id)`),
    q(`SELECT p.id, p.po_no, s.name AS supplier, p.status, p.promised_date, p.sent_at,
         CASE WHEN p.promised_date < current_date THEN 'past promised date' ELSE 'sent over 2 days ago, not acknowledged' END AS problem
       FROM purchase_orders p JOIN suppliers s ON s.id = p.supplier_id
       WHERE (p.promised_date < current_date AND p.status IN ('acknowledged','partially_received','sent'))
          OR (p.status = 'sent' AND p.sent_at < now() - interval '2 days')`),
    q(`SELECT e.id, e.kind, e.key, e.status, e.attempts, e.last_error, e.next_attempt_at, e.updated_at FROM integration_events e
       LEFT JOIN purchase_orders p ON e.kind = 'supplier_po' AND p.id = e.ref_id
       WHERE (e.status IN ('failed','dead') OR (e.status = 'pending' AND e.updated_at < now() - interval '5 minutes'))
         AND coalesce(p.status, '') <> 'cancelled' ORDER BY e.updated_at`),
    q(`SELECT l.lot_no, i.sku, l.status, l.created_at,
         CASE WHEN l.status = 'quarantine' THEN 'waiting for inspection over 3 days' ELSE 'on hold over 7 days' END AS problem
       FROM lots l JOIN items i ON i.id = l.item_id
       WHERE (l.status = 'quarantine' AND l.created_at < now() - interval '3 days')
          OR (l.status = 'on_hold' AND l.created_at < now() - interval '7 days')`),
  ]);
  const checks: Check[] = [
    { id: "stock_mismatch", title: "Stock balance differs from ledger", severity: sev(mismatch.length, "critical"), count: mismatch.length, rows: mismatch,
      hint: "Something changed a balance without a ledger row. The ledger is the record of truth: inspect recent writes, then reconcile." },
    { id: "reservation_drift", title: "Reserved qty differs from active reservations", severity: sev(drift.length, "critical"), count: drift.length, rows: drift,
      hint: "A reservation was released or consumed without updating the balance. Check the work orders on these lots." },
    { id: "duplicate_receipts", title: "Duplicate goods receipt attempts", severity: sev(dupes.length, "warn"), count: dupes.length, rows: dupes,
      hint: "Repeated requests were absorbed by the idempotency key. Same-qty receipts on one line minutes apart may be a double scan." },
    { id: "work_orders", title: "Stuck or late work orders", severity: sev(stuck.length, "warn"), count: stuck.length, rows: stuck,
      hint: "Check material issue and line status; cancel to free reservations if the order will not run." },
    { id: "bom", title: "BOM problems", severity: sev(bom.length, "warn"), count: bom.length, rows: bom,
      hint: "Activate a corrected BOM version or set up a supplier for the component." },
    { id: "supplier_delays", title: "Supplier delays", severity: sev(delays.length, "warn"), count: delays.length, rows: delays,
      hint: "Chase the supplier; MRP will show which work orders are affected." },
    { id: "integration_backlog", title: "Integration queue backlog", severity: sev(backlog.length, backlog.some((b) => b.status === "dead") ? "critical" : "warn"), count: backlog.length, rows: backlog,
      hint: "Supplier API calls failed or timed out. Fix the cause, then retry from here (sends are idempotent)." },
    { id: "quality", title: "Quality queue ageing", severity: sev(quality.length, "warn"), count: quality.length, rows: quality,
      hint: "Inspect or disposition these lots; they are blocking available stock." },
  ];
  return { checked_at: new Date().toISOString(), healthy: checks.every((c) => c.severity !== "critical"), checks };
}

/** Retry failed supplier sends. Dead events are revived once on explicit request. */
export async function retryIntegrations(user: User, eventIds?: number[]) {
  requireRole(user, "procurement", "exec");
  const events = await q<{ id: number; ref_id: number; key: string }>(
    `SELECT e.id, e.ref_id, e.key FROM integration_events e JOIN purchase_orders p ON p.id = e.ref_id
     WHERE e.kind = 'supplier_po' AND e.status IN ('failed','dead') AND p.status <> 'cancelled'
     AND ($1::int[] IS NULL OR e.id = ANY($1)) ORDER BY e.id`, [eventIds?.length ? eventIds : null]);
  const results: { event_id: number; key: string; result: string; error?: string }[] = [];
  for (const e of events) {
    await q("UPDATE integration_events SET status = 'failed', attempts = least(attempts, 4) WHERE id = $1 AND status = 'dead'", [e.id]);
    try {
      const r = (await sendPO(null, e.ref_id)) as { send_result: string; error?: string };
      results.push({ event_id: e.id, key: e.key, result: r.send_result, error: r.error });
    } catch (err) {
      // e.g. the PO was cancelled meanwhile: report it and keep going with the rest
      results.push({ event_id: e.id, key: e.key, result: "skipped", error: (err as Error).message });
    }
  }
  await tx((c) => audit(c, user, "retry", "integration_events", "batch", { results }));
  return results;
}

/**
 * Reconcile balances to the ledger (the ledger is the source of truth). Each corrected
 * balance is audited with before/after values.
 */
export async function reconcileStock(user: User) {
  requireRole(user, "exec", "finance");
  return tx(async (c) => {
    const fixed = await q<{ id: number; before_on_hand: number; after_on_hand: number; before_reserved: number; after_reserved: number }>(
      `WITH s AS (SELECT balance_id, sum(qty_delta) AS qty, sum(reserved_delta) AS res FROM stock_ledger GROUP BY balance_id),
            bad AS (SELECT b.id, b.on_hand, b.reserved, coalesce(s.qty, 0) AS qty, coalesce(s.res, 0) AS res
                    FROM stock_balances b LEFT JOIN s ON s.balance_id = b.id
                    WHERE b.on_hand <> coalesce(s.qty, 0) OR b.reserved <> coalesce(s.res, 0) FOR UPDATE OF b)
       UPDATE stock_balances b SET on_hand = bad.qty, reserved = bad.res FROM bad WHERE b.id = bad.id
       RETURNING b.id, bad.on_hand AS before_on_hand, bad.qty AS after_on_hand, bad.reserved AS before_reserved, bad.res AS after_reserved`, [], c);
    for (const f of fixed) await audit(c, user, "reconcile", "stock_balance", f.id, f);
    return { corrected: fixed };
  });
}

/** Controlled failure drills for incident practice (exec only). */
export async function drill(user: User, kind: string, opts: { supplier_id?: number } = {}) {
  requireRole(user, "exec");
  return tx(async (c) => {
    if (kind === "stock_mismatch") {
      // a "bad script" changes a balance directly, bypassing the ledger
      const r = await q<{ id: number }>("UPDATE stock_balances SET on_hand = on_hand + 7 WHERE id = (SELECT min(id) FROM stock_balances WHERE on_hand > 0) RETURNING id", [], c);
      await audit(c, user, "drill", "stock_mismatch", r[0]?.id ?? 0, { note: "balance changed without a ledger row" });
      return { drill: kind, balance_id: r[0]?.id };
    }
    if (kind === "supplier_outage") {
      const id = opts.supplier_id ?? 1;
      await c.query("UPDATE suppliers SET api_mode = 'slow' WHERE id = $1", [id]);
      await audit(c, user, "drill", "supplier_outage", id, { note: "supplier API now times out" });
      return { drill: kind, supplier_id: id };
    }
    throw badRequest("Unknown drill (stock_mismatch | supplier_outage)");
  });
}
