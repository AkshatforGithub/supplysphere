import { beforeAll, describe, expect, it } from "vitest";
import { one, q } from "@/lib/db";
import { createPO, poAction, poInput } from "@/lib/procurement";
import { inspectionInput, holdLot, recordInspection, releaseLot } from "@/lib/quality";
import { receive } from "@/lib/receiving";
import { lotTrace } from "@/lib/lots";
import { as, rawItemWithStock, uid } from "./helpers";

let poId: number;
let lineId: number;

beforeAll(async () => {
  const item = await rawItemWithStock({ lots: [], supplierId: 1, price: 50 });
  const [meera, priya] = await Promise.all([as("u-meera"), as("u-priya")]);
  const po = (await createPO(meera, poInput.parse({ supplier_id: 1, submit: true, lines: [{ item_id: item.itemId, qty: 100 }] }))) as any;
  await poAction(priya, po.id, "approve");
  await poAction(priya, po.id, "send");
  poId = po.id;
  lineId = po.lines[0].id;
});

describe("goods receipt", () => {
  it("receives into quarantine with a ledger row and a pending inspection", async () => {
    const arjun = await as("u-arjun");
    const gr = (await receive(arjun, { po_id: poId, idempotency_key: `t-${uid()}-a`, lines: [{ po_line_id: lineId, qty: 60, bin_id: 2 }] })) as any;
    expect(gr.duplicate).toBe(false);
    expect(gr.lines[0].lot_status).toBe("quarantine");
    const po = await one<{ status: string }>("SELECT status FROM purchase_orders WHERE id = $1", [poId]);
    expect(po!.status).toBe("partially_received");
    const led = await q("SELECT * FROM stock_ledger WHERE lot_id = $1", [gr.lines[0].lot_id]);
    expect(led).toHaveLength(1);
    const qi = await q("SELECT status FROM quality_inspections WHERE lot_id = $1", [gr.lines[0].lot_id]);
    expect(qi).toEqual([{ status: "pending" }]);
  });

  it("returns the original receipt for a repeated or racing request", async () => {
    const arjun = await as("u-arjun");
    const key = `t-${uid()}-dup`;
    const req = { po_id: poId, idempotency_key: key, lines: [{ po_line_id: lineId, qty: 10, bin_id: 2 }] };
    const [a, b] = await Promise.all([receive(arjun, req), receive(arjun, req)]);
    expect([a.duplicate, b.duplicate].sort()).toEqual([false, true]);
    expect((a as any).gr_no).toBe((b as any).gr_no);
    const again = await receive(arjun, req);
    expect(again.duplicate).toBe(true);
    const line = await one<{ received_qty: number }>("SELECT received_qty FROM po_lines WHERE id = $1", [lineId]);
    expect(line!.received_qty).toBe(70);
    const n = await one<{ n: number }>("SELECT count(*)::int AS n FROM duplicate_attempts WHERE key = $1", [key]);
    expect(n!.n).toBe(2);
  });

  it("rejects over-receipt, the wrong warehouse, a wrong bin and a closed PO", async () => {
    const [arjun, kavya] = await Promise.all([as("u-arjun"), as("u-kavya")]);
    await expect(receive(arjun, { po_id: poId, idempotency_key: `t-${uid()}-o`, lines: [{ po_line_id: lineId, qty: 31, bin_id: 2 }] }))
      .rejects.toMatchObject({ status: 409, message: /Over-receipt/ });
    await expect(receive(kavya, { po_id: poId, idempotency_key: `t-${uid()}-w`, lines: [{ po_line_id: lineId, qty: 1, bin_id: 4 }] }))
      .rejects.toMatchObject({ status: 403 });
    await expect(receive(arjun, { po_id: poId, idempotency_key: `t-${uid()}-b`, lines: [{ po_line_id: lineId, qty: 1, bin_id: 4 }] }))
      .rejects.toMatchObject({ status: 400 });
    await expect(receive(arjun, { po_id: 10, idempotency_key: `t-${uid()}-d`, lines: [{ po_line_id: 10, qty: 1, bin_id: 2 }] }))
      .rejects.toMatchObject({ status: 409 }); // PO-1001 is still a draft
    const rest = await receive(arjun, { po_id: poId, idempotency_key: `t-${uid()}-r`, lines: [{ po_line_id: lineId, qty: 30, bin_id: 1 }] });
    expect(rest.duplicate).toBe(false);
    const po = await one<{ status: string }>("SELECT status FROM purchase_orders WHERE id = $1", [poId]);
    expect(po!.status).toBe("received");
  });
});

