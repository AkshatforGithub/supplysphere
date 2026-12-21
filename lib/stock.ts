import { one, type Db } from "./db";

export type Movement = {
  balanceId: number;
  qty?: number; // change to on_hand
  reserved?: number; // change to reserved
  reason: "receipt" | "reserve" | "unreserve" | "issue" | "output" | "adjust" | "transfer_out" | "transfer_in" | "dispatch";
  refType?: string;
  refId?: number;
  userId?: string | null;
};

/**
 * The only way stock changes: update the balance and append the matching ledger row in the
 * caller's transaction. The CHECK constraints on stock_balances reject any over-allocation.
 */
export async function move(c: Db, m: Movement) {
  const qty = m.qty ?? 0;
  const reserved = m.reserved ?? 0;
  const b = await one<{ id: number; item_id: number; bin_id: number; lot_id: number; on_hand: number; reserved: number }>(
    "UPDATE stock_balances SET on_hand = on_hand + $2, reserved = reserved + $3 WHERE id = $1 RETURNING *",
    [m.balanceId, qty, reserved],
    c,
  );
  if (!b) throw new Error(`balance ${m.balanceId} missing`);
  await c.query(
    `INSERT INTO stock_ledger (balance_id, item_id, bin_id, lot_id, qty_delta, reserved_delta, reason, ref_type, ref_id, user_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [b.id, b.item_id, b.bin_id, b.lot_id, qty, reserved, m.reason, m.refType ?? null, m.refId ?? null, m.userId ?? null],
  );
  return b;
}

export async function ensureBalance(c: Db, itemId: number, binId: number, lotId: number): Promise<number> {
  const r = await one<{ id: number }>(
    `INSERT INTO stock_balances (item_id, bin_id, lot_id) VALUES ($1, $2, $3)
     ON CONFLICT (item_id, bin_id, lot_id) DO UPDATE SET item_id = EXCLUDED.item_id
     RETURNING id`,
    [itemId, binId, lotId],
    c,
  );
  return r!.id;
}
