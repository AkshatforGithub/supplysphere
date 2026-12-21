import { describe, expect, it } from "vitest";
import { one, q } from "@/lib/db";
import { adjustmentInput, decideAdjustment, requestAdjustment, transfer, itemSummary } from "@/lib/inventory";
import { createDispatch, dispatchAction } from "@/lib/dispatch";
import { holdLot } from "@/lib/quality";
import { quote } from "@/lib/integrations/shipping";
import { as, rawItemWithStock } from "./helpers";

describe("stock adjustments", () => {
  it("applies small adjustments at once and routes large ones to finance", async () => {
    const [arjun, anita] = await Promise.all([as("u-arjun"), as("u-anita")]);
    const s = await rawItemWithStock({ lots: [100], cost: 500 });
    const small = await requestAdjustment(arjun, adjustmentInput.parse({ balance_id: s.balances[0], counted_qty: 98, reason: "cycle count variance" }));
    expect(small).toMatchObject({ status: "applied", qty_delta: -2, value_cents: 1000 });
    const big = await requestAdjustment(arjun, adjustmentInput.parse({ balance_id: s.balances[0], qty_delta: -50, reason: "water damage in bay 3" }));
    expect(big).toMatchObject({ status: "pending", value_cents: 25000 });
    let b = await one<{ on_hand: number }>("SELECT on_hand FROM stock_balances WHERE id = $1", [s.balances[0]]);
    expect(b!.on_hand).toBe(98);
    await expect(decideAdjustment(arjun, big.id, "approve")).rejects.toMatchObject({ status: 403 });
    await decideAdjustment(anita, big.id, "approve");
    b = await one<{ on_hand: number }>("SELECT on_hand FROM stock_balances WHERE id = $1", [s.balances[0]]);
    expect(b!.on_hand).toBe(48);
    await expect(decideAdjustment(anita, big.id, "approve")).rejects.toMatchObject({ status: 409 });
    const audit = await q("SELECT action FROM audit_log WHERE entity = 'stock_adjustment' AND entity_id = $1 ORDER BY id", [String(big.id)]);
    expect(audit.map((a: any) => a.action)).toEqual(["request_adjust", "approve"]);
  });

  it("validates input, warehouse scope and reserved stock", async () => {
    const [arjun, kavya] = await Promise.all([as("u-arjun"), as("u-kavya")]);
    const s = await rawItemWithStock({ lots: [10] });
    expect(adjustmentInput.safeParse({ balance_id: 1, reason: "no qty given" }).success).toBe(false);
    expect(adjustmentInput.safeParse({ balance_id: 1, qty_delta: 1, counted_qty: 2, reason: "both given" }).success).toBe(false);
    await expect(requestAdjustment(kavya, { balance_id: s.balances[0], qty_delta: -1, reason: "wrong warehouse" })).rejects.toMatchObject({ status: 403 });
    await q("UPDATE stock_balances SET reserved = 8 WHERE id = $1", [s.balances[0]]); // as if a work order holds 8
    await expect(requestAdjustment(arjun, { balance_id: s.balances[0], qty_delta: -5, reason: "would eat reservation" })).rejects.toMatchObject({ status: 409 });
    await q("UPDATE stock_balances SET reserved = 0 WHERE id = $1", [s.balances[0]]);
  });

  it("transfers free stock between bins with two ledger rows", async () => {
    const arjun = await as("u-arjun");
    const s = await rawItemWithStock({ lots: [30] });
    const r = await transfer(arjun, { balance_id: s.balances[0], to_bin_id: 2, qty: 12 });
    const rows = await q<{ on_hand: number }>("SELECT on_hand FROM stock_balances WHERE id = ANY($1) ORDER BY id", [[r.from_balance, r.to_balance]]);
    expect(rows.map((x) => x.on_hand)).toEqual([18, 12]);
    await expect(transfer(arjun, { balance_id: s.balances[0], to_bin_id: 4, qty: 1 })).rejects.toMatchObject({ status: 403 });
    await expect(transfer(arjun, { balance_id: s.balances[0], to_bin_id: 2, qty: 19 })).rejects.toMatchObject({ status: 409 });
  });

  it("summarises usable stock per item without test items", async () => {
    const rows = (await itemSummary(await as("u-vikram"))) as any[];
    const brg = rows.find((r) => r.sku === "RM-BRG");
    expect(brg.on_hand).toBeGreaterThan(0);
    expect(rows.some((r) => String(r.sku).startsWith("T-"))).toBe(false);
  });
});

describe("dispatch", () => {
  it("labels with the shipping sandbox, ships and deducts stock", async () => {
    const kavya = await as("u-kavya");
    const fg = await rawItemWithStock({ lots: [10], kind: "finished", binId: 4 });
    const d = (await createDispatch(kavya, { customer: "Test Co", address: "Pune", due_date: "2030-01-01", lines: [{ balance_id: fg.balances[0], qty: 4 }] })) as any;
    expect(d.weight_kg).toBe(40);
    expect(d.quotes[1].rate_cents).toBe(Math.round(quote(40, "road").rate_cents * 1.8));
    await expect(dispatchAction(kavya, d.id, "ship")).rejects.toMatchObject({ status: 409 });
    const lab = (await dispatchAction(kavya, d.id, "label", "express")) as any;
    expect(lab.tracking_no).toMatch(/^SBX-\d{5}/);
    const shipped = (await dispatchAction(kavya, d.id, "ship")) as any;
    expect(shipped.status).toBe("shipped");
    const b = await one<{ on_hand: number }>("SELECT on_hand FROM stock_balances WHERE id = $1", [fg.balances[0]]);
    expect(b!.on_hand).toBe(6);
  });

  it("refuses lots on hold, raw material and over-picking; a hold after labelling blocks shipping", async () => {
    const [kavya, samir] = await Promise.all([as("u-kavya"), as("u-samir")]);
    // LOT-PU15-2404 (balance 14) is on quality hold in the seed
    await expect(createDispatch(kavya, { customer: "X", address: "Y", due_date: "2030-01-01", lines: [{ balance_id: 14, qty: 1 }] }))
      .rejects.toMatchObject({ status: 409, details: { problems: [expect.stringMatching(/on hold/)] } });
    const fg = await rawItemWithStock({ lots: [5], kind: "finished", binId: 4 });
    await expect(createDispatch(kavya, { customer: "X", address: "Y", due_date: "2030-01-01", lines: [{ balance_id: fg.balances[0], qty: 6 }] }))
      .rejects.toMatchObject({ status: 409 });
    const d = (await createDispatch(kavya, { customer: "X", address: "Y", due_date: "2030-01-01", lines: [{ balance_id: fg.balances[0], qty: 2 }] })) as any;
    await dispatchAction(kavya, d.id, "label");
    await holdLot(samir, fg.lots[0], "customer complaint on sister lot");
    await expect(dispatchAction(kavya, d.id, "ship")).rejects.toMatchObject({ status: 409 });
    const b = await one<{ on_hand: number }>("SELECT on_hand FROM stock_balances WHERE id = $1", [fg.balances[0]]);
    expect(b!.on_hand).toBe(5);
    await expect(createDispatch(await as("u-arjun"), { customer: "X", address: "Y", due_date: "2030-01-01", lines: [{ balance_id: fg.balances[0], qty: 1 }] }))
      .rejects.toMatchObject({ status: 403 });
  });
});
