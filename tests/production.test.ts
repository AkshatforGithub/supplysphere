import { describe, expect, it } from "vitest";
import { one, q } from "@/lib/db";
import { activateBom, createBomVersion } from "@/lib/boms";
import { createWorkOrder, getWorkOrder, issueMaterials, recordOutput, releaseWorkOrder, workOrderAction } from "@/lib/production";
import { holdLot } from "@/lib/quality";
import { as, finishedItemWithBom, rawItemWithStock, uid } from "./helpers";

const due = "2030-06-01";

async function ledgerMatches(itemId: number) {
  const rows = await q<{ id: number; on_hand: number; reserved: number; l_qty: number; l_res: number }>(
    `SELECT b.id, b.on_hand, b.reserved, coalesce(sum(sl.qty_delta), 0) AS l_qty, coalesce(sum(sl.reserved_delta), 0) AS l_res
     FROM stock_balances b LEFT JOIN stock_ledger sl ON sl.balance_id = b.id WHERE b.item_id = $1 GROUP BY b.id`, [itemId]);
  return rows.every((r) => r.on_hand === r.l_qty && r.reserved === r.l_res);
}

describe("material reservation under contention", () => {
  it("10 work orders racing for 100 units: exactly 5 release, nothing over-allocated, ledger exact", async () => {
    const meera = await as("u-meera");
    const raw = await rawItemWithStock({ lots: [60, 40] });
    const fg = await finishedItemWithBom([{ itemId: raw.itemId, qty: 10 }]);
    const wos = [];
    for (let i = 0; i < 10; i++) wos.push((await createWorkOrder(meera, { item_id: fg.itemId, qty: 2, due_date: due, priority: 3 })) as any);

    const results = await Promise.allSettled(wos.map((w) => releaseWorkOrder(meera, w.id)));
    const ok = results.filter((r) => r.status === "fulfilled");
    const failed = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(ok).toHaveLength(5);
    expect(failed).toHaveLength(5);
    for (const f of failed) {
      expect(f.reason.status).toBe(409);
      expect(f.reason.details.shortages[0]).toMatchObject({ sku: raw.sku, required: 20, available: 0, short: 20 });
    }
    const bal = await q<{ on_hand: number; reserved: number }>("SELECT on_hand, reserved FROM stock_balances WHERE item_id = $1", [raw.itemId]);
    expect(bal.reduce((s, b) => s + b.reserved, 0)).toBe(100);
    expect(bal.every((b) => b.reserved <= b.on_hand)).toBe(true);
    expect(await ledgerMatches(raw.itemId)).toBe(true);
    const statuses = await q<{ status: string; n: number }>(
      "SELECT status, count(*)::int AS n FROM work_orders WHERE id = ANY($1) GROUP BY status ORDER BY status", [wos.map((w) => w.id)]);
    expect(statuses).toEqual([{ status: "planned", n: 5 }, { status: "released", n: 5 }]);
  });

  it("an order needing two materials reserves both or neither", async () => {
    const meera = await as("u-meera");
    const plenty = await rawItemWithStock({ lots: [500] });
    const scarce = await rawItemWithStock({ lots: [3] });
    const fg = await finishedItemWithBom([{ itemId: plenty.itemId, qty: 1 }, { itemId: scarce.itemId, qty: 1 }]);
    const wo = (await createWorkOrder(meera, { item_id: fg.itemId, qty: 5, due_date: due, priority: 3 })) as any;
    expect(wo.requirements.find((r: any) => r.component_id === scarce.itemId).short).toBe(2);
    await expect(releaseWorkOrder(meera, wo.id)).rejects.toMatchObject({ status: 409 });
    const b = await one<{ reserved: number }>("SELECT reserved FROM stock_balances WHERE item_id = $1", [plenty.itemId]);
    expect(b!.reserved).toBe(0);
  });
});

