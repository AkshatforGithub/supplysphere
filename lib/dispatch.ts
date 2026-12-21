import { z } from "zod";
import { audit, requireRole, requireStaff, requireWarehouse, type User } from "./access";
import { nextNo, one, q, tx, type Db } from "./db";
import { badRequest, conflict, notFound } from "./errors";
import { createLabel, quote, type ShippingService } from "./integrations/shipping";
import { round4 } from "./num";
import { move } from "./stock";

export const dispatchInput = z.object({
  customer: z.string().trim().min(2).max(120),
  address: z.string().trim().min(2).max(200),
  due_date: z.iso.date(),
  lines: z.array(z.object({ balance_id: z.number().int().positive(), qty: z.number().positive() })).min(1).max(30),
});

export async function listDispatches(user: User, status?: string) {
  requireStaff(user);
  return q(
    `SELECT d.*, u.name AS created_by_name,
       (d.status = 'shipped' AND d.shipped_at::date <= d.due_date) AS on_time,
       (SELECT json_agg(json_build_object('sku', i.sku, 'lot_no', l.lot_no, 'lot_status', l.status, 'qty', dl.qty) ORDER BY dl.id)
          FROM dispatch_lines dl JOIN items i ON i.id = dl.item_id JOIN lots l ON l.id = dl.lot_id WHERE dl.dispatch_id = d.id) AS lines
     FROM dispatches d LEFT JOIN users u ON u.id = d.created_by
     WHERE ($1::text[] IS NULL OR d.status = ANY($1)) ORDER BY d.created_at DESC LIMIT 200`,
    [status ? status.split(",") : null]);
}

export async function getDispatch(user: User, id: number, db?: Db) {
  requireStaff(user);
  const d = await one<Record<string, unknown>>("SELECT * FROM dispatches WHERE id = $1", [id], db);
  if (!d) throw notFound("Dispatch");
  const lines = await q(
    `SELECT dl.*, i.sku, i.name AS item_name, i.weight_kg, l.lot_no, l.status AS lot_status, bn.code AS bin_code
     FROM dispatch_lines dl JOIN items i ON i.id = dl.item_id JOIN lots l ON l.id = dl.lot_id
     JOIN stock_balances b ON b.id = dl.balance_id JOIN bins bn ON bn.id = b.bin_id WHERE dl.dispatch_id = $1 ORDER BY dl.id`, [id], db);
  const weight = round4(lines.reduce((s, l) => s + Number((l as { qty: number }).qty) * Number((l as { weight_kg: number }).weight_kg), 0));
  return { ...d, lines, weight_kg: weight, quotes: weight > 0 ? [quote(weight, "road"), quote(weight, "express")] : [] };
}

type LineRow = { balance_id: number; qty: number; on_hand: number; reserved: number; lot_no: string; lot_status: string; kind: string; warehouse_id: number; item_id: number; lot_id: number };

async function checkLines(c: Db, user: User, lines: { balance_id: number; qty: number }[], lock: boolean) {
  const rows = await q<LineRow>(
    `SELECT b.id AS balance_id, b.on_hand, b.reserved, b.item_id, b.lot_id, l.lot_no, l.status AS lot_status, i.kind, bn.warehouse_id
     FROM stock_balances b JOIN lots l ON l.id = b.lot_id JOIN items i ON i.id = b.item_id JOIN bins bn ON bn.id = b.bin_id
     WHERE b.id = ANY($1) ORDER BY b.id ${lock ? "FOR UPDATE OF b" : ""}`,
    [lines.map((l) => l.balance_id)], c);
  const problems: string[] = [];
  for (const l of lines) {
    const r = rows.find((x) => x.balance_id === l.balance_id);
    if (!r) {
      problems.push(`Stock line ${l.balance_id} does not exist`);
      continue;
    }
    requireWarehouse(user, r.warehouse_id);
    if (r.kind !== "finished") problems.push(`${r.lot_no} is not a finished good`);
    if (r.lot_status !== "released") problems.push(`${r.lot_no} is ${r.lot_status.replace("_", " ")}; only quality-released lots can ship`);
    const needed = round4(lines.filter((x) => x.balance_id === l.balance_id).reduce((s, x) => s + x.qty, 0));
    if (needed > round4(r.on_hand - r.reserved)) problems.push(`${r.lot_no}: only ${round4(r.on_hand - r.reserved)} available, ${needed} requested`);
  }
  return { rows, problems: [...new Set(problems)] };
}

