import { describe, expect, it } from "vitest";
import { lowLevelCodes, runMrp, type MrpItem, type MrpBom } from "@/lib/planning/mrp";
import { capacityLoad, movingAverage, reorderPoint, reorderReport } from "@/lib/planning/forecast";
import { mrpReport, raisePurchaseRequests } from "@/lib/planning";
import { q } from "@/lib/db";
import { as } from "./helpers";

const item = (id: number, sku: string, kind: MrpItem["kind"], o: Partial<MrpItem> = {}): MrpItem => ({
  id, sku, kind, discrete: true, lead_time_days: 2, safety_stock: 0, available: 0, scheduled_receipts: 0, ...o,
});

describe("MRP", () => {
  // pump <- motor + 2 bolts ; motor <- 3 bearings
  const items = [
    item(1, "PUMP", "finished", { available: 5, lead_time_days: 3 }),
    item(2, "MOTOR", "semi", { available: 2, scheduled_receipts: 1, lead_time_days: 2 }),
    item(3, "BOLT", "raw", { available: 10, safety_stock: 4, lead_time_days: 5 }),
    item(4, "BRG", "raw", { available: 0, discrete: true, lead_time_days: 14 }),
  ];
  const boms: MrpBom[] = [
    { item_id: 1, components: [{ component_id: 2, per_unit: 1 }, { component_id: 3, per_unit: 2 }] },
    { item_id: 2, components: [{ component_id: 4, per_unit: 3 }] },
  ];

  it("assigns low-level codes and rejects cycles", () => {
    expect(Object.fromEntries(lowLevelCodes(items, boms))).toEqual({ 1: 0, 2: 1, 3: 1, 4: 2 });
    expect(() => lowLevelCodes(items, [...boms, { item_id: 4, components: [{ component_id: 1, per_unit: 1 }] }])).toThrow(/cycle/);
  });

  it("nets level by level and offsets lead times", () => {
    const rows = runMrp({ items, boms, demand: [{ item_id: 1, due_date: "2030-03-20", qty: 12, source: "order" }], today: "2030-03-01" });
    const by = Object.fromEntries(rows.map((r) => [r.sku, r]));
    expect(by.PUMP).toMatchObject({ gross: 12, net: 7, planned_qty: 7, action: "make", release_date: "2030-03-17" });
    expect(by.MOTOR).toMatchObject({ gross: 7, net: 4, planned_qty: 4, need_date: "2030-03-17", release_date: "2030-03-15" });
    expect(by.BOLT).toMatchObject({ gross: 14, net: 8, action: "buy" }); // 14 + 4 safety − 10
    expect(by.BRG).toMatchObject({ gross: 12, planned_qty: 12, release_date: "2030-03-01", late: false });
  });

  it("flags late releases and plans nothing when stock covers demand", () => {
    const late = runMrp({ items, boms, demand: [{ item_id: 1, due_date: "2030-03-10", qty: 12, source: "o" }], today: "2030-03-01" });
    expect(late.find((r) => r.sku === "BRG")!.late).toBe(true);
    const none = runMrp({ items, boms, demand: [{ item_id: 1, due_date: "2030-03-20", qty: 5, source: "o" }], today: "2030-03-01" });
    expect(none.every((r) => r.action === "none" || r.sku === "BOLT")).toBe(true);
  });

  it("benchmark: 500 items in 4 levels plan in well under a second", () => {
    const many: MrpItem[] = [];
    const bms: MrpBom[] = [];
    for (let i = 1; i <= 500; i++) many.push(item(i, `I${i}`, i <= 50 ? "finished" : i <= 150 ? "semi" : "raw", { available: i % 7, lead_time_days: i % 10 }));
    for (let i = 1; i <= 150; i++) {
      const base = i <= 50 ? 50 + i * 2 : 150 + (i - 50) * 3;
      bms.push({ item_id: i, components: [0, 1, 2].map((k) => ({ component_id: Math.min(500, base + k), per_unit: 1 + k })) });
    }
    const demand = Array.from({ length: 50 }, (_, i) => ({ item_id: i + 1, due_date: "2030-06-01", qty: 10 + i, source: "bench" }));
    const t = performance.now();
    const rows = runMrp({ items: many, boms: bms, demand, today: "2030-03-01" });
    const ms = performance.now() - t;
    console.log(`MRP benchmark: ${rows.length} items in ${ms.toFixed(1)} ms`);
    expect(rows).toHaveLength(500);
    expect(ms).toBeLessThan(1000);
  });
});

describe("forecast, reorder point and capacity", () => {
  it("moving average with backtest error", () => {
    const f = movingAverage([4, 0, 6, 2, 8, 4], 4, 2);
    expect(f.level).toBe(5); // (6+2+8+4)/4
    expect(f.forecast).toEqual([5, 5]);
    expect(f.mad).toBe(2.5); // backtest errors: |8 − avg(4,0,6,2)| = 5 and |4 − avg(0,6,2,8)| = 0
  });
  it("reorder point formula and report", () => {
    expect(reorderPoint(2.5, 14, 60)).toBe(95);
    expect(() => reorderPoint(-1, 1, 1)).toThrow();
    const [r] = reorderReport([{ item_id: 1, sku: "X", usage_last_period: 150, period_days: 60, lead_time_days: 14, safety_stock: 60, current_reorder_point: 120, available: 80, on_order: 0 }]);
    expect(r).toMatchObject({ suggested_reorder_point: 95, reorder_now: true, suggested_order_qty: 50 }); // 95 + 35 − 80
  });
  it("capacity load per week", () => {
    const [c] = capacityLoad([{ id: 1, code: "WC", capacity_hours_per_day: 8 }], [
      { work_center_id: 1, hours: 30, due_date: "2030-01-01" }, // before first week -> first week
      { work_center_id: 1, hours: 20, due_date: "2030-01-08" },
      { work_center_id: 1, hours: 10, due_date: "2030-01-15" },
    ], ["2030-01-06", "2030-01-13"]);
    expect(c.weeks).toEqual([
      { week: "2030-01-06", load_hours: 50, capacity_hours: 40, utilization_pct: 125 },
      { week: "2030-01-13", load_hours: 10, capacity_hours: 40, utilization_pct: 25 },
    ]);
    expect(c.overloaded).toBe(true);
  });
});

describe("planning on live data", () => {
  it("runs MRP over the seeded plant and raises submitted POs for buy lines", async () => {
    const meera = await as("u-meera");
    const r = await mrpReport(meera);
    expect(r.assumptions.length).toBeGreaterThan(3);
    const brg = r.rows.find((x) => x.sku === "RM-BRG")!;
    expect(brg.action).toBe("buy");
    const pos = (await raisePurchaseRequests(meera, [brg.item_id])) as any[];
    expect(pos).toHaveLength(1);
    expect(pos[0]).toMatchObject({ status: "pending_approval", supplier_id: 2, note: "Raised from MRP" });
    expect(pos[0].lines[0].qty).toBe(brg.planned_qty);
    await expect(raisePurchaseRequests(await as("u-priya"), [brg.item_id])).rejects.toMatchObject({ status: 403 });
    await q("UPDATE purchase_orders SET status = 'cancelled' WHERE id = $1", [pos[0].id]);
  });
});
