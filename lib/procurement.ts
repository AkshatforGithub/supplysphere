import { z } from "zod";
import { audit, requireRole, requireStaff, type User } from "./access";
import { nextNo, one, q, tx, type Db } from "./db";
import { badRequest, conflict, forbidden, notFound } from "./errors";
import { sendPurchaseOrder, SupplierApiError } from "./integrations/supplier";
import { round4 } from "./num";
import { loadUnits, toBase } from "./units";

export const MAX_SEND_ATTEMPTS = 5;

export const supplierInput = z.object({
  code: z.string().trim().regex(/^SUP-[A-Z0-9]{2,12}$/, "code looks like SUP-ACME"),
  name: z.string().trim().min(2).max(120),
  email: z.email(),
  country: z.string().trim().length(2).default("IN"),
  api_mode: z.enum(["ok", "flaky", "slow"]).default("ok"),
});

export async function listSuppliers(user: User) {
  requireStaff(user);
  return q(
    `SELECT s.*,
       (SELECT count(*)::int FROM purchase_orders p WHERE p.supplier_id = s.id AND p.status NOT IN ('received','cancelled','rejected','draft')) AS open_pos,
       (SELECT json_agg(json_build_object('item_id', si.item_id, 'sku', i.sku, 'price_cents', si.price_cents,
                                          'purchase_unit', si.purchase_unit, 'lead_time_days', si.lead_time_days) ORDER BY i.sku)
          FROM supplier_items si JOIN items i ON i.id = si.item_id WHERE si.supplier_id = s.id) AS catalog
     FROM suppliers s ORDER BY s.code`,
  );
}

export async function createSupplier(user: User, input: z.infer<typeof supplierInput>) {
  requireRole(user, "procurement");
  return tx(async (c) => {
    const s = await one("INSERT INTO suppliers (code, name, email, country, api_mode) VALUES ($1,$2,$3,$4,$5) RETURNING *",
      [input.code, input.name, input.email, input.country, input.api_mode], c);
    await audit(c, user, "create", "supplier", (s as { id: number }).id, input);
    return s;
  });
}

export async function updateSupplier(user: User, id: number, input: Partial<z.infer<typeof supplierInput>> & { active?: boolean }) {
  requireRole(user, "procurement");
  return tx(async (c) => {
    const s = await one(
      `UPDATE suppliers SET name = coalesce($2, name), email = coalesce($3, email), api_mode = coalesce($4, api_mode),
         active = coalesce($5, active) WHERE id = $1 RETURNING *`,
      [id, input.name ?? null, input.email ?? null, input.api_mode ?? null, input.active ?? null], c);
    if (!s) throw notFound("Supplier");
    await audit(c, user, "update", "supplier", id, input);
    return s;
  });
}

// ---------- purchase orders ----------

export const poInput = z.object({
  supplier_id: z.number().int().positive(),
  warehouse_id: z.number().int().positive().default(1),
  expected_date: z.iso.date().optional(),
  note: z.string().max(500).optional(),
  submit: z.boolean().default(false),
  lines: z
    .array(z.object({ item_id: z.number().int().positive(), qty: z.number().positive(), unit: z.string().optional() }))
    .min(1, "add at least one line")
    .max(50),
});

const PO_SELECT = `
  SELECT p.*, s.name AS supplier_name, s.code AS supplier_code, w.code AS warehouse_code,
    cu.name AS created_by_name, au.name AS approved_by_name,
    (p.promised_date IS NOT NULL AND p.promised_date < current_date AND p.status IN ('acknowledged','partially_received','sent')) AS overdue
  FROM purchase_orders p
  JOIN suppliers s ON s.id = p.supplier_id
  JOIN warehouses w ON w.id = p.warehouse_id
  JOIN users cu ON cu.id = p.created_by
  LEFT JOIN users au ON au.id = p.approved_by`;

