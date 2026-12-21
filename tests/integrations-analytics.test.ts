import { describe, expect, it } from "vitest";
import { importItems, importPrices, parseCsv } from "@/lib/integrations/csv";
import { createLabel, quote } from "@/lib/integrations/shipping";
import { sendPurchaseOrder } from "@/lib/integrations/supplier";
import { downtime, inventoryAging, kpis, orderFulfillment, productionYield, supplierPerformance, toCsv } from "@/lib/analytics";
import { one } from "@/lib/db";
import { as, uid } from "./helpers";

describe("CSV", () => {
  it("parses quotes, escaped quotes and CRLF", () => {
    expect(parseCsv('a,b\r\n"x, y","he said ""hi"""\n\n1,2')).toEqual([["a", "b"], ["x, y", 'he said "hi"'], ["1", "2"]]);
    expect(toCsv([{ a: 'q"1', b: "x,y" }])).toBe('a,b\n"q""1","x,y"\n');
  });

  it("validates every item row and saves nothing when one is bad", async () => {
    const meera = await as("u-meera");
    const s1 = `T-IMP-${uid()}`;
    const bad = `sku,name,kind,base_unit,lead_time_days\n${s1},Gasket,raw,ea,4\nlower-case,Bad sku,raw,ea,1\n${s1},Again,raw,ea,2\nT-X-${uid()},Unit,raw,furlong,1\n`;
    const r = await importItems(meera, bad, false);
    expect(r.errors.map((e) => e.line)).toEqual([3, 4, 5]);
    expect(r.errors[1].message).toMatch(/duplicate of line 2/);
    expect(r.inserted).toBe(0);
    expect(await one("SELECT id FROM items WHERE sku = $1", [s1])).toBeNull();

    const good = `sku,name,kind,base_unit,reorder_point\n${s1},Gasket,raw,ea,40\n`;
    expect(await importItems(meera, good, true)).toMatchObject({ dry_run: true, inserted: 1 });
    expect(await one("SELECT id FROM items WHERE sku = $1", [s1])).toBeNull();
    expect(await importItems(meera, good, false)).toMatchObject({ inserted: 1, updated: 0 });
    expect(await importItems(meera, good.replace("40", "55"), false)).toMatchObject({ inserted: 0, updated: 1 });
    const it = await one<{ reorder_point: number }>("SELECT reorder_point FROM items WHERE sku = $1", [s1]);
    expect(it!.reorder_point).toBe(55);
    await expect(importItems(await as("u-arjun"), good, false)).rejects.toMatchObject({ status: 403 });
    await expect(importItems(meera, "sku,name\nA,B\n", false)).rejects.toMatchObject({ status: 400 });
  });

  it("imports supplier prices, skipping unchanged rows and checking units", async () => {
    const priya = await as("u-priya");
    const csv = "supplier_code,sku,price_cents,purchase_unit,lead_time_days\nSUP-DECCAN,RM-STEEL,120,kg,7\nSUP-PRECIS,RM-SEAL,880,ea,21\nSUP-COAST,RM-BOLT,8,spool,5\n";
    const r = await importPrices(priya, csv, true);
    expect(r.errors).toEqual([{ line: 4, message: "spool cannot be converted to ea" }]);
    const ok = await importPrices(priya, csv.split("\n").slice(0, 3).join("\n"), false);
    expect(ok).toMatchObject({ updated: 1, unchanged: 1 });
    const p = await one<{ price_cents: number }>("SELECT price_cents FROM supplier_items WHERE supplier_id = 2 AND item_id = 4");
    expect(p!.price_cents).toBe(880);
  });
});

describe("sandbox services", () => {
  it("shipping quotes are deterministic", () => {
    expect(quote(40, "road")).toEqual({ carrier: "SandboxFreight", service: "road", rate_cents: 3100, eta_days: 3 });
    expect(createLabel("DSP-2042", 40, "express").tracking_no).toBe("SBX-02042");
    expect(() => quote(0, "road")).toThrow();
  });
  it("supplier API enforces a timeout and fails the first flaky call", async () => {
    await expect(sendPurchaseOrder({ code: "SUP-X", api_mode: "slow" }, { po_no: "PO-1", total_cents: 1 }, 1, 100)).rejects.toThrow(/timed out after 100 ms/);
    await expect(sendPurchaseOrder({ code: "SUP-X", api_mode: "flaky" }, { po_no: "PO-1", total_cents: 1 }, 1, 500)).rejects.toThrow(/503/);
    await expect(sendPurchaseOrder({ code: "SUP-X", api_mode: "flaky" }, { po_no: "PO-7", total_cents: 1 }, 2, 500)).resolves.toMatchObject({ supplier_ref: "X-ACK-7" });
  });
});

describe("analytics", () => {
  it("reports supplier, aging, yield, fulfillment, downtime and KPIs from seeded history", async () => {
    const v = await as("u-vikram");
    const sup = (await supplierPerformance(v)) as any[];
    const coast = sup.find((s) => s.code === "SUP-COAST");
    expect(coast.receipts).toBe(3);
    expect(coast.spend_cents).toBe(88000); // two identical paint receipts are both counted
    const precis = sup.find((s) => s.code === "SUP-PRECIS");
    expect(precis.reject_pct).toBeGreaterThan(0);

    const aging = (await inventoryAging(v)) as any;
    expect(aging.buckets.map((b: any) => b.bucket)).toContain("61-90 days");
    expect(aging.expiring_30d.map((e: any) => e.lot_no)).toContain("LOT-PT-2415");

    const y = (await productionYield(v)) as any[];
    expect(y.find((r) => r.sku === "SA-MOTOR")).toMatchObject({ good: 68, scrap: 2, yield_pct: 97.1 });

    const f = (await orderFulfillment(v)) as any;
    expect(f.summary.shipped).toBeGreaterThanOrEqual(10);

    const d = (await downtime(v)) as any[];
    expect(d.find((r) => r.code === "WC-ASSY").top_reasons[0]).toEqual({ reason: "Missing seal kits", minutes: 150 });

    const k = (await kpis(v)) as any;
    expect(k.lots_on_hold).toBeGreaterThanOrEqual(1);
    await expect(kpis(await as("u-ravi"))).rejects.toMatchObject({ status: 403 });
  });
});