export async function createDispatch(user: User, input: z.infer<typeof dispatchInput>) {
  requireRole(user, "warehouse");
  return tx(async (c) => {
    const { rows, problems } = await checkLines(c, user, input.lines, false);
    if (problems.length) throw conflict("Some lines cannot be dispatched", { code: "dispatch_blocked", problems });
    const no = await nextNo(c, "DSP");
    const d = await one<{ id: number }>(
      "INSERT INTO dispatches (dispatch_no, customer, address, due_date, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id",
      [no, input.customer, input.address, input.due_date, user.id], c);
    for (const l of input.lines) {
      const r = rows.find((x) => x.balance_id === l.balance_id)!;
      await c.query("INSERT INTO dispatch_lines (dispatch_id, balance_id, lot_id, item_id, qty) VALUES ($1,$2,$3,$4,$5)", [d!.id, l.balance_id, r.lot_id, r.item_id, l.qty]);
    }
    await audit(c, user, "create", "dispatch", d!.id, { dispatch_no: no, customer: input.customer });
    return getDispatch(user, d!.id, c);
  });
}

/** label: book with the shipping sandbox. ship: deduct stock (re-checking lot status) and mark shipped. */
export async function dispatchAction(user: User, id: number, action: string, service: ShippingService = "road") {
  requireRole(user, "warehouse");
  await tx(async (c) => {
    const d = await one<{ id: number; dispatch_no: string; status: string }>("SELECT * FROM dispatches WHERE id = $1 FOR UPDATE", [id], c);
    if (!d) throw notFound("Dispatch");
    const lines = await q<{ balance_id: number; qty: number; weight_kg: number }>(
      "SELECT dl.balance_id, dl.qty, i.weight_kg FROM dispatch_lines dl JOIN items i ON i.id = dl.item_id WHERE dl.dispatch_id = $1", [id], c);
    if (action === "label") {
      if (d.status !== "draft") throw conflict(`${d.dispatch_no} is ${d.status}`);
      const weight = lines.reduce((s, l) => s + l.qty * l.weight_kg, 0);
      const label = createLabel(d.dispatch_no, weight, service);
      await c.query(
        `INSERT INTO integration_events (kind, key, ref_id, status, attempts, response) VALUES ('shipping_label', $1, $2, 'done', 1, $3)
         ON CONFLICT (key) DO NOTHING`, [`shipping_label:${id}`, id, JSON.stringify(label)]);
      await c.query("UPDATE dispatches SET status = 'labelled', carrier = $2, service = $3, rate_cents = $4, tracking_no = $5 WHERE id = $1",
        [id, label.carrier, label.service, label.rate_cents, label.tracking_no]);
      await audit(c, user, "label", "dispatch", id, { tracking_no: label.tracking_no, rate_cents: label.rate_cents });
    } else if (action === "ship") {
      if (d.status !== "labelled") throw conflict(`${d.dispatch_no} needs a shipping label first`);
      const { problems } = await checkLines(c, user, lines, true);
      if (problems.length) throw conflict("Cannot ship", { code: "dispatch_blocked", problems });
      for (const l of lines) {
        await move(c, { balanceId: l.balance_id, qty: -l.qty, reason: "dispatch", refType: "dispatch", refId: id, userId: user.id });
      }
      await c.query("UPDATE dispatches SET status = 'shipped', shipped_at = now() WHERE id = $1", [id]);
      await audit(c, user, "ship", "dispatch", id, { dispatch_no: d.dispatch_no });
    } else if (action === "cancel") {
      if (!["draft", "labelled"].includes(d.status)) throw conflict(`${d.dispatch_no} is ${d.status}`);
      await c.query("UPDATE dispatches SET status = 'cancelled' WHERE id = $1", [id]);
      await audit(c, user, "cancel", "dispatch", id, {});
    } else {
      throw badRequest("Unknown action");
    }
  });
  return getDispatch(user, id);
}