/** Suppliers only see their own POs once they have been sent to them. */
function scope(user: User, params: unknown[]): string {
  if (user.role !== "supplier") return "";
  params.push(user.supplier_id);
  return ` AND p.supplier_id = $${params.length} AND p.status NOT IN ('draft','pending_approval','approved','rejected')`;
}

export async function listPOs(user: User, f: { status?: string; supplier_id?: number; limit: number; offset: number }) {
  const params: unknown[] = [];
  let where = "WHERE true" + scope(user, params);
  if (f.status) {
    params.push(f.status.split(","));
    where += ` AND p.status = ANY($${params.length})`;
  }
  if (f.supplier_id) {
    params.push(f.supplier_id);
    where += ` AND p.supplier_id = $${params.length}`;
  }
  params.push(f.limit, f.offset);
  return q(`${PO_SELECT} ${where} ORDER BY p.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
}

export async function getPO(user: User, id: number, db?: Db) {
  const params: unknown[] = [id];
  const po = await one<Record<string, unknown>>(`${PO_SELECT} WHERE p.id = $1 ${scope(user, params)}`, params, db);
  if (!po) throw notFound("Purchase order");
  const lines = await q(
    `SELECT l.*, i.sku, i.name AS item_name, i.base_unit, round(l.qty * l.unit_price_cents)::bigint AS line_cents
     FROM po_lines l JOIN items i ON i.id = l.item_id WHERE l.po_id = $1 ORDER BY l.id`,
    [id], db);
  const receipts = await q(
    `SELECT g.gr_no, g.received_at, u.name AS received_by, gl.qty, l.lot_no, l.status AS lot_status, i.sku
     FROM goods_receipts g JOIN gr_lines gl ON gl.gr_id = g.id JOIN lots l ON l.id = gl.lot_id
     JOIN items i ON i.id = l.item_id JOIN users u ON u.id = g.received_by
     WHERE g.po_id = $1 ORDER BY g.received_at`, [id], db);
  const integration = await one("SELECT status, attempts, last_error, response, next_attempt_at FROM integration_events WHERE key = $1",
    [`supplier_po:${id}`], db);
  return { ...po, lines, receipts, integration };
}

export async function createPO(user: User, input: z.infer<typeof poInput>) {
  requireRole(user, "procurement", "planner");
  return tx(async (c) => {
    const supplier = await one<{ id: number; active: boolean }>("SELECT id, active FROM suppliers WHERE id = $1", [input.supplier_id], c);
    if (!supplier) throw notFound("Supplier");
    if (!supplier.active) throw badRequest("Supplier is inactive");
    const { convs, units } = await loadUnits(c);
    let total = 0;
    const lines: { item_id: number; qty: number; price: number }[] = [];
    for (const l of input.lines) {
      const row = await one<{ id: number; base_unit: string; price_cents: number; purchase_unit: string }>(
        `SELECT i.id, i.base_unit, si.price_cents, si.purchase_unit FROM items i
         JOIN supplier_items si ON si.item_id = i.id AND si.supplier_id = $2 WHERE i.id = $1`,
        [l.item_id, input.supplier_id], c);
      if (!row) throw badRequest(`Supplier does not sell item ${l.item_id}`);
      let qty: number;
      try {
        qty = toBase(row, l.qty, l.unit ?? row.base_unit, convs, units);
      } catch (e) {
        throw badRequest((e as Error).message);
      }
      lines.push({ item_id: row.id, qty, price: row.price_cents });
      total += Math.round(qty * row.price_cents);
    }
    const poNo = await nextNo(c, "PO");
    const po = await one<{ id: number }>(
      `INSERT INTO purchase_orders (po_no, supplier_id, warehouse_id, status, total_cents, created_by, expected_date, note)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [poNo, input.supplier_id, input.warehouse_id, input.submit ? "pending_approval" : "draft", total, user.id,
       input.expected_date ?? null, input.note ?? null], c);
    for (const l of lines) {
      await c.query("INSERT INTO po_lines (po_id, item_id, qty, unit_price_cents) VALUES ($1,$2,$3,$4)", [po!.id, l.item_id, round4(l.qty), l.price]);
    }
    await audit(c, user, "create", "purchase_order", po!.id, { po_no: poNo, total_cents: total });
    return getPO(user, po!.id, c);
  });
}