describe("quality", () => {
  it("records an inspection once and moves the lot status", async () => {
    const [samir, arjun] = await Promise.all([as("u-samir"), as("u-arjun")]);
    const pending = await q<{ id: number; lot_id: number }>(
      "SELECT qi.id, qi.lot_id FROM quality_inspections qi JOIN gr_lines gl ON gl.lot_id = qi.lot_id JOIN po_lines pl ON pl.id = gl.po_line_id WHERE pl.po_id = $1 ORDER BY qi.id",
      [poId]);
    expect(inspectionInput.safeParse({ result: "fail", sample_size: 5, defects: 2 }).success).toBe(false);
    expect(inspectionInput.safeParse({ result: "pass", sample_size: 5, defects: 9 }).success).toBe(false);
    await expect(recordInspection(arjun, pending[0].id, { result: "pass", sample_size: 5, defects: 0 })).rejects.toMatchObject({ status: 403 });
    const ok = await recordInspection(samir, pending[0].id, { result: "pass", sample_size: 5, defects: 0 });
    expect(ok.lot_status).toBe("released");
    await expect(recordInspection(samir, pending[0].id, { result: "pass", sample_size: 5, defects: 0 })).rejects.toMatchObject({ status: 409 });
    const bad = await recordInspection(samir, pending[1].id, { result: "fail", sample_size: 5, defects: 3, notes: "surface rust on 3 of 5" });
    expect(bad.lot_status).toBe("rejected");
  });

  it("cascades a hold down the genealogy and releases one lot at a time", async () => {
    const samir = await as("u-samir");
    const a = await rawItemWithStock({ lots: [5, 5, 5] });
    const [l1, l2, l3] = a.lots;
    await q("INSERT INTO lot_genealogy (parent_lot_id, child_lot_id, qty) VALUES ($1,$2,1), ($2,$3,1)", [l1, l2, l3]);
    const r = await holdLot(samir, l1, "supplier recall notice");
    expect(r.held.map((h) => h.id).sort()).toEqual([l1, l2, l3].sort());
    const statuses = await q<{ status: string }>("SELECT status FROM lots WHERE id = ANY($1)", [[l1, l2, l3]]);
    expect(statuses.every((s) => s.status === "on_hold")).toBe(true);
    await releaseLot(samir, l2, "child retested ok");
    const after = await q<{ id: number; status: string }>("SELECT id, status FROM lots WHERE id = ANY($1) ORDER BY id", [[l1, l2, l3]]);
    expect(after.map((x) => x.status)).toEqual(["on_hold", "released", "on_hold"]);
    await expect(releaseLot(samir, l2, "again")).rejects.toMatchObject({ status: 409 });
    await expect(holdLot(await as("u-meera"), l2, "planner tries")).rejects.toMatchObject({ status: 403 });
  });

  it("traces a finished lot back to supplier lots and forward to dispatches", async () => {
    const t = (await lotTrace(await as("u-vikram"), 12)) as any;
    expect(t.lot.lot_no).toBe("LOT-PU15-2402");
    expect(t.upstream.map((u: any) => u.lot_no)).toEqual(expect.arrayContaining(["LOT-MT-2401", "LOT-CU-2410", "LOT-BR-2411"]));
    expect(t.dispatches.length).toBeGreaterThanOrEqual(5);
    expect(t.production.wo_no).toBe("WO-0902");
    // supplier sees only their own lots, without internal genealogy
    await expect(lotTrace(await as("u-asha"), 1)).rejects.toMatchObject({ status: 404 });
    const own = (await lotTrace(await as("u-asha"), 3)) as any;
    expect(own.upstream).toBeUndefined();
  });
});