describe("work order lifecycle", () => {
  it("reserves FEFO with scrap, issues, books output with genealogy, completes and closes", async () => {
    const [meera, arjun] = await Promise.all([as("u-meera"), as("u-arjun")]);
    const raw = await rawItemWithStock({ lots: [8, 50] }); // lot 1 expires first
    const fg = await finishedItemWithBom([{ itemId: raw.itemId, qty: 2, scrap: 10 }]);
    const wo = (await createWorkOrder(meera, { item_id: fg.itemId, qty: 5, due_date: due, priority: 2 })) as any;
    expect(wo.requirements[0].qty).toBe(11); // 5 × 2 × 1.1
    await expect(workOrderAction(meera, wo.id, "release", wo.version + 3)).rejects.toMatchObject({ status: 409 });
    const rel = await releaseWorkOrder(meera, wo.id, wo.version);
    expect(rel.reserved).toEqual([{ balanceId: raw.balances[0], qty: 8 }, { balanceId: raw.balances[1], qty: 3 }]);

    await expect(recordOutput(meera, wo.id, { qty_good: 1, qty_scrap: 0, bin_id: 4, idempotency_key: `t-${uid()}-early` })).rejects.toMatchObject({ status: 409 });
    await issueMaterials(arjun, wo.id);
    const bal = await q<{ on_hand: number; reserved: number }>("SELECT on_hand, reserved FROM stock_balances WHERE item_id = $1 ORDER BY id", [raw.itemId]);
    expect(bal).toEqual([{ on_hand: 0, reserved: 0 }, { on_hand: 47, reserved: 0 }]);

    await expect(recordOutput(meera, wo.id, { qty_good: 5, qty_scrap: 0, bin_id: 2, idempotency_key: `t-${uid()}-bin` })).rejects.toMatchObject({ status: 400 });
    const key = `t-${uid()}-out`;
    const out = await recordOutput(meera, wo.id, { qty_good: 4, qty_scrap: 1, bin_id: 4, idempotency_key: key });
    const again = await recordOutput(meera, wo.id, { qty_good: 4, qty_scrap: 1, bin_id: 4, idempotency_key: key });
    expect(again).toMatchObject({ duplicate: true, lot_id: out.lot_id });
    await expect(recordOutput(meera, wo.id, { qty_good: 1, qty_scrap: 0, bin_id: 4, idempotency_key: `t-${uid()}-over` })).rejects.toMatchObject({ status: 409 });

    const parents = await q<{ parent_lot_id: number; qty: number }>("SELECT parent_lot_id, qty FROM lot_genealogy WHERE child_lot_id = $1 ORDER BY parent_lot_id", [out.lot_id]);
    expect(parents).toEqual([{ parent_lot_id: raw.lots[0], qty: 8 }, { parent_lot_id: raw.lots[1], qty: 3 }]);
    const lot = await one<{ status: string }>("SELECT status FROM lots WHERE id = $1", [out.lot_id]);
    expect(lot!.status).toBe("quarantine");

    await workOrderAction(meera, wo.id, "complete");
    await workOrderAction(meera, wo.id, "close");
    const final = (await getWorkOrder(meera, wo.id)) as any;
    expect(final.status).toBe("closed");
    expect(final.qty_good).toBe(4);
    expect(await ledgerMatches(raw.itemId)).toBe(true);
  });

  it("blocks issuing a lot that went on quality hold after reservation", async () => {
    const [meera, samir, arjun] = await Promise.all([as("u-meera"), as("u-samir"), as("u-arjun")]);
    const raw = await rawItemWithStock({ lots: [20] });
    const fg = await finishedItemWithBom([{ itemId: raw.itemId, qty: 1 }]);
    const wo = (await createWorkOrder(meera, { item_id: fg.itemId, qty: 4, due_date: due, priority: 3 })) as any;
    await releaseWorkOrder(meera, wo.id);
    await holdLot(samir, raw.lots[0], "contamination suspected");
    await expect(issueMaterials(arjun, wo.id)).rejects.toMatchObject({ status: 409, details: { code: "lot_not_released" } });
  });

  it("cancelling a released order gives the reservation back", async () => {
    const meera = await as("u-meera");
    const raw = await rawItemWithStock({ lots: [10] });
    const fg = await finishedItemWithBom([{ itemId: raw.itemId, qty: 1 }]);
    const wo = (await createWorkOrder(meera, { item_id: fg.itemId, qty: 6, due_date: due, priority: 3 })) as any;
    await releaseWorkOrder(meera, wo.id);
    await workOrderAction(meera, wo.id, "cancel");
    const b = await one<{ reserved: number }>("SELECT reserved FROM stock_balances WHERE item_id = $1", [raw.itemId]);
    expect(b!.reserved).toBe(0);
    expect(await ledgerMatches(raw.itemId)).toBe(true);
    await expect(workOrderAction(meera, wo.id, "cancel")).rejects.toMatchObject({ status: 409 });
    await expect(releaseWorkOrder(await as("u-arjun"), wo.id)).rejects.toMatchObject({ status: 403 });
  });
});

describe("BOM versions", () => {
  it("creates a draft, rejects a cycle, activates and retires the old version", async () => {
    const meera = await as("u-meera");
    const raw = await rawItemWithStock({ lots: [1] });
    const fg = await finishedItemWithBom([{ itemId: raw.itemId, qty: 1 }]);
    await expect(createBomVersion(meera, { item_id: fg.itemId, output_qty: 1, work_center_id: 2, hours_per_unit: 1, lines: [{ component_id: fg.itemId, qty: 1, unit: "ea", scrap_pct: 0 }] }))
      .rejects.toMatchObject({ status: 422 });
    // SA-MOTOR (7) cannot contain FG-PUMP-15 (8), which already contains SA-MOTOR
    await expect(createBomVersion(meera, { item_id: 7, output_qty: 1, work_center_id: 1, hours_per_unit: 1, lines: [{ component_id: 8, qty: 1, unit: "ea", scrap_pct: 0 }] }))
      .rejects.toMatchObject({ status: 422, details: ["Circular BOM: SA-MOTOR → FG-PUMP-15 → SA-MOTOR"] });
    const v2 = await createBomVersion(meera, { item_id: fg.itemId, output_qty: 1, work_center_id: 2, hours_per_unit: 1, lines: [{ component_id: raw.itemId, qty: 3, unit: "ea", scrap_pct: 0 }] });
    expect(v2).toMatchObject({ version: 2, status: "draft" });
    const act = await activateBom(meera, v2.id);
    expect(act.retired).toMatchObject({ id: fg.bomId, version: 1 });
    await expect(activateBom(meera, v2.id)).rejects.toMatchObject({ status: 409 });
    const wo = (await createWorkOrder(meera, { item_id: fg.itemId, qty: 2, due_date: due, priority: 3 })) as any;
    expect(wo.bom_id).toBe(v2.id);
    expect(wo.requirements[0].qty).toBe(6);
  });
});