type PoRow = { id: number; po_no: string; status: string; supplier_id: number; created_by: string; total_cents: number; version: number };

async function lockPO(c: Db, id: number, version?: number): Promise<PoRow> {
  const po = await one<PoRow>("SELECT * FROM purchase_orders WHERE id = $1 FOR UPDATE", [id], c);
  if (!po) throw notFound("Purchase order");
  if (version !== undefined && po.version !== version) {
    throw conflict("This purchase order was changed by someone else. Reload and try again.", { current_version: po.version });
  }
  return po;
}

function expectStatus(po: PoRow, ...allowed: string[]) {
  if (!allowed.includes(po.status)) throw conflict(`${po.po_no} is ${po.status}; this needs ${allowed.join(" or ")}`);
}

async function setStatus(c: Db, user: User, po: PoRow, status: string, extra = "", extraParams: unknown[] = [], detail?: unknown) {
  await c.query(`UPDATE purchase_orders SET status = $2, version = version + 1 ${extra} WHERE id = $1`, [po.id, status, ...extraParams]);
  await audit(c, user, status === po.status ? "update" : status, "purchase_order", po.id, { po_no: po.po_no, from: po.status, ...((detail as object) ?? {}) });
}

export async function poAction(
  user: User,
  id: number,
  action: string,
  input: { version?: number; promised_date?: string; reason?: string } = {},
) {
  if (action === "send") return sendPO(user, id, input.version);
  await tx(async (c) => {
    const po = await lockPO(c, id, input.version);
    switch (action) {
      case "submit":
        requireRole(user, "procurement", "planner");
        expectStatus(po, "draft");
        await setStatus(c, user, po, "pending_approval");
        break;
      case "approve": {
        requireRole(user, "procurement", "finance", "exec");
        expectStatus(po, "pending_approval");
        if (po.created_by === user.id) throw forbidden("You cannot approve a purchase order you raised");
        if (po.total_cents > user.approval_limit_cents) {
          throw forbidden(`Total ${(po.total_cents / 100).toFixed(2)} is above your approval limit of ${(user.approval_limit_cents / 100).toFixed(2)}`);
        }
        await setStatus(c, user, po, "approved", ", approved_by = $3, approved_at = now()", [user.id]);
        break;
      }
      case "reject":
        requireRole(user, "procurement", "finance", "exec");
        expectStatus(po, "pending_approval");
        await setStatus(c, user, po, "rejected", "", [], { reason: input.reason });
        break;
      case "ack": {
        requireRole(user, "supplier");
        if (po.supplier_id !== user.supplier_id) throw notFound("Purchase order");
        expectStatus(po, "sent", "acknowledged", "partially_received");
        const d = z.iso.date().safeParse(input.promised_date);
        if (!d.success) throw badRequest("promised_date (YYYY-MM-DD) is required");
        const next = po.status === "sent" ? "acknowledged" : po.status;
        await setStatus(c, user, po, next, ", promised_date = $3", [d.data], { promised_date: d.data });
        break;
      }
      case "cancel": {
        requireRole(user, "procurement");
        expectStatus(po, "draft", "pending_approval", "approved", "sent", "acknowledged");
        await setStatus(c, user, po, "cancelled", "", [], { reason: input.reason });
        break;
      }
      default:
        throw notFound("Action");
    }
  });
  return getPO(user, id);
}

/**
 * Send an approved PO to the supplier API. The network call runs outside any transaction;
 * the integration_events row (key supplier_po:<id>) makes the send idempotent and records retries.
 */
