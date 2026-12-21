import { describe, expect, it } from "vitest";
import { explode, validateBom, type ItemLite } from "@/lib/bom";
import { factorFor, toBase, UnitError } from "@/lib/units";

const convs = [
  { item_id: null, from_unit: "g", to_unit: "kg", factor: 0.001 },
  { item_id: 2, from_unit: "spool", to_unit: "m", factor: 500 },
];
const units = [
  { code: "ea", discrete: true },
  { code: "kg", discrete: false },
  { code: "m", discrete: false },
];
const items = new Map<number, ItemLite>([
  [1, { id: 1, sku: "RM-STEEL", kind: "raw", base_unit: "kg" }],
  [2, { id: 2, sku: "RM-CU", kind: "raw", base_unit: "m" }],
  [3, { id: 3, sku: "RM-BRG", kind: "raw", base_unit: "ea" }],
  [7, { id: 7, sku: "SA-MOTOR", kind: "semi", base_unit: "ea" }],
  [8, { id: 8, sku: "FG-PUMP", kind: "finished", base_unit: "ea" }],
]);

describe("unit conversion", () => {
  it("uses global, item-specific and inverse factors", () => {
    expect(factorFor(1, "g", "kg", convs)).toBe(0.001);
    expect(factorFor(2, "spool", "m", convs)).toBe(500);
    expect(factorFor(2, "m", "spool", convs)).toBe(1 / 500);
    expect(factorFor(1, "spool", "kg", convs)).toBeNull(); // spool rule is only for copper
  });
  it("rounds discrete base units up and keeps 4 dp otherwise", () => {
    expect(toBase(items.get(3)!, 2.3, "ea", convs, units)).toBe(3);
    expect(toBase(items.get(1)!, 1530, "g", convs, units)).toBe(1.53);
    expect(() => toBase(items.get(3)!, 1, "kg", convs, units)).toThrow(UnitError);
  });
});

describe("BOM explosion", () => {
  it("applies scrap, batch size and conversions", () => {
    const req = explode(
      {
        output_qty: 1,
        lines: [
          { component_id: 2, qty: 120, unit: "m", scrap_pct: 0 },
          { component_id: 3, qty: 2, unit: "ea", scrap_pct: 0 },
          { component_id: 1, qty: 1500, unit: "g", scrap_pct: 2 },
        ],
      },
      30,
      items,
      convs,
      units,
    );
    expect(req).toEqual([
      { component_id: 2, qty: 3600 },
      { component_id: 3, qty: 60 },
      { component_id: 1, qty: 45.9 }, // 30 × 1.5 kg × 1.02
    ]);
  });
  it("rounds discrete components up after scrap", () => {
    const [r] = explode({ output_qty: 4, lines: [{ component_id: 3, qty: 1, unit: "ea", scrap_pct: 10 }] }, 10, items, convs, units);
    expect(r.qty).toBe(3); // 10/4 × 1 × 1.1 = 2.75 -> 3
  });
});

describe("BOM validation", () => {
  const ctx = { items, convs, activeChildren: new Map([[7, [2, 3, 1]], [8, [7]]]) };
  it("accepts a valid BOM", () => {
    expect(validateBom(8, [{ component_id: 7, qty: 1, unit: "ea", scrap_pct: 0 }], ctx)).toEqual([]);
  });
  it("rejects bad quantities, duplicates, self reference and missing conversions", () => {
    const errs = validateBom(
      8,
      [
        { component_id: 3, qty: 0, unit: "ea", scrap_pct: 0 },
        { component_id: 3, qty: 1, unit: "ea", scrap_pct: 0 },
        { component_id: 8, qty: 1, unit: "ea", scrap_pct: 0 },
        { component_id: 1, qty: 1, unit: "m", scrap_pct: 120 },
      ],
      ctx,
    );
    expect(errs.join("\n")).toMatch(/greater than zero/);
    expect(errs.join("\n")).toMatch(/listed twice/);
    expect(errs.join("\n")).toMatch(/component of itself/);
    expect(errs.join("\n")).toMatch(/no conversion from m to kg/);
    expect(errs.join("\n")).toMatch(/scrap %/);
  });
  it("rejects a cycle across levels", () => {
    // motor would contain the pump, while the pump already contains the motor
    const errs = validateBom(7, [{ component_id: 8, qty: 1, unit: "ea", scrap_pct: 0 }], ctx);
    expect(errs).toContain("Circular BOM: SA-MOTOR → FG-PUMP → SA-MOTOR");
  });
  it("rejects a BOM on a raw material and an empty BOM", () => {
    expect(validateBom(1, [], ctx)).toEqual(["RM-STEEL is a raw material and cannot have a BOM", "A BOM needs at least one component"]);
  });
});