export async function sendPO(user: User | null, id: number, version?: number) {
  if (user) requireRole(user, "procurement");
  const key = `supplier_po:${id}`;
  const prep = await tx(async (c) => {
    const po = await lockPO(c, id, version);
    const ev = await one<{ status: string; attempts: number }>("SELECT status, attempts FROM integration_events WHERE key = $1 FOR UPDATE", [key], c);
    if (ev?.status === "done" || ["sent", "acknowledged", "partially_received", "received"].includes(po.status)) {
      return { already: true as const };
    }
    expectStatus(po, "approved");
    if (ev?.status === "pending") throw conflict("This purchase order is already being sent");
    if (ev?.status === "dead") throw conflict("Sending failed too many times; retry it from the incident console");
    const row = await one<{ attempts: number }>(
      `INSERT INTO integration_events (kind, key, ref_id, status, attempts) VALUES ('supplier_po', $1, $2, 'pending', 1)
       ON CONFLICT (key) DO UPDATE SET status = 'pending', attempts = integration_events.attempts + 1, updated_at = now()
       RETURNING attempts`,
      [key, id], c);
    const s = await one<{ code: string; api_mode: string }>("SELECT code, api_mode FROM suppliers WHERE id = $1", [po.supplier_id], c);
    return { already: false as const, po, attempt: row!.attempts, supplier: s! };
  });
  if (prep.already) return { ...(await getPO(user ?? systemUser(), id)), send_result: "already_sent" };

  try {
    const res = await sendPurchaseOrder(prep.supplier, prep.po, prep.attempt);
    await tx(async (c) => {
      await c.query("UPDATE integration_events SET status = 'done', response = $2, last_error = NULL, updated_at = now() WHERE key = $1", [key, JSON.stringify(res)]);
      await c.query("UPDATE purchase_orders SET status = 'sent', sent_at = now(), version = version + 1 WHERE id = $1", [id]);
      await audit(c, user, "sent", "purchase_order", id, { po_no: prep.po.po_no, supplier_ref: res.supplier_ref, attempt: prep.attempt });
    });
    return { ...(await getPO(user ?? systemUser(), id)), send_result: "sent" };
  } catch (e) {
    const msg = e instanceof SupplierApiError ? e.message : "unexpected supplier API error";
    const dead = prep.attempt >= MAX_SEND_ATTEMPTS;
    await q(
      `UPDATE integration_events SET status = $2, last_error = $3, updated_at = now(),
         next_attempt_at = now() + make_interval(mins => power(2, attempts)::int) WHERE key = $1`,
      [key, dead ? "dead" : "failed", msg]);
    return { ...(await getPO(user ?? systemUser(), id)), send_result: dead ? "dead" : "failed", error: msg };
  }
}

function systemUser(): User {
  return { id: "system", name: "system", role: "exec", plant_id: null, warehouse_id: null, supplier_id: null, approval_limit_cents: 0 };
}

/** EDI-850-like flat file for a PO (segments separated by ~, elements by *). */
export async function poEdi(user: User, id: number) {
  const po = (await getPO(user, id)) as Record<string, unknown> & { lines: Record<string, unknown>[] };
  const segs = [
    `ISA*00*SUPPLYSPHERE*${po.supplier_code}*${new Date().toISOString().slice(0, 10).replace(/-/g, "")}`,
    `BEG*00*SA*${po.po_no}**${String(po.created_at instanceof Date ? po.created_at.toISOString() : po.created_at).slice(0, 10)}`,
    `REF*WH*${po.warehouse_code}`,
    po.expected_date ? `DTM*002*${String(po.expected_date).replace(/-/g, "")}` : null,
    ...po.lines.map((l, i) => `PO1*${i + 1}*${l.qty}*${l.base_unit}*${(Number(l.unit_price_cents) / 100).toFixed(4)}**VP*${l.sku}`),
    `CTT*${po.lines.length}`,
    `AMT*TT*${(Number(po.total_cents) / 100).toFixed(2)}`,
    `SE*${po.lines.length + 5}`,
  ].filter(Boolean);
  return segs.join("~\n") + "~\n";
}
